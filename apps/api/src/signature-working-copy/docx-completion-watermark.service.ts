import { createHash, randomBytes } from 'node:crypto';
import JSZip from 'jszip';

const DOCX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const EMU_PER_INCH = 914400;

const WATERMARK_NAMESPACES: Record<string, string> = {
  wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  wps: 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
  w14: 'http://schemas.microsoft.com/office/word/2010/wordml',
};

const SETTINGS_RELATIONSHIP_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings';

const SETTINGS_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml';

const WORD_MAIN_NAMESPACE =
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const PROTECTION_SPIN_COUNT = 100_000;

const RELATIONSHIPS_NAMESPACE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

interface WatermarkConfig {
  content: {
    text: string;
    placeholders?: string[];
  };
  position: {
    horizontal: 'left' | 'center' | 'right';
    vertical: 'top' | 'middle' | 'bottom';
    offsetX: number;
    offsetY: number;
  };
  style: {
    fontFamily: string;
    fontSize: number;
    fontWeight?: 'regular' | 'medium' | 'semibold' | 'bold';
    color: string;
    opacity: number;
    rotation: number;
  };
  pages: {
    mode: 'all' | 'last' | 'selected';
    selectedPages?: number[];
  };
  locked: boolean;
}

function formatCompletionTimestamp(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new Error('Completion timestamp tidak valid.');
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.day}-${values.month}-${values.year} ${values.hour}:${values.minute} WIB`;
}

function formatDownloadTimestamp(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new Error('Download timestamp tidak valid.');
  }

  return formatCompletionTimestamp(date);
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function resolveWatermarkText(
  text: string,
  completedAt: Date,
  downloadedAt: Date,
): string {
  const replacements: Record<string, string> = {
    '{{COMPLETED_AT}}': formatCompletionTimestamp(completedAt),
    '{{COMPLETION_DATE}}': new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
    }).format(completedAt),
    '{{DOWNLOADED_AT}}': formatDownloadTimestamp(downloadedAt),
  };

  return text.replace(
    /\{\{([A-Z_]+)\}\}/g,
    (placeholder) => replacements[placeholder] ?? placeholder,
  );
}

function getNextDrawingId(xml: string): number {
  const ids = [...xml.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)]
    .map((match) => Number(match[1]))
    .filter(Number.isSafeInteger);

  return ids.length > 0 ? Math.max(...ids) + 1 : 1;
}

function getNextRelationshipId(xml: string): string {
  const ids = [...xml.matchAll(/\bId="rId(\d+)"/g)]
    .map((match) => Number(match[1]))
    .filter(Number.isSafeInteger);

  return `rId${ids.length > 0 ? Math.max(...ids) + 1 : 1}`;
}

function getNextHeaderFileName(zip: JSZip): string {
  let index = 1;

  while (zip.file(`word/header${index}.xml`)) {
    index++;
  }

  return `header${index}.xml`;
}

function getHeaderReferenceTypes(sectionXml: string): Set<string> {
  const types = new Set<string>();
  const regex = /<w:headerReference\b[^>]*w:type="([^"]+)"/g;

  for (const match of sectionXml.matchAll(regex)) {
    types.add(match[1]);
  }

  return types;
}

function getHeaderReferences(sectionXml: string): Array<{
  type: 'default' | 'first' | 'even';
  relationshipId: string;
}> {
  const references: Array<{
    type: 'default' | 'first' | 'even';
    relationshipId: string;
  }> = [];

  const regex = /<w:headerReference\b([^>]*)\/?>/g;

  for (const match of sectionXml.matchAll(regex)) {
    const attributes = match[1];

    const type = attributes.match(/\bw:type="([^"]+)"/)?.[1];
    const relationshipId = attributes.match(/\br:id="([^"]+)"/)?.[1];

    if (
      (type === 'default' || type === 'first' || type === 'even') &&
      relationshipId
    ) {
      references.push({ type, relationshipId });
    }
  }

  return references;
}

function getRelationshipTarget(
  relationshipsXml: string,
  relationshipId: string,
): string | undefined {
  const relationships =
    relationshipsXml.match(/<Relationship\b[^>]*\/?>/g) ?? [];

  for (const relationship of relationships) {
    const id = relationship.match(/\bId="([^"]+)"/)?.[1];

    if (id !== relationshipId) {
      continue;
    }

    const target = relationship.match(/\bTarget="([^"]+)"/)?.[1];

    if (!target) {
      return undefined;
    }

    const decodedTarget = target
      .replaceAll('&amp;', '&')
      .replaceAll('&quot;', '"')
      .replaceAll('&apos;', "'");

    const segments = (
      decodedTarget.startsWith('/')
        ? decodedTarget.slice(1)
        : `word/${decodedTarget}`
    ).split('/');

    const normalized: string[] = [];

    for (const segment of segments) {
      if (segment === '..') {
        normalized.pop();
      } else if (segment !== '.' && segment !== '') {
        normalized.push(segment);
      }
    }

    return normalized.join('/');
  }

  return undefined;
}

function createHeaderReference(
  type: 'default' | 'first' | 'even',
  relationshipId: string,
): string {
  return `<w:headerReference w:type="${type}" r:id="${relationshipId}"/>`;
}

function appendWatermarkToHeaderXml(
  headerXml: string,
  drawing: string,
): string {
  const bodyEnd = headerXml.lastIndexOf('</w:hdr>');

  if (bodyEnd < 0) {
    throw new Error('Struktur DOCX header tidak valid.');
  }

  const paragraph = `<w:p>${drawing}</w:p>`;

  return headerXml.slice(0, bodyEnd) + paragraph + headerXml.slice(bodyEnd);
}

function hasWatermarkDrawing(headerXml: string): boolean {
  return headerXml.includes('EDW_COMPLETION_WATERMARK');
}

function ensureXmlNamespace(
  xml: string,
  prefix: string,
  namespace: string,
): string {
  if (xml.includes(`xmlns:${prefix}=`)) {
    return xml;
  }

  return xml.replace(
    /<(w:hdr|w:document)\b/,
    `<$1 xmlns:${prefix}="${namespace}"`,
  );
}

function addHeaderContentType(
  contentTypesXml: string,
  headerFileName: string,
): string {
  const normalizedFileName = headerFileName
    .replace(/^\/+/, '')
    .replace(/^word\//, '');

  const partName = `/word/${normalizedFileName}`;

  if (contentTypesXml.includes(`PartName="${partName}"`)) {
    return contentTypesXml;
  }

  const override =
    `<Override PartName="${partName}" ` +
    'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>';

  const closingIndex = contentTypesXml.lastIndexOf('</Types>');

  if (closingIndex < 0) {
    throw new Error('Invalid [Content_Types].xml: missing closing Types tag.');
  }

  return (
    contentTypesXml.slice(0, closingIndex) +
    override +
    contentTypesXml.slice(closingIndex)
  );
}

function addHeaderRelationship(
  relationshipsXml: string,
  relationshipId: string,
  headerFileName: string,
): string {
  const relationshipType =
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships/header';

  const relationship =
    `<Relationship Id="${relationshipId}" ` +
    `Type="${relationshipType}" ` +
    `Target="${headerFileName.replace(/^word\//, '')}"/>`;

  const closingIndex = relationshipsXml.lastIndexOf('</Relationships>');

  if (closingIndex < 0) {
    throw new Error('DOCX document relationships tidak valid.');
  }

  return (
    relationshipsXml.slice(0, closingIndex) +
    relationship +
    relationshipsXml.slice(closingIndex)
  );
}

function addHeaderReferencesToSection(
  sectionXml: string,
  references: Array<{
    type: 'default' | 'first' | 'even';
    relationshipId: string;
  }>,
): string {
  const existingTypes = getHeaderReferenceTypes(sectionXml);

  const missingReferences = references
    .filter((reference) => !existingTypes.has(reference.type))
    .map((reference) =>
      createHeaderReference(reference.type, reference.relationshipId),
    );

  if (missingReferences.length === 0) {
    return sectionXml;
  }

  const openingTagEnd = sectionXml.indexOf('>');

  if (!sectionXml.startsWith('<w:sectPr') || openingTagEnd < 0) {
    throw new Error('Elemen section properties DOCX tidak valid.');
  }

  return (
    sectionXml.slice(0, openingTagEnd + 1) +
    missingReferences.join('') +
    sectionXml.slice(openingTagEnd + 1)
  );
}

function createTimestampDrawing(timestamp: string, drawingId: number): string {
  const width = Math.round(2.2 * EMU_PER_INCH);
  const height = Math.round(0.25 * EMU_PER_INCH);

  return `
