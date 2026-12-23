import { deflateRawSync, deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import QRCode from 'qrcode';
import { SignatureQrDocxVerifierService } from './signature-qr-docx-verifier.service.js';
import { SignatureQrVerificationError } from './signature-qr-verification.errors.js';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const DRAWING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORIGIN = 'https://edw.example';
const PROFILE_URL = (identifier: string) =>
  `${ORIGIN}/public/signature-verification/${identifier}`;
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const WP =
  'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const ID_NS = 'urn:casualoffice:opendoc:drawing-identity:v1';
const ID_EXT = '{B1A6C9D4-7F32-4E8A-9D61-0C5E2A74F813}';

describe('SignatureQrDocxVerifierService', () => {
  const service = new SignatureQrDocxVerifierService({
    get: () => ORIGIN,
  } as never);

  it('verifies a real DOCX QR drawing against the server signer snapshot', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A), {
      errorCorrectionLevel: 'H',
    });
    const result = await service.verifyDocx(
      verifyInput(await makeDocx({ image: png })),
    );

    expect(result.documentChecksumSha256).toBe(sha256(await makeDocx({ image: png })));
    expect(result.placements).toEqual([
      expect.objectContaining({
        signerId: 'signer-a',
        persistentDrawingId: DRAWING_ID,
        mediaChecksumSha256: sha256(png),
        verifiedIdentifierMatchesSnapshot: true,
        geometry: expect.objectContaining({
          widthEmu: 914400,
          heightEmu: 914400,
        }),
      }),
    ]);
  });

  it('accepts a QR for the configured local HTTPS verification origin', async () => {
    const localOrigin = 'https://localhost:5173';
    const localVerifier = new SignatureQrDocxVerifierService({
      get: () => localOrigin,
    } as never);
    const localProfileUrl = (identifier: string) =>
      `${localOrigin}/public/signature-verification/${identifier}`;
    const png = await QRCode.toBuffer(localProfileUrl(ID_A), {
      errorCorrectionLevel: 'H',
    });

    const result = await localVerifier.verifyDocx(
      verifyInput(await makeDocx({ image: png })),
    );

    expect(result.placements[0]).toEqual(
      expect.objectContaining({
        signerId: 'signer-a',
        verifiedIdentifierMatchesSnapshot: true,
      }),
    );
  });

  it('does not allow an HTTP localhost verification origin', async () => {
    const httpVerifier = new SignatureQrDocxVerifierService({
      get: () => 'http://localhost:5173',
    } as never);
    const png = await QRCode.toBuffer(
      `http://localhost:5173/public/signature-verification/${ID_A}`,
    );

    await expectCode(
      httpVerifier.verifyDocx(verifyInput(await makeDocx({ image: png }))),
      'UNSUPPORTED_VERIFICATION_ORIGIN',
    );
  });

  it('rejects a QR belonging to another signer', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_B));
    await expectCode(
      service.verifyDocx(verifyInput(await makeDocx({ image: png }))),
      'QR_PAYLOAD_MISMATCH',
    );
  });

  it('rejects a final document verification QR as a signer profile QR', async () => {
    const png = await QRCode.toBuffer(`${ORIGIN}/public/document-verification/${ID_A}`);
    await expectCode(
      service.verifyDocx(verifyInput(await makeDocx({ image: png }))),
      'QR_PAYLOAD_MISMATCH',
    );
  });

  it('reports QR_NOT_FOUND when a valid image has no QR', async () => {
    const png = await QRCode.toBuffer('ordinary text');
    const noQr = await makeDocx({ image: png, noQrText: true });
    await expectCode(service.verifyDocx(verifyInput(noQr)), 'QR_NOT_FOUND');
  });

  it('rejects a corrupt image payload', async () => {
    await expectCode(
      service.verifyDocx(
        verifyInput(
          await makeDocx({ image: Buffer.from('not an image') }),
        ),
      ),
      'INVALID_IMAGE',
    );
  });

  it('rejects an unreadable QR image', async () => {
    const blankPng = pngFromRaster(120, 120, new Uint8Array(120 * 120).fill(255));
    await expectCode(
      service.verifyDocx(verifyInput(await makeDocx({ image: blankPng }))),
      'QR_NOT_FOUND',
    );
  });

  it('rejects more than one QR in a drawing image', async () => {
    const twoCodes = await pngWithTwoQrCodes(PROFILE_URL(ID_A), PROFILE_URL(ID_B));
    await expectCode(
      service.verifyDocx(verifyInput(await makeDocx({ image: twoCodes }))),
      'QR_AMBIGUOUS',
    );
  });

  it('rejects a signer QR without persistent UUID metadata', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, identity: 'missing' })),
      ),
      'INVALID_DRAWING_ID',
    );
  });

  it('rejects malformed persistent UUID metadata', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, drawingId: 'not-a-uuid' })),
      ),
      'INVALID_DRAWING_ID',
    );
  });

  it('rejects duplicate drawing UUIDs document-wide', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, duplicateDrawing: true })),
      ),
      'DUPLICATE_DRAWING_ID',
    );
  });

  it('resolves OpenDoc identity by namespace URI with arbitrary XML prefixes', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    const result = await service.verifyDocx(
      verifyInput(await makeDocx({ image: png, prefixes: true })),
    );
    expect(result.placements[0]?.persistentDrawingId).toBe(DRAWING_ID);
  });

  it.each([
    ['header', 'word/header1.xml'],
    ['footer', 'word/footer1.xml'],
    ['footnotes', 'word/footnotes.xml'],
    ['endnotes', 'word/endnotes.xml'],
    ['comments', 'word/comments.xml'],
  ])('finds an anchored QR in the %s story part', async (_label, storyPart) => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    const result = await service.verifyDocx(
      verifyInput(
        await makeDocx({ image: png, sourcePart: storyPart as string }),
      ),
    );
    expect(result.placements[0]?.persistentDrawingId).toBe(DRAWING_ID);
  });

  it('rejects a missing image relationship', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, missingRelationship: true })),
      ),
      'MISSING_RELATIONSHIP',
    );
  });

  it('rejects external image relationships', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, externalRelationship: true })),
      ),
      'EXTERNAL_RELATIONSHIP',
    );
  });

  it('rejects OPC relationship path traversal', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, traversalTarget: true })),
      ),
      'INVALID_RELATIONSHIP',
    );
  });

  it('rejects malformed story XML', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, malformedXml: true })),
      ),
      'INVALID_XML',
    );
  });

  it('rejects DOCTYPE declarations before parsing entities', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, doctype: true })),
      ),
      'INVALID_XML',
    );
  });

  it('rejects duplicate ZIP entry names', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, duplicateZipEntry: true })),
      ),
      'INVALID_DOCX',
    );
  });

  it('rejects a corrupt media CRC', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(await makeDocx({ image: png, badImageCrc: true })),
      ),
      'INVALID_IMAGE',
    );
  });

  it('enforces the XML entry expansion limit against actual decompressed bytes', async () => {
    const png = await QRCode.toBuffer(PROFILE_URL(ID_A));
    await expectCode(
      service.verifyDocx(
        verifyInput(
          await makeDocx({ image: png, oversizedStoryXml: true }),
        ),
      ),
      'RESOURCE_LIMIT_EXCEEDED',
    );
  });

  it('enforces the per-image byte limit', async () => {
    const png = pngWithDimensions(1, 1, 5 * 1024 * 1024 + 1);
    await expectCode(
      service.verifyDocx(verifyInput(await makeDocx({ image: png }))),
      'RESOURCE_LIMIT_EXCEEDED',
    );
  });

  it('enforces image dimension limits before QR decode', async () => {
    const png = pngWithDimensions(4097, 32, 0);
    await expectCode(
      service.verifyDocx(verifyInput(await makeDocx({ image: png }))),
      'RESOURCE_LIMIT_EXCEEDED',
    );
  });

  it('rejects a changed QR payload even when its persistent UUID is unchanged', async () => {
    const changedImage = await QRCode.toBuffer(PROFILE_URL(ID_B));
    await expectCode(
      service.verifyDocx(
        verifyInput(
          await makeDocx({ image: changedImage, drawingId: DRAWING_ID }),
        ),
      ),
      'QR_PAYLOAD_MISMATCH',
    );
  });

  it('rejects a profile QR created for an unapproved origin', async () => {
    const png = await QRCode.toBuffer(
      `https://attacker.example/public/signature-verification/${ID_A}`,
    );
    await expectCode(
      service.verifyDocx(verifyInput(await makeDocx({ image: png }))),
      'UNSUPPORTED_VERIFICATION_ORIGIN',
    );
  });
});

