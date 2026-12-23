import { SaxesParser, type SaxesTagNS } from 'saxes';

import {
  DOCX_RESOURCE_LIMITS,
  openValidatedDocxArchive,
  type ValidatedDocxArchive,
} from '../documents/docx-validation.js';
import {
  qrVerificationError,
} from './signature-qr-verification.errors.js';

export const DOCX_DRAWING_ID_NAMESPACE =
  'urn:casualoffice:opendoc:drawing-identity:v1';
export const DOCX_DRAWING_ID_EXTENSION_URI =
  '{B1A6C9D4-7F32-4E8A-9D61-0C5E2A74F813}';

const WP_NS =
  'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL_NS =
  'http://schemas.openxmlformats.org/package/2006/relationships';
const CT_NS =
  'http://schemas.openxmlformats.org/package/2006/content-types';
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const IMAGE_RELATIONSHIP =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 4096;

export interface FloatingDrawingGeometry {
  widthEmu: number;
  heightEmu: number;
  simplePosition?: { x: number; y: number };
  horizontal?: { relativeFrom?: string; offset?: number };
  vertical?: { relativeFrom?: string; offset?: number };
}

export type PersistentDrawingIdState = 'VALID' | 'MISSING' | 'MALFORMED';

export interface ParsedFloatingDrawing {
  sourcePart: string;
  persistentDrawingId: string | null;
  persistentDrawingIdState: PersistentDrawingIdState;
  imageRelationshipIds: string[];
  hasExternalImageRelationship: boolean;
  geometry: FloatingDrawingGeometry | null;
}

export interface ParsedDocxFloatingDrawings {
  archive: ValidatedDocxArchive;
  drawings: ParsedFloatingDrawing[];
  contentTypes: Map<string, string>;
  relationshipsByPart: Map<string, Map<string, ParsedRelationship>>;
}

export interface ParsedRelationship {
  id: string;
  type: string;
  target: string;
  targetMode: string | null;
}

interface MutableDrawing {
  sourcePart: string;
  docPrCount: number;
  persistentValues: string[];
  identityExtensionCount: number;
  identityExtensionDepth: number | null;
  docPrDepth: number | null;
  imageRelationshipIds: string[];
  hasExternalImageRelationship: boolean;
  geometry: FloatingDrawingGeometry | null;
  positionTarget: 'horizontal' | 'vertical' | null;
  positionText: string;
}

interface XmlFrame {
  uri: string;
  local: string;
}

export function parseDocxFloatingDrawings(
  docxBytes: Buffer,
): ParsedDocxFloatingDrawings {
  let archive: ValidatedDocxArchive;
  try {
    archive = openValidatedDocxArchive(docxBytes);
  } catch (error) {
    if (error instanceof Error && 'code' in error) throw error;
    const message = error instanceof Error ? error.message : '';
    if (/XML declarations/i.test(message)) {
      throw qrVerificationError(
        'INVALID_XML',
        'DOCX XML declarations are not supported.',
      );
    }
    throw qrVerificationError(
      /size limit|expanded size/i.test(message)
        ? 'RESOURCE_LIMIT_EXCEEDED'
        : 'INVALID_DOCX',
      /size limit|expanded size/i.test(message)
        ? 'DOCX exceeds the supported resource limits.'
        : 'DOCX container is invalid.',
    );
  }
  const contentTypesXml = readXmlPart(archive, '[Content_Types].xml');
  const contentTypes = parseContentTypes(contentTypesXml);
  const storyParts = archive.entryNames.filter(isStoryPart).sort();
  const drawings: ParsedFloatingDrawing[] = [];
  const relationshipsByPart = new Map<
    string,
    Map<string, ParsedRelationship>
  >();

  for (const sourcePart of storyParts) {
    const xml = readXmlPart(archive, sourcePart);
    const parsedDrawings = parseStoryDrawings(xml, sourcePart);
    drawings.push(...parsedDrawings);

    const relsPart = relationshipPartFor(sourcePart);
    if (archive.hasEntry(relsPart)) {
      relationshipsByPart.set(
        sourcePart,
        parseRelationships(readXmlPart(archive, relsPart)),
      );
    } else if (parsedDrawings.some((drawing) => drawing.imageRelationshipIds.length > 0)) {
      relationshipsByPart.set(sourcePart, new Map());
    }
  }

  const seenIds = new Set<string>();
  for (const drawing of drawings) {
    if (drawing.persistentDrawingId === null) continue;
    if (seenIds.has(drawing.persistentDrawingId)) {
      throw qrVerificationError(
        'DUPLICATE_DRAWING_ID',
        'DOCX contains duplicate floating drawing identities.',
      );
    }
    seenIds.add(drawing.persistentDrawingId);
  }

  return { archive, drawings, contentTypes, relationshipsByPart };
}