<w:r>
  <w:drawing>
    <wp:anchor
      distT="0"
      distB="0"
      distL="0"
      distR="0"
      simplePos="0"
      relativeHeight="251658240"
      behindDoc="0"
      locked="0"
      layoutInCell="1"
      allowOverlap="1">
      <wp:simplePos x="0" y="0"/>
      <wp:positionH relativeFrom="page">
        <wp:align>right</wp:align>
      </wp:positionH>
      <wp:positionV relativeFrom="page">
        <wp:align>bottom</wp:align>
      </wp:positionV>
      <wp:extent cx="${width}" cy="${height}"/>
      <wp:effectExtent l="0" t="0" r="0" b="0"/>
      <wp:wrapNone/>
      <wp:docPr id="${drawingId}" name="Completion Timestamp"/>
      <wp:cNvGraphicFramePr/>
      <a:graphic>
        <a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
          <wps:wsp>
            <wps:cNvSpPr txBox="1">
              <a:spLocks noSelect="1" noRot="1" noChangeAspect="1" noMove="1" noResize="1" noEditPoints="1" noAdjustHandles="1" noChangeArrowheads="1" noChangeShapeType="1" noTextEdit="1"/>
            </wps:cNvSpPr>
            <wps:spPr>
              <a:xfrm>
                <a:off x="0" y="0"/>
                <a:ext cx="${width}" cy="${height}"/>
              </a:xfrm>
              <a:prstGeom prst="rect">
                <a:avLst/>
              </a:prstGeom>
              <a:noFill/>
              <a:ln w="0">
                <a:noFill/>
              </a:ln>
            </wps:spPr>
            <wps:txbx>
              <w:txbxContent>
                <w:p>
                  <w:pPr>
                    <w:jc w:val="right"/>
                  </w:pPr>
                  <w:r>
                    <w:rPr>
                      <w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>
                      <w:sz w:val="16"/>
                      <w:color w:val="666666"/>
                    </w:rPr>
                    <w:t>${escapeXml(timestamp)}</w:t>
                  </w:r>
                </w:p>
              </w:txbxContent>
            </wps:txbx>
            <wps:bodyPr
              rot="0"
              vert="horz"
              wrap="none"
              lIns="0"
              tIns="0"
              rIns="0"
              bIns="0"
              anchor="ctr"/>
          </wps:wsp>
        </a:graphicData>
      </a:graphic>
    </wp:anchor>
  </w:drawing>