interface MakeDocxOptions {
  image: Buffer;
  sourcePart?: string;
  identity?: 'valid' | 'missing';
  drawingId?: string;
  prefixes?: boolean;
  noQrText?: boolean;
  missingRelationship?: boolean;
  externalRelationship?: boolean;
  traversalTarget?: boolean;
  malformedXml?: boolean;
  doctype?: boolean;
  duplicateDrawing?: boolean;
  duplicateZipEntry?: boolean;
  badImageCrc?: boolean;
  oversizedStoryXml?: boolean;
}

function verifyInput(docxBytes: Buffer) {
  return {
    docxBytes,
    requiredSignerId: 'signer-a',
    signerSnapshots: [
      { signerId: 'signer-a', publicVerificationIdentifier: ID_A },
      { signerId: 'signer-b', publicVerificationIdentifier: ID_B },
    ],
  };
}

async function makeDocx(options: MakeDocxOptions): Promise<Buffer> {
  const sourcePart = options.sourcePart ?? 'word/document.xml';
  const imagePath = 'word/media/qr.png';
  const relationshipPart = relsPartFor(sourcePart);
  const xml = options.malformedXml
    ? '<w:document><w:body><w:p></w:body></w:document>'
    : `${options.doctype ? '<!DOCTYPE w:document [<!ENTITY x "x">]>' : ''}${storyXml(options)}`;
  const target = options.externalRelationship
    ? 'https://edw.example/qr.png'
    : options.traversalTarget
      ? '../../outside.png'
      : 'media/qr.png';
  const relationship = options.missingRelationship
    ? ''
    : `<Relationship Id="rIdImage" Type="${REL.replace('package/2006/relationships', 'officeDocument/2006/relationships')}/image" Target="${target}"${options.externalRelationship ? ' TargetMode="External"' : ''}/>`;

  const documentXml = sourcePart === 'word/document.xml'
    ? xml
    : '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>';
  let files: ZipFixtureEntry[] = [
    { name: '[Content_Types].xml', data: Buffer.from(contentTypesXml(sourcePart)) },
    { name: '_rels/.rels', data: Buffer.from(rootRelationshipsXml()) },
    { name: 'word/document.xml', data: Buffer.from(documentXml) },
    ...(sourcePart === 'word/document.xml' ? [] : [{ name: sourcePart, data: Buffer.from(xml) }]),
    {
      name: relationshipPart,
      data: Buffer.from(`<Relationships xmlns="${REL}">${relationship}</Relationships>`),
    },
    { name: imagePath, data: options.noQrText ? pngFromRaster(100, 100, new Uint8Array(10000).fill(255)) : options.image, badCrc: options.badImageCrc },
  ];

  if (options.oversizedStoryXml) {
    files.push({
      name: 'word/headerOversized.xml',
      data: Buffer.from(`<w:hdr xmlns:w="${W}">${' '.repeat(32 * 1024 * 1024 + 1)}</w:hdr>`),
    });
  }
  if (options.duplicateZipEntry) {
    files.push({ name: '[Content_Types].xml', data: files[0]!.data });
  }
  return makeZip(files);
}

