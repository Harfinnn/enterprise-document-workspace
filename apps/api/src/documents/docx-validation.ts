import { inflateRawSync } from 'node:zlib';
import { BadRequestException } from '@nestjs/common';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_FILE_SIGNATURE = 0x02014b50;
const LOCAL_FILE_SIGNATURE = 0x04034b50;
const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const MAX_DOCX_ENTRIES = 20_000;
const MAX_TOTAL_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const MAX_XML_ENTRY_BYTES = 32 * 1024 * 1024;
const MAX_DOCX_SOURCE_BYTES = 20 * 1024 * 1024;

export const DOCX_RESOURCE_LIMITS = Object.freeze({
  maxSourceBytes: MAX_DOCX_SOURCE_BYTES,
  maxEntries: MAX_DOCX_ENTRIES,
  maxTotalUncompressedBytes: MAX_TOTAL_UNCOMPRESSED_BYTES,
  maxXmlEntryBytes: MAX_XML_ENTRY_BYTES,
});

interface ZipEntry {
  name: string;
  flags: number;
  compressionMethod: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

interface ZipDirectory {
  entries: ZipEntry[];
  offset: number;
}

export interface ValidatedDocxArchive {
  readonly entryNames: readonly string[];
  hasEntry(name: string): boolean;
  readEntry(name: string, maxOutputBytes?: number): Buffer;
}

/** Validates the ZIP/OOXML envelope without trusting the filename or MIME. */
export function validateDocxBuffer(bytes: Buffer): void {
  if (bytes.length === 0) {
    throw new BadRequestException('DOCX file is empty.');
  }
  if (bytes.length > MAX_DOCX_SOURCE_BYTES) {
    throw new BadRequestException('DOCX exceeds the supported source size limit.');
  }

  if (bytes.length < 4 || bytes.readUInt32LE(0) !== LOCAL_FILE_SIGNATURE) {
    if (bytes.subarray(0, 8).equals(Buffer.from('D0CF11E0A1B11AE1', 'hex'))) {
      throw new BadRequestException(
        'Password-protected or legacy Office documents are not supported; provide an unencrypted DOCX.',
      );
    }
    throw new BadRequestException(
      'Source file is not a valid DOCX ZIP container.',
    );
  }

  const directory = readCentralDirectory(bytes);
  const byName = new Map(directory.entries.map((entry) => [entry.name, entry]));

  if (byName.has('EncryptionInfo') || byName.has('EncryptedPackage')) {
    throw new BadRequestException(
      'Password-protected DOCX files are not supported.',
    );
  }

  const contentTypesEntry = byName.get('[Content_Types].xml');
  const documentEntry = byName.get('word/document.xml');
  if (!contentTypesEntry || !documentEntry) {
    throw new BadRequestException(
      'DOCX is missing required OOXML document parts.',
    );
  }

  const contentTypes = decodeXml(
    readXmlEntry(bytes, contentTypesEntry, directory.offset),
  );
  const documentXml = decodeXml(
    readXmlEntry(bytes, documentEntry, directory.offset),
  );

  if (
    /<!DOCTYPE|<!ENTITY/i.test(contentTypes) ||
    /<!DOCTYPE|<!ENTITY/i.test(documentXml)
  ) {
    throw new BadRequestException(
      'DOCX contains unsupported XML declarations.',
    );
  }

  if (
    !/<(?:[A-Za-z_][\w.-]*:)?Types(?:\s|>)/.test(contentTypes) ||
    !contentTypes.includes(DOCX_MIME)
  ) {
    throw new BadRequestException('DOCX content types are invalid.');
  }

  if (!/<(?:[A-Za-z_][\w.-]*:)?document(?:\s|>)/.test(documentXml)) {
    throw new BadRequestException('DOCX main document part is invalid.');
  }
}

/** Opens the existing validated ZIP reader for bounded in-memory part reads. */
export function openValidatedDocxArchive(
  bytes: Buffer,
): ValidatedDocxArchive {
  validateDocxBuffer(bytes);
  const directory = readCentralDirectory(bytes);
  const entryByName = new Map(
    directory.entries.map((entry) => [entry.name, entry]),
  );
  let bytesRead = 0;
  const readEntry = (name: string, maxOutputBytes = MAX_XML_ENTRY_BYTES) => {
    const entry = entryByName.get(name);
    if (!entry) {
      throw new BadRequestException('DOCX part is missing.');
    }
    const part = readZipEntry(
      bytes,
      entry,
      directory.offset,
      maxOutputBytes,
    );
    bytesRead += part.length;
    if (bytesRead > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new BadRequestException(
        'DOCX parts exceed the supported expanded size limit.',
      );
    }
    return part;
  };
  return Object.freeze({
    entryNames: Object.freeze([...entryByName.keys()]),
    hasEntry: (name: string) => entryByName.has(name),
    readEntry,
  });
}

function readCentralDirectory(bytes: Buffer): ZipDirectory {
  const eocdOffset = findEndOfCentralDirectory(bytes);
  if (eocdOffset < 0) {
    throw new BadRequestException('DOCX ZIP directory is incomplete.');
  }

  const diskNumber = bytes.readUInt16LE(eocdOffset + 4);
  const centralDirectoryDisk = bytes.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = bytes.readUInt16LE(eocdOffset + 8);
  const entryCount = bytes.readUInt16LE(eocdOffset + 10);
  const centralDirectorySize = bytes.readUInt32LE(eocdOffset + 12);
  const centralDirectoryOffset = bytes.readUInt32LE(eocdOffset + 16);
  const commentLength = bytes.readUInt16LE(eocdOffset + 20);

  if (
    eocdOffset + 22 + commentLength !== bytes.length ||
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    entriesOnDisk !== entryCount ||
    entryCount === 0xffff ||
    centralDirectorySize === 0xffffffff ||
    centralDirectoryOffset === 0xffffffff ||
    entryCount > MAX_DOCX_ENTRIES ||
    centralDirectoryOffset + centralDirectorySize > eocdOffset
  ) {
    throw new BadRequestException(
      'DOCX ZIP directory is invalid or unsupported.',
    );
  }

  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let cursor = centralDirectoryOffset;
  let totalUncompressedBytes = 0;

  for (let index = 0; index < entryCount; index += 1) {
    ensureRange(bytes, cursor, 46);
    if (bytes.readUInt32LE(cursor) !== CENTRAL_FILE_SIGNATURE) {
      throw new BadRequestException('DOCX ZIP directory entry is invalid.');
    }

    const flags = bytes.readUInt16LE(cursor + 8);
    const compressionMethod = bytes.readUInt16LE(cursor + 10);
    const crc32 = bytes.readUInt32LE(cursor + 16);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const uncompressedSize = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const entryCommentLength = bytes.readUInt16LE(cursor + 32);
    const startDisk = bytes.readUInt16LE(cursor + 34);
    const localHeaderOffset = bytes.readUInt32LE(cursor + 42);
    const variableLength = nameLength + extraLength + entryCommentLength;
    ensureRange(bytes, cursor + 46, variableLength);

    if (
      startDisk !== 0 ||
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      localHeaderOffset === 0xffffffff ||
      (flags & 0x0001) !== 0
    ) {
      throw new BadRequestException(
        'Encrypted, multi-disk, or ZIP64 DOCX files are not supported.',
      );
    }

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = decodeZipName(nameBytes, (flags & 0x0800) !== 0);
    if (
      !name ||
      name.startsWith('/') ||
      /^[a-zA-Z]:/.test(name) ||
      name.includes('\\') ||
      names.has(name) ||
      name.split('/').some((part) => part === '..')
    ) {
      throw new BadRequestException('DOCX ZIP contains an invalid entry name.');
    }
    names.add(name);

    totalUncompressedBytes += uncompressedSize;
    if (totalUncompressedBytes > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new BadRequestException(
        'DOCX expands beyond the supported size limit.',
      );
    }

    entries.push({
      name,
      flags,
      compressionMethod,
      crc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    cursor += 46 + variableLength;
  }

  if (cursor !== centralDirectoryOffset + centralDirectorySize) {
    throw new BadRequestException('DOCX ZIP directory length is inconsistent.');
  }

  return { entries, offset: centralDirectoryOffset };
}

function findEndOfCentralDirectory(bytes: Buffer): number {
  const minimumOffset = Math.max(0, bytes.length - 22 - 0xffff);
  for (let offset = bytes.length - 22; offset >= minimumOffset; offset -= 1) {
    if (bytes.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

function readXmlEntry(
  bytes: Buffer,
  entry: ZipEntry,
  centralDirectoryOffset: number,
): Buffer {
  return readZipEntry(
    bytes,
    entry,
    centralDirectoryOffset,
    MAX_XML_ENTRY_BYTES,
  );
}

function readZipEntry(
  bytes: Buffer,
  entry: ZipEntry,
  centralDirectoryOffset: number,
  maxOutputBytes: number,
): Buffer {
  if (
    !Number.isSafeInteger(maxOutputBytes) ||
    maxOutputBytes <= 0 ||
    maxOutputBytes > MAX_TOTAL_UNCOMPRESSED_BYTES
  ) {
    throw new RangeError('Invalid DOCX entry size limit.');
  }
  if (entry.uncompressedSize > maxOutputBytes) {
    throw new BadRequestException(
      'DOCX entry exceeds the supported expanded size limit.',
    );
  }

  const offset = entry.localHeaderOffset;
  ensureRange(bytes, offset, 30);
  if (
    offset >= centralDirectoryOffset ||
    bytes.readUInt32LE(offset) !== LOCAL_FILE_SIGNATURE
  ) {
    throw new BadRequestException('DOCX local ZIP header is invalid.');
  }

  const flags = bytes.readUInt16LE(offset + 6);
  const method = bytes.readUInt16LE(offset + 8);
  const fileNameLength = bytes.readUInt16LE(offset + 26);
  const extraLength = bytes.readUInt16LE(offset + 28);
  const nameOffset = offset + 30;
  const dataOffset = nameOffset + fileNameLength + extraLength;
  ensureRange(bytes, nameOffset, fileNameLength + extraLength);

  const localName = decodeZipName(
    bytes.subarray(nameOffset, nameOffset + fileNameLength),
    (flags & 0x0800) !== 0,
  );
  if (
    localName !== entry.name ||
    method !== entry.compressionMethod ||
    flags !== entry.flags
  ) {
    throw new BadRequestException(
      'DOCX local ZIP header does not match its directory.',
    );
  }

  ensureRange(bytes, dataOffset, entry.compressedSize);
  if (
    dataOffset + entry.compressedSize > centralDirectoryOffset ||
    ((flags & 0x0008) === 0 &&
      (bytes.readUInt32LE(offset + 14) !== entry.crc32 ||
        bytes.readUInt32LE(offset + 18) !== entry.compressedSize ||
        bytes.readUInt32LE(offset + 22) !== entry.uncompressedSize))
  ) {
    throw new BadRequestException(
      'DOCX local ZIP entry does not match its directory metadata.',
    );
  }
  const compressed = bytes.subarray(
    dataOffset,
    dataOffset + entry.compressedSize,
  );

  let uncompressed: Buffer;
  try {
    if (entry.compressionMethod === 0) {
      uncompressed = Buffer.from(compressed);
    } else if (entry.compressionMethod === 8) {
      uncompressed = inflateRawSync(compressed, {
        maxOutputLength: maxOutputBytes,
      });
    } else {
      throw new Error('Unsupported ZIP compression method');
    }
  } catch {
    throw new BadRequestException(
      'DOCX XML parts are corrupted or unsupported.',
    );
  }

  if (
    uncompressed.length !== entry.uncompressedSize ||
    crc32(uncompressed) !== entry.crc32
  ) {
    throw new BadRequestException('DOCX XML part integrity check failed.');
  }

  return uncompressed;
}

function decodeZipName(bytes: Buffer, utf8: boolean): string {
  try {
    return utf8
      ? new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      : bytes.toString('latin1');
  } catch {
    throw new BadRequestException('DOCX ZIP entry name is not valid text.');
  }
}

function decodeXml(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new BadRequestException('DOCX XML parts must use valid UTF-8.');
  }
}

function ensureRange(bytes: Buffer, offset: number, length: number): void {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset + length > bytes.length
  ) {
    throw new BadRequestException('DOCX ZIP structure is truncated.');
  }
}

const CRC_TABLE = new Uint32Array(256).map((_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