</w:r>`;
}

function createConfiguredWatermarkDrawing(
  config: WatermarkConfig,
  text: string,
  drawingId: number,
): string {
  const sourceColor = config.style.color.replace('#', '').toUpperCase();
  const opacity = Math.max(0, Math.min(1, config.style.opacity));

  const color = [0, 2, 4]
    .map((index) => {
      const channel = parseInt(sourceColor.slice(index, index + 2), 16);
      const blended = Math.round(255 - (255 - channel) * opacity);

      return blended.toString(16).padStart(2, '0');
    })
    .join('')
    .toUpperCase();

  const rotation = Math.round(config.style.rotation * 60000);

  const boldProperty =
    config.style.fontWeight === 'semibold' || config.style.fontWeight === 'bold'
      ? '<w:b/>'
      : '';

  // Dynamic watermark sizing
  // Preserve the font size configured by the user.
  // Allow the text box to extend beyond the page boundaries.

  const fontSize = Math.round(config.style.fontSize * 2);

  // Estimate text width using the configured font size.
  const estimatedTextWidth = text.length * config.style.fontSize * 0.65 * 12700;

  // Add horizontal breathing room to prevent clipping.
  const width = Math.max(
    Math.round(estimatedTextWidth * 1.2),
    Math.round(config.style.fontSize * 4 * 12700),
  );

  // Give the text box enough vertical space.
  const height = Math.round(config.style.fontSize * 2.5 * 12700);

  // Keep the anchor extent identical to the shape extent. Rotation lives on
  // a:xfrm@rot and turns the text box about its centre; inflating wp:extent to
  // an ad-hoc rotated bounding box shifts that centre in Word/OpenDoc.
  const extentWidth = width;
  const extentHeight = height;

  const horizontalOffset = Math.round(config.position.offsetX * 12700);
  const verticalOffset = Math.round(config.position.offsetY * 12700);

  const verticalAlign =
    config.position.vertical === 'middle' ? 'center' : config.position.vertical;

  const horizontalPosition =
    horizontalOffset === 0
      ? `<wp:align>${config.position.horizontal}</wp:align>`
      : `<wp:posOffset>${horizontalOffset}</wp:posOffset>`;

  const verticalPosition =
    verticalOffset === 0
      ? `<wp:align>${verticalAlign}</wp:align>`
      : `<wp:posOffset>${verticalOffset}</wp:posOffset>`;

  const justification = config.position.horizontal;

  return `