function storyXml(options: MakeDocxOptions): string {
  const prefix = options.prefixes
    ? { w: 'word', wp: 'floating', a: 'drawing', r: 'relationships', id: 'opendoc' }
    : { w: 'w', wp: 'wp', a: 'a', r: 'r', id: 'opendoc' };
  const namespace = options.prefixes
    ? `xmlns:${prefix.w}="${W}" xmlns:${prefix.wp}="${WP}" xmlns:${prefix.a}="${A}" xmlns:${prefix.r}="${R}" xmlns:${prefix.id}="${ID_NS}"`
    : `xmlns:w="${W}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:r="${R}" xmlns:opendoc="${ID_NS}"`;
  const drawing = drawingXml(options, 'rIdImage', prefix);
  const main = options.sourcePart === undefined || options.sourcePart === 'word/document.xml';
  const root = main ? `${prefix.w}:document` : `${prefix.w}:hdr`;
  const body = main ? `<${prefix.w}:body>` : '';
  const closeBody = main ? `</${prefix.w}:body>` : '';
  const wrappedDrawing = `<${prefix.w}:p><${prefix.w}:r><${prefix.w}:drawing>${drawing}</${prefix.w}:drawing></${prefix.w}:r></${prefix.w}:p>`;
  const duplicate = options.duplicateDrawing
    ? `<${prefix.w}:p><${prefix.w}:r><${prefix.w}:drawing>${drawing}</${prefix.w}:drawing></${prefix.w}:r></${prefix.w}:p>`
    : '';
  return `<${root} ${namespace}>${body}${wrappedDrawing}${duplicate}${closeBody}</${root}>`;
}