export function resolveInternalImageTarget(
  sourcePart: string,
  relationship: ParsedRelationship | undefined,
): string {
  if (!relationship) {
    throw qrVerificationError(
      'MISSING_RELATIONSHIP',
      'Floating drawing image relationship was not found.',
    );
  }
  if (relationship.targetMode !== null && relationship.targetMode !== 'Internal') {
    throw qrVerificationError(
      'EXTERNAL_RELATIONSHIP',
      'External image relationships are not supported.',
    );
  }
  if (relationship.type !== IMAGE_RELATIONSHIP) {
    throw qrVerificationError(
      'INVALID_RELATIONSHIP',
      'Floating drawing relationship is not an image relationship.',
    );
  }

  const target = relationship.target;
  if (
    !target ||
    target.includes('\\') ||
    target.includes('?') ||
    target.includes('#') ||
    /^[a-z][a-z\d+.-]*:/i.test(target) ||
    target.startsWith('//')
  ) {
    throw qrVerificationError(
      'INVALID_RELATIONSHIP',
      'Floating drawing image target is invalid.',
    );
  }

  const absolutePackageTarget = target.startsWith('/');
  const rawSegments = target.split('/');
  const decodedSegments: string[] = [];
  try {
    for (const segment of rawSegments) {
      const decoded = decodeURIComponent(segment);
      if (
        decoded.includes('/') ||
        decoded.includes('\\') ||
        decoded.includes('\0')
      ) {
        throw new Error('Encoded path separator.');
      }
      decodedSegments.push(decoded);
    }
  } catch {
    throw qrVerificationError(
      'INVALID_RELATIONSHIP',
      'Floating drawing image target is invalid.',
    );
  }

  const baseSegments = absolutePackageTarget
    ? []
    : sourcePart.split('/').slice(0, -1);
  for (const segment of decodedSegments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (baseSegments.length === 0) {
        throw qrVerificationError(
          'INVALID_RELATIONSHIP',
          'Floating drawing image target escapes the package root.',
        );
      }
      baseSegments.pop();
      continue;
    }
    baseSegments.push(segment);
  }

  const resolved = baseSegments.join('/');
  if (!resolved.startsWith('word/media/') || resolved.endsWith('/')) {
    throw qrVerificationError(
      'INVALID_RELATIONSHIP',
      'Floating drawing target is not a supported Word media part.',
    );
  }
  return resolved;
}

export function readAndValidateImage(
  archive: ValidatedDocxArchive,
  partName: string,
  contentType: string | undefined,
  remainingTotalBytes = MAX_TOTAL_IMAGE_BYTES,
): { bytes: Buffer; width: number; height: number } {
  if (contentType !== 'image/png' && contentType !== 'image/jpeg') {
    throw qrVerificationError(
      'INVALID_IMAGE',
      'Floating drawing does not reference a supported PNG or JPEG image.',
    );
  }

  let bytes: Buffer;
  try {
    const outputLimit = Math.min(MAX_IMAGE_BYTES, remainingTotalBytes);
    if (outputLimit <= 0) {
      throw new Error('Expanded size limit reached');
    }
    bytes = archive.readEntry(partName, outputLimit);
  } catch (error) {
    if (error instanceof Error && /size limit|expanded size/i.test(error.message)) {
      throw qrVerificationError(
        'RESOURCE_LIMIT_EXCEEDED',
        'Floating drawing image exceeds the supported size limit.',
      );
    }
    throw qrVerificationError('INVALID_IMAGE', 'Floating drawing image is invalid.');
  }

  const dimensions = imageDimensions(bytes);
  if (
    dimensions.width > MAX_IMAGE_DIMENSION ||
    dimensions.height > MAX_IMAGE_DIMENSION
  ) {
    throw qrVerificationError(
      'RESOURCE_LIMIT_EXCEEDED',
      'Floating drawing image dimensions exceed the supported limit.',
    );
  }
  return { bytes, ...dimensions };
}