<w:r>
  <w:drawing>
    <wp:anchor
      distT="0"
      distB="0"
      distL="0"
      distR="0"
      simplePos="0"
      relativeHeight="251658240"
      behindDoc="1"
      locked="${config.locked ? '1' : '0'}"
      layoutInCell="1"
      allowOverlap="1">
      <wp:simplePos x="0" y="0"/>
      <wp:positionH relativeFrom="page">
        ${horizontalPosition}
      </wp:positionH>
      <wp:positionV relativeFrom="page">
        ${verticalPosition}
      </wp:positionV>
      <wp:extent cx="${extentWidth}" cy="${extentHeight}"/>
      <wp:effectExtent l="0" t="0" r="0" b="0"/>
      <wp:wrapNone/>
      <wp:docPr
        id="${drawingId}"
        name="Master Watermark"
        descr="EDW_COMPLETION_WATERMARK"/>
      <wp:cNvGraphicFramePr/>
      <a:graphic>
        <a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
          <wps:wsp>
            <wps:cNvSpPr txBox="1">
              <a:spLocks noSelect="1" noRot="1" noChangeAspect="1" noMove="1" noResize="1" noEditPoints="1" noAdjustHandles="1" noChangeArrowheads="1" noChangeShapeType="1" noTextEdit="1"/>
            </wps:cNvSpPr>
            <wps:spPr>
              <a:xfrm rot="${rotation}">
                <a:off x="0" y="0"/>
                <a:ext cx="${width}" cy="${height}"/>
              </a:xfrm>
              <a:prstGeom prst="rect">
                <a:avLst/>
              </a:prstGeom>
              <a:noFill/>
              <a:ln w="0">
                <a:noFill/>
              </a:ln>
            </wps:spPr>

            <wps:txbx>
              <w:txbxContent>
                <w:p>
                  <w:pPr>
                    <w:jc w:val="${justification}"/>
                    <w:spacing w:before="0" w:after="0"/>
                    <w:contextualSpacing/>
                  </w:pPr>
                  <w:r>
                    <w:rPr>
                      <w:rFonts
                        w:ascii="${escapeXml(config.style.fontFamily)}"
                        w:hAnsi="${escapeXml(config.style.fontFamily)}"/>
                      ${boldProperty}
                      <w:sz w:val="${fontSize}"/>
                      <w:color w:val="${color}"/>
                    </w:rPr>
                    <w:t xml:space="preserve">${escapeXml(text)}</w:t>
                  </w:r>
                </w:p>
              </w:txbxContent>
            </wps:txbx>
            <wps:bodyPr
              rot="0"
              vert="horz"
              wrap="none"
              horzOverflow="overflow"
              vertOverflow="overflow"
              lIns="0"
              tIns="0"
              rIns="0"
              bIns="0"
              anchor="ctr"/>
          </wps:wsp>
        </a:graphicData>
      </a:graphic>
    </wp:anchor>
  </w:drawing>