function drawingXml(
  options: MakeDocxOptions,
  relationshipId: string,
  prefix = { w: 'w', wp: 'wp', a: 'a', r: 'r', id: 'opendoc' },
): string {
  const identity = options.identity === 'missing'
    ? ''
    : `<${prefix.a}:extLst><${prefix.a}:ext uri="${ID_EXT}"><${prefix.id}:persistentId value="${options.drawingId ?? DRAWING_ID}"/></${prefix.a}:ext></${prefix.a}:extLst>`;
  return `<${prefix.wp}:anchor><${prefix.wp}:simplePos x="0" y="0"/><${prefix.wp}:positionH relativeFrom="page"><${prefix.wp}:posOffset>0</${prefix.wp}:posOffset></${prefix.wp}:positionH><${prefix.wp}:positionV relativeFrom="page"><${prefix.wp}:posOffset>0</${prefix.wp}:posOffset></${prefix.wp}:positionV><${prefix.wp}:extent cx="914400" cy="914400"/><${prefix.wp}:docPr id="1" name="QR">${identity}</${prefix.wp}:docPr><${prefix.a}:graphic><${prefix.a}:graphicData><${prefix.a}:blip ${prefix.r}:embed="${relationshipId}"/></${prefix.a}:graphicData></${prefix.a}:graphic></${prefix.wp}:anchor>`;
}

function contentTypesXml(sourcePart: string): string {
  const storyContentType = sourcePart.endsWith('document.xml')
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
    : 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml';
  const mainOverride = sourcePart === 'word/document.xml'
    ? ''
    : '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>';
  return `<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${mainOverride}<Override PartName="/${sourcePart}" ContentType="${storyContentType}"/></Types>`;
}

function rootRelationshipsXml(): string {
  return `<Relationships xmlns="${REL}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
}

function relsPartFor(sourcePart: string): string {
  const slash = sourcePart.lastIndexOf('/');
  return `${sourcePart.slice(0, slash + 1)}_rels/${sourcePart.slice(slash + 1)}.rels`;
}

async function expectCode(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SignatureQrVerificationError);
    expect((error as SignatureQrVerificationError).code).toBe(code);
    return;
  }
  throw new Error(`Expected verification failure ${code}.`);
}

interface ZipFixtureEntry {
  name: string;
  data: Buffer;
  badCrc?: boolean;
}

function makeZip(entries: ZipFixtureEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const compressed = deflateRawSync(entry.data);
    const crc = (crc32(entry.data) ^ (entry.badCrc ? 1 : 0)) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    localParts.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);
    offset += local.length + name.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngFromRaster(width: number, height: number, pixels: Uint8Array): Buffer {
  const scanlines = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    scanlines[y * (width + 1)] = 0;
    Buffer.from(pixels.subarray(y * width, (y + 1) * width)).copy(
      scanlines,
      y * (width + 1) + 1,
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngWithDimensions(width: number, height: number, trailingBytes: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const idat = deflateSync(Buffer.alloc(Math.min(trailingBytes, 1024), 0));
  const chunks = [pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))];
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks]);
  if (trailingBytes > 0) return Buffer.concat([png, Buffer.alloc(trailingBytes)]);
  return png;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksumData = Buffer.concat([typeBuffer, data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(checksumData));
  return Buffer.concat([length, checksumData, checksum]);
}

async function pngWithTwoQrCodes(firstText: string, secondText: string): Promise<Buffer> {
  const first = QRCode.create(firstText, { errorCorrectionLevel: 'H' }).modules;
  const second = QRCode.create(secondText, { errorCorrectionLevel: 'H' }).modules;
  const scale = 5;
  const quiet = 4;
  const side = Math.max(first.size, second.size);
  const moduleWidth = side * 2 + quiet * 3;
  const width = moduleWidth * scale;
  const height = (side + quiet * 2) * scale;
  const pixels = new Uint8Array(width * height).fill(255);
  const writeCode = (matrix: typeof first, xModule: number) => {
    for (let y = 0; y < matrix.size; y += 1) {
      for (let x = 0; x < matrix.size; x += 1) {
        if (matrix.get(y, x) === 0) continue;
        for (let py = 0; py < scale; py += 1) {
          for (let px = 0; px < scale; px += 1) {
            const targetX = (xModule + quiet + x) * scale + px;
            const targetY = (quiet + y) * scale + py;
            pixels[targetY * width + targetX] = 0;
          }
        }
      }
    }
  };
  writeCode(first, 0);
  writeCode(second, side + quiet);
  return pngFromRaster(width, height, pixels);
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