export function imageByteLimits(): { perImage: number; total: number } {
  return { perImage: MAX_IMAGE_BYTES, total: MAX_TOTAL_IMAGE_BYTES };
}

function parseStoryDrawings(
  xml: string,
  sourcePart: string,
): ParsedFloatingDrawing[] {
  const parser = new SaxesParser({ xmlns: true, position: false });
  const stack: XmlFrame[] = [];
  const drawings: ParsedFloatingDrawing[] = [];
  let active: MutableDrawing | null = null;

  parser.on('doctype', () => {
    throw qrVerificationError('INVALID_XML', 'DOCX XML declarations are not supported.');
  });
  parser.on('error', () => {
    throw qrVerificationError('INVALID_XML', 'DOCX contains malformed XML.');
  });
  parser.on('opentag', (tag) => {
    stack.push({ uri: tag.uri, local: tag.local });

    if (tag.uri === WP_NS && tag.local === 'anchor') {
      if (active) {
        throw qrVerificationError('INVALID_XML', 'Nested floating drawings are invalid.');
      }
      active = {
        sourcePart,
        docPrCount: 0,
        persistentValues: [],
        identityExtensionCount: 0,
        identityExtensionDepth: null,
        docPrDepth: null,
        imageRelationshipIds: [],
        hasExternalImageRelationship: false,
        geometry: null,
        positionTarget: null,
        positionText: '',
      };
      return;
    }
    if (!active) return;

    if (tag.uri === WP_NS && tag.local === 'docPr') {
      active.docPrCount += 1;
      active.docPrDepth = stack.length;
      return;
    }
    if (tag.uri === WP_NS && tag.local === 'extent') {
      const widthEmu = numericAttribute(tag, 'cx');
      const heightEmu = numericAttribute(tag, 'cy');
      active.geometry = {
        ...(active.geometry ?? { widthEmu: 0, heightEmu: 0 }),
        widthEmu: widthEmu ?? 0,
        heightEmu: heightEmu ?? 0,
      };
      return;
    }
    if (tag.uri === WP_NS && tag.local === 'simplePos') {
      const x = numericAttribute(tag, 'x');
      const y = numericAttribute(tag, 'y');
      if (x !== null && y !== null) {
        active.geometry = {
          ...(active.geometry ?? { widthEmu: 0, heightEmu: 0 }),
          simplePosition: { x, y },
        };
      }
      return;
    }
    if (tag.uri === WP_NS && (tag.local === 'positionH' || tag.local === 'positionV')) {
      const relativeFrom = stringAttribute(tag, 'relativeFrom');
      active.geometry = {
        ...(active.geometry ?? { widthEmu: 0, heightEmu: 0 }),
        ...(tag.local === 'positionH'
          ? { horizontal: { relativeFrom: relativeFrom ?? undefined } }
          : { vertical: { relativeFrom: relativeFrom ?? undefined } }),
      };
      return;
    }
    if (tag.uri === WP_NS && tag.local === 'posOffset') {
      const parent = stack.at(-2);
      if (parent?.uri === WP_NS && parent.local === 'positionH') {
        active.positionTarget = 'horizontal';
      } else if (parent?.uri === WP_NS && parent.local === 'positionV') {
        active.positionTarget = 'vertical';
      }
      active.positionText = '';
      return;
    }
    if (
      tag.uri === A_NS &&
      tag.local === 'ext' &&
      stack.at(-2)?.uri === A_NS &&
      stack.at(-2)?.local === 'extLst' &&
      active.docPrDepth !== null &&
      stack.slice(0, active.docPrDepth).some(
        (frame) => frame.uri === WP_NS && frame.local === 'docPr',
      ) &&
      stringAttribute(tag, 'uri') === DOCX_DRAWING_ID_EXTENSION_URI
    ) {
      active.identityExtensionCount += 1;
      active.identityExtensionDepth = stack.length;
      return;
    }
    if (
      tag.uri === DOCX_DRAWING_ID_NAMESPACE &&
      tag.local === 'persistentId' &&
      active.identityExtensionDepth === stack.length - 1
    ) {
      const value = stringAttribute(tag, 'value');
      if (value !== null) active.persistentValues.push(value);
      else active.persistentValues.push('');
      return;
    }
    if (tag.uri === A_NS && tag.local === 'blip') {
      const embedded = relationshipAttribute(tag, 'embed');
      const linked = relationshipAttribute(tag, 'link');
      if (embedded) active.imageRelationshipIds.push(embedded);
      if (linked) active.hasExternalImageRelationship = true;
    }
  });
  parser.on('text', (text) => {
    if (active?.positionTarget) active.positionText += text;
  });
  parser.on('closetag', (tag) => {
    if (!active) {
      stack.pop();
      return;
    }

    if (tag.uri === WP_NS && tag.local === 'posOffset' && active.positionTarget) {
      const offset = parseSafeInteger(active.positionText.trim());
      if (offset !== null) {
        active.geometry = {
          ...(active.geometry ?? { widthEmu: 0, heightEmu: 0 }),
          ...(active.positionTarget === 'horizontal'
            ? { horizontal: { ...active.geometry?.horizontal, offset } }
            : { vertical: { ...active.geometry?.vertical, offset } }),
        };
      }
      active.positionTarget = null;
      active.positionText = '';
    }
    if (tag.uri === A_NS && tag.local === 'ext' && active.identityExtensionDepth === stack.length) {
      active.identityExtensionDepth = null;
    }
    if (tag.uri === WP_NS && tag.local === 'docPr') active.docPrDepth = null;
    if (tag.uri === WP_NS && tag.local === 'anchor') {
      const idState = drawingIdState(active);
      drawings.push({
        sourcePart: active.sourcePart,
        persistentDrawingId: idState.id,
        persistentDrawingIdState: idState.state,
        imageRelationshipIds: active.imageRelationshipIds,
        hasExternalImageRelationship: active.hasExternalImageRelationship,
        geometry: active.geometry,
      });
      active = null;
    }
    stack.pop();
  });

  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof Error && 'code' in error) throw error;
    throw qrVerificationError('INVALID_XML', 'DOCX contains malformed XML.');
  }
  return drawings;
}