</w:r>`;
}

function getNextPermissionId(documentXml: string): number {
  const ids = [...documentXml.matchAll(/<w:permStart\b[^>]*\bw:id="(\d+)"/g)]
    .map((match) => Number(match[1]))
    .filter(Number.isSafeInteger);

  return ids.length > 0 ? Math.max(...ids) + 1 : 0;
}

/**
 * Generates an ECMA-376 Part 1 §17.15.1.29 `w:documentProtection` element
 * using SHA-512 (`cryptAlgorithmSid="14"`).
 *
 * Uses a cryptographically random per-document secret so no static password
 * is embedded in source code or shared across documents.
 */
function buildDocumentProtectionXml(): string {
  const password = randomBytes(24).toString('base64url');
  const salt = randomBytes(16);
  const passwordBytes = Buffer.from(password, 'utf16le');

  let hash = createHash('sha512')
    .update(Buffer.concat([salt, passwordBytes]))
    .digest();

  const iterator = Buffer.allocUnsafe(4);
  for (let i = 0; i < PROTECTION_SPIN_COUNT; i++) {
    iterator.writeUInt32LE(i, 0);
    hash = createHash('sha512')
      .update(Buffer.concat([hash, iterator]))
      .digest();
  }

  return (
    `<w:documentProtection` +
    ` w:edit="readOnly"` +
    ` w:enforcement="1"` +
    ` w:cryptProviderType="rsaAES"` +
    ` w:cryptAlgorithmClass="hash"` +
    ` w:cryptAlgorithmType="typeAny"` +
    ` w:cryptAlgorithmSid="14"` +
    ` w:cryptSpinCount="${PROTECTION_SPIN_COUNT}"` +
    ` w:hash="${hash.toString('base64')}"` +
    ` w:salt="${salt.toString('base64')}"/>`
  );
}

function addSettingsRelationship(
  relationshipsXml: string,
  relationshipId: string,
): string {
  if (relationshipsXml.includes(`Type="${SETTINGS_RELATIONSHIP_TYPE}"`)) {
    return relationshipsXml;
  }

  const relationship =
    `<Relationship Id="${relationshipId}" ` +
    `Type="${SETTINGS_RELATIONSHIP_TYPE}" ` +
    `Target="settings.xml"/>`;

  const closingIndex = relationshipsXml.lastIndexOf('</Relationships>');
  if (closingIndex < 0) {
    throw new Error('DOCX document relationships tidak valid.');
  }

  return (
    relationshipsXml.slice(0, closingIndex) +
    relationship +
    relationshipsXml.slice(closingIndex)
  );
}

function addSettingsContentType(contentTypesXml: string): string {
  if (contentTypesXml.includes('PartName="/word/settings.xml"')) {
    return contentTypesXml;
  }

  const override =
    `<Override PartName="/word/settings.xml" ` +
    `ContentType="${SETTINGS_CONTENT_TYPE}"/>`;

  const closingIndex = contentTypesXml.lastIndexOf('</Types>');
  if (closingIndex < 0) {
    throw new Error('Invalid [Content_Types].xml: missing closing Types tag.');
  }

  return (
    contentTypesXml.slice(0, closingIndex) +
    override +
    contentTypesXml.slice(closingIndex)
  );
}

async function applyDocumentProtectionToSettings(
  zip: JSZip,
  relationshipsXml: string,
  contentTypesXml: string,
): Promise<{ relationshipsXml: string; contentTypesXml: string }> {
  const protectionXml = buildDocumentProtectionXml();
  const settingsPath = 'word/settings.xml';
  const existingSettings = zip.file(settingsPath);

  if (existingSettings) {
    let settingsXml = await existingSettings.async('string');
    settingsXml = settingsXml.replace(
      /<w:documentProtection\b[^>]*\/>|<w:documentProtection\b[^>]*>[\s\S]*?<\/w:documentProtection>/g,
      '',
    );
    const closingIndex = settingsXml.lastIndexOf('</w:settings>');
    if (closingIndex < 0) {
      throw new Error('Struktur DOCX settings.xml tidak valid.');
    }
    settingsXml =
      settingsXml.slice(0, closingIndex) +
      protectionXml +
      settingsXml.slice(closingIndex);
    zip.file(settingsPath, settingsXml);
  } else {
    const settingsXml =
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:settings xmlns:w="${WORD_MAIN_NAMESPACE}">` +
      protectionXml +
      `</w:settings>`;
    zip.file(settingsPath, settingsXml);
  }

  const relId = getNextRelationshipId(relationshipsXml);
  return {
    relationshipsXml: addSettingsRelationship(relationshipsXml, relId),
    contentTypesXml: addSettingsContentType(contentTypesXml),
  };
}

/**
 * Wraps the editable body content with `w:permStart`/`w:permEnd`
 * (`w:edGrp="everyone"`). For `mode: 'all'`, `permEnd` is placed before the
 * trailing `<w:sectPr>` so every paragraph and table stays editable while
 * headers remain locked. For `mode: 'last'`, `permEndBeforeIndex` places
 * `permEnd` immediately before the watermark `<w:r>`.
 */
function wrapEditableRange(
  documentXml: string,
  permEndBeforeIndex: number,
): string {
  const bodyOpenMatch = /<w:body\b[^>]*>/.exec(documentXml);
  if (!bodyOpenMatch) {
    throw new Error('DOCX tidak memiliki elemen w:body.');
  }

  const permStartIndex = bodyOpenMatch.index + bodyOpenMatch[0].length;
  if (permEndBeforeIndex < permStartIndex) {
    throw new Error('Posisi editable range DOCX tidak valid.');
  }

  const permId = getNextPermissionId(documentXml);
  const permStart = `<w:permStart w:id="${permId}" w:edGrp="everyone"/>`;
  const permEnd = `<w:permEnd w:id="${permId}"/>`;

  return (
    documentXml.slice(0, permStartIndex) +
    permStart +
    documentXml.slice(permStartIndex, permEndBeforeIndex) +
    permEnd +
    documentXml.slice(permEndBeforeIndex)
  );
}

async function getNextPackageDrawingId(zip: JSZip): Promise<number> {
  let maxId = 0;

  const fileNames = Object.keys(zip.files).filter(
    (fileName) =>
      fileName.startsWith('word/') &&
      fileName.endsWith('.xml') &&
      !zip.files[fileName].dir,
  );

  for (const fileName of fileNames) {
    const xml = await zip.file(fileName)!.async('string');

    const regex = /<wp:docPr\b[^>]*\bid="(\d+)"/g;

    for (const match of xml.matchAll(regex)) {
      const id = Number(match[1]);

      if (Number.isSafeInteger(id)) {
        maxId = Math.max(maxId, id);
      }
    }
  }

  return maxId + 1;
}