function drawingIdState(
  drawing: MutableDrawing,
): { id: string | null; state: PersistentDrawingIdState } {
  if (
    drawing.docPrCount !== 1 ||
    drawing.identityExtensionCount > 1 ||
    drawing.persistentValues.length > 1
  ) {
    return { id: null, state: 'MALFORMED' };
  }
  if (drawing.identityExtensionCount === 0 && drawing.persistentValues.length === 0) {
    return { id: null, state: 'MISSING' };
  }
  const id = drawing.persistentValues[0];
  if (!id || !UUID_V4.test(id)) return { id: null, state: 'MALFORMED' };
  return { id, state: 'VALID' };
}

function parseRelationships(xml: string): Map<string, ParsedRelationship> {
  const relationships = new Map<string, ParsedRelationship>();
  parseXml(xml, (tag) => {
    if (tag.uri !== REL_NS || tag.local !== 'Relationship') return;
    const id = stringAttribute(tag, 'Id');
    const type = stringAttribute(tag, 'Type');
    const target = stringAttribute(tag, 'Target');
    const targetMode = stringAttribute(tag, 'TargetMode');
    if (!id || !type || !target || relationships.has(id)) {
      throw qrVerificationError(
        'INVALID_RELATIONSHIP',
        'DOCX relationship part is invalid.',
      );
    }
    relationships.set(id, { id, type, target, targetMode });
  });
  return relationships;
}

function parseContentTypes(xml: string): Map<string, string> {
  const defaults = new Map<string, string>();
  const overrides = new Map<string, string>();
  parseXml(xml, (tag) => {
    if (tag.uri !== CT_NS) return;
    if (tag.local === 'Default') {
      const extension = stringAttribute(tag, 'Extension')?.toLowerCase();
      const type = stringAttribute(tag, 'ContentType');
      if (extension && type) defaults.set(extension, type);
    } else if (tag.local === 'Override') {
      const name = stringAttribute(tag, 'PartName');
      const type = stringAttribute(tag, 'ContentType');
      if (name && type) overrides.set(name.replace(/^\//, ''), type);
    }
  });
  return new Map([...defaults, ...overrides]);
}

function parseXml(xml: string, onOpen: (tag: SaxesTagNS) => void): void {
  const parser = new SaxesParser({ xmlns: true, position: false });
  parser.on('doctype', () => {
    throw qrVerificationError('INVALID_XML', 'DOCX XML declarations are not supported.');
  });
  parser.on('error', () => {
    throw qrVerificationError('INVALID_XML', 'DOCX contains malformed XML.');
  });
  parser.on('opentag', onOpen);
  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof Error && 'code' in error) throw error;
    throw qrVerificationError('INVALID_XML', 'DOCX contains malformed XML.');
  }
}

function readXmlPart(archive: ValidatedDocxArchive, name: string): string {
  try {
    const bytes = archive.readEntry(name, DOCX_RESOURCE_LIMITS.maxXmlEntryBytes);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (error instanceof Error && /size limit|expanded size/i.test(error.message)) {
      throw qrVerificationError('RESOURCE_LIMIT_EXCEEDED', 'DOCX XML part exceeds the supported size limit.');
    }
    if (error instanceof Error && error.name === 'TypeError') {
      throw qrVerificationError('INVALID_XML', 'DOCX XML must be valid UTF-8.');
    }
    throw error;
  }
}

function isStoryPart(name: string): boolean {
  return (
    name === 'word/document.xml' ||
    /^word\/(?:header[^/]*|footer[^/]*|footnotes|endnotes|comments)\.xml$/.test(name)
  );
}

function relationshipPartFor(sourcePart: string): string {
  const slash = sourcePart.lastIndexOf('/');
  const directory = slash < 0 ? '' : sourcePart.slice(0, slash + 1);
  const file = sourcePart.slice(slash + 1);
  return `${directory}_rels/${file}.rels`;
}

function imageDimensions(bytes: Buffer): { width: number; height: number } {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (
    bytes.length >= 24 &&
    bytes.subarray(0, 8).equals(pngSignature) &&
    bytes.readUInt32BE(8) === 13 &&
    bytes.toString('ascii', 12, 16) === 'IHDR'
  ) {
    const width = bytes.readUInt32BE(16);
    const height = bytes.readUInt32BE(20);
    if (width > 0 && height > 0) return { width, height };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const dimensions = jpegDimensions(bytes);
    if (dimensions) return dimensions;
  }
  throw qrVerificationError('INVALID_IMAGE', 'Floating drawing image is invalid.');
}

function jpegDimensions(
  bytes: Buffer,
): { width: number; height: number } | null {
  const startOfFrameMarkers = new Set([
    0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
    0xcf,
  ]);
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset];
    offset += 1;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return null;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return null;
    if (startOfFrameMarkers.has(marker!)) {
      if (segmentLength < 7) return null;
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += segmentLength;
  }
  return null;
}

function numericAttribute(tag: SaxesTagNS, local: string): number | null {
  return parseSafeInteger(stringAttribute(tag, local));
}

function parseSafeInteger(value: string | null): number | null {
  if (value === null || !/^-?\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function stringAttribute(tag: SaxesTagNS, local: string): string | null {
  for (const attribute of Object.values(tag.attributes)) {
    if (attribute.uri === '' && attribute.local === local) return attribute.value;
  }
  return null;
}

function relationshipAttribute(tag: SaxesTagNS, local: string): string | null {
  for (const attribute of Object.values(tag.attributes)) {
    if (attribute.uri === R_NS && attribute.local === local) return attribute.value;
  }
  return null;
}