export class DocxCompletionWatermarkService {
  async addConfiguredWatermark(
    originalBytes: Buffer,
    completedAt: Date,
    config: WatermarkConfig,
    downloadedAt: Date = new Date(),
  ): Promise<Buffer> {
    if (!Buffer.isBuffer(originalBytes) || originalBytes.length === 0) {
      throw new Error('DOCX tidak valid atau kosong.');
    }

    if (config.pages.mode === 'selected') {
      throw new Error('Watermark untuk halaman tertentu belum didukung.');
    }

    const text = resolveWatermarkText(
      config.content.text,
      completedAt,
      downloadedAt,
    );
    const zip = await JSZip.loadAsync(originalBytes);

    const documentPart = zip.file('word/document.xml');

    if (!documentPart) {
      throw new Error('DOCX tidak memiliki word/document.xml.');
    }

    let documentXml = await documentPart.async('string');

    const drawingIdStart = await getNextPackageDrawingId(zip);
    let nextDrawingId = drawingIdStart;

    // Mode LAST: sisipkan watermark pada paragraf terakhir.
    if (config.pages.mode === 'last') {
      const relationshipsPath = 'word/_rels/document.xml.rels';
      const contentTypesPath = '[Content_Types].xml';

      const relationshipsPart = zip.file(relationshipsPath);
      const contentTypesPart = zip.file(contentTypesPath);

      if (!relationshipsPart || !contentTypesPart) {
        throw new Error(
          'DOCX tidak memiliki document relationships atau Content Types.',
        );
      }

      // Tambahkan namespace terlebih dahulu karena proses ini
      // dapat mengubah panjang documentXml.
      for (const [prefix, namespace] of Object.entries(WATERMARK_NAMESPACES)) {
        documentXml = ensureXmlNamespace(documentXml, prefix, namespace);
      }

      // Hitung posisi setelah seluruh perubahan namespace selesai.
      const bodyEnd = documentXml.lastIndexOf('</w:body>');
      const paragraphEnd = documentXml.lastIndexOf('</w:p>', bodyEnd);

      if (bodyEnd < 0 || paragraphEnd < 0) {
        throw new Error('Tidak dapat menemukan paragraf terakhir pada DOCX.');
      }

      const drawing = createConfiguredWatermarkDrawing(
        config,
        text,
        nextDrawingId,
      );

      documentXml =
        documentXml.slice(0, paragraphEnd) +
        drawing +
        documentXml.slice(paragraphEnd);

      // Editable range berakhir tepat sebelum run watermark sehingga isi
      // dokumen tetap dapat diedit normal sementara objek watermark terkunci.
      documentXml = wrapEditableRange(documentXml, paragraphEnd);

      const protectedMeta = await applyDocumentProtectionToSettings(
        zip,
        await relationshipsPart.async('string'),
        await contentTypesPart.async('string'),
      );

      zip.file('word/document.xml', documentXml);
      zip.file(relationshipsPath, protectedMeta.relationshipsXml);
      zip.file(contentTypesPath, protectedMeta.contentTypesXml);

      return zip.generateAsync({
        type: 'nodebuffer',
        mimeType: DOCX_CONTENT_TYPE,
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
    }

    // Mode ALL: gunakan header agar watermark berulang pada halaman.
    const relationshipsPath = 'word/_rels/document.xml.rels';
    const contentTypesPath = '[Content_Types].xml';

    const relationshipsPart = zip.file(relationshipsPath);
    const contentTypesPart = zip.file(contentTypesPath);

    if (!relationshipsPart || !contentTypesPart) {
      throw new Error(
        'DOCX tidak memiliki document relationships atau Content Types.',
      );
    }

    let relationshipsXml = await relationshipsPart.async('string');
    let contentTypesXml = await contentTypesPart.async('string');

    documentXml = ensureXmlNamespace(documentXml, 'r', RELATIONSHIPS_NAMESPACE);

    const sectionRegex = /<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/g;

    const sections = [...documentXml.matchAll(sectionRegex)];

    if (sections.length === 0) {
      throw new Error('DOCX tidak memiliki section properties.');
    }

    const requiredTypes = ['default', 'first', 'even'] as const;
    type HeaderType = (typeof requiredTypes)[number];

    const processedHeaders = new Set<string>();
    const inheritedHeaderTypes = new Set<HeaderType>();
    const newHeaders = new Map<
      HeaderType,
      { fileName: string; relationshipId: string }
    >();
    const updatedSections: string[] = [];

    for (const sectionMatch of sections) {
      let sectionXml = sectionMatch[0];
      const existingReferences = getHeaderReferences(sectionXml);

      // Tambahkan watermark pada header yang sudah tersedia.
      for (const reference of existingReferences) {
        const headerPath = getRelationshipTarget(
          relationshipsXml,
          reference.relationshipId,
        );

        if (!headerPath) {
          throw new Error(
            `Header relationship ${reference.relationshipId} tidak ditemukan.`,
          );
        }

        if (!processedHeaders.has(headerPath)) {
          const headerPart = zip.file(headerPath);

          if (!headerPart) {
            throw new Error(`File header ${headerPath} tidak ditemukan.`);
          }

          let headerXml = await headerPart.async('string');

          if (!hasWatermarkDrawing(headerXml)) {
            const drawing = createConfiguredWatermarkDrawing(
              config,
              text,
              nextDrawingId++,
            );

            headerXml = appendWatermarkToHeaderXml(headerXml, drawing);

            for (const [prefix, namespace] of Object.entries(
              WATERMARK_NAMESPACES,
            )) {
              headerXml = ensureXmlNamespace(headerXml, prefix, namespace);
            }

            zip.file(headerPath, headerXml);
          }

          processedHeaders.add(headerPath);
        }

        inheritedHeaderTypes.add(reference.type);
      }

      // Buat header watermark hanya jika section ini belum memiliki
      // dan tidak mewarisi header jenis tersebut dari section sebelumnya.
      const referencesToAdd: Array<{
        type: HeaderType;
        relationshipId: string;
      }> = [];

      for (const type of requiredTypes) {
        if (
          existingReferences.some((reference) => reference.type === type) ||
          inheritedHeaderTypes.has(type)
        ) {
          continue;
        }

        let createdHeader = newHeaders.get(type);

        if (!createdHeader) {
          const headerFileName = getNextHeaderFileName(zip);
          const relationshipId = getNextRelationshipId(relationshipsXml);

          const drawing = createConfiguredWatermarkDrawing(
            config,
            text,
            nextDrawingId++,
          );

          let headerXml =
            `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
            `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
            `<w:p>${drawing}</w:p>` +
            `</w:hdr>`;

          for (const [prefix, namespace] of Object.entries(
            WATERMARK_NAMESPACES,
          )) {
            headerXml = ensureXmlNamespace(headerXml, prefix, namespace);
          }

          zip.file(`word/${headerFileName}`, headerXml);

          relationshipsXml = addHeaderRelationship(
            relationshipsXml,
            relationshipId,
            headerFileName,
          );

          contentTypesXml = addHeaderContentType(
            contentTypesXml,
            headerFileName,
          );

          createdHeader = { fileName: headerFileName, relationshipId };
          newHeaders.set(type, createdHeader);
        }

        referencesToAdd.push({
          type,
          relationshipId: createdHeader.relationshipId,
        });
        inheritedHeaderTypes.add(type);
      }

      if (referencesToAdd.length > 0) {
        sectionXml = addHeaderReferencesToSection(sectionXml, referencesToAdd);
      }

      updatedSections.push(sectionXml);
    }

    let sectionIndex = 0;
    documentXml = documentXml.replace(
      sectionRegex,
      () => updatedSections[sectionIndex++],
    );

    // Bungkus seluruh isi body sebagai editable range agar header watermark
    // tetap terkunci sementara konten utama dokumen dapat diedit normal.
    const bodyEnd = documentXml.lastIndexOf('</w:body>');
    const lastSectPr = documentXml.lastIndexOf('<w:sectPr', bodyEnd);
    const permEndBeforeIndex = lastSectPr >= 0 ? lastSectPr : bodyEnd;
    documentXml = wrapEditableRange(documentXml, permEndBeforeIndex);

    const protectedMeta = await applyDocumentProtectionToSettings(
      zip,
      relationshipsXml,
      contentTypesXml,
    );

    zip.file('word/document.xml', documentXml);
    zip.file(relationshipsPath, protectedMeta.relationshipsXml);
    zip.file(contentTypesPath, protectedMeta.contentTypesXml);

    return zip.generateAsync({
      type: 'nodebuffer',
      mimeType: DOCX_CONTENT_TYPE,
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  async addCompletionTimestamp(
    originalBytes: Buffer,
    completedAt: Date,
  ): Promise<Buffer> {
    if (!Buffer.isBuffer(originalBytes) || originalBytes.length === 0) {
      throw new Error('DOCX tidak valid atau kosong.');
    }

    const timestamp = formatCompletionTimestamp(completedAt);
    const zip = await JSZip.loadAsync(originalBytes);

    const documentPart = zip.file('word/document.xml');

    if (!documentPart) {
      throw new Error('DOCX tidak memiliki word/document.xml.');
    }

    let xml = await documentPart.async('string');

    const requiredNamespaces: Record<string, string> = {
      wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
      a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
      wps: 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
    };

    for (const [prefix, namespace] of Object.entries(requiredNamespaces)) {
      const declaration = `xmlns:${prefix}=`;

      if (!xml.includes(declaration)) {
        xml = xml.replace(
          /<w:document\b/,
          `<w:document xmlns:${prefix}="${namespace}"`,
        );
      }
    }

    const bodyEnd = xml.lastIndexOf('</w:body>');
    const paragraphEnd = xml.lastIndexOf('</w:p>', bodyEnd);

    if (bodyEnd < 0 || paragraphEnd < 0) {
      throw new Error('Tidak dapat menemukan paragraf terakhir pada DOCX.');
    }

    const drawingId = getNextDrawingId(xml);

    const drawing = createTimestampDrawing(timestamp, drawingId);

    xml = xml.slice(0, paragraphEnd) + drawing + xml.slice(paragraphEnd);

    zip.file('word/document.xml', xml);

    const output = await zip.generateAsync({
      type: 'nodebuffer',
      mimeType: DOCX_CONTENT_TYPE,
      compression: 'DEFLATE',
      compressionOptions: {
        level: 6,
      },
    });

    return output;
  }
}
