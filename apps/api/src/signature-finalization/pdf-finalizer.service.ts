import { createHash } from 'node:crypto';
import { realpath, readFile, stat } from 'node:fs/promises';
import { isAbsolute, resolve, sep } from 'node:path';
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import QRCode from 'qrcode';
import {
  degrees,
  PDFDocument,
  StandardFonts,
  type PDFImage,
  type PDFPage,
  type PDFFont,
} from 'pdf-lib';

const PDF_MAGIC = Buffer.from('%PDF-');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const A4: [number, number] = [595.28, 841.89];
const DEFAULT_MAX_PDF_BYTES = 100 * 1024 * 1024;
const DEFAULT_MAX_SIGNATURE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_FINAL_BYTES = 200 * 1024 * 1024;
const BOUNDS_TOLERANCE = 0.5;

export interface SignerSnapshotManifestEntry {
  signerId: string;
  status: 'APPROVED';
  displayName: string;
  position?: string | null;
  departmentName?: string | null;
  actedAt: string;
  signatureSnapshotStorageKey: string;
  signatureSnapshotChecksumSha256: string;
}

export interface SignerSnapshotManifest {
  version: 1;
  signers: readonly SignerSnapshotManifestEntry[];
}

export interface SignaturePlacementManifestEntry {
  signerId: string;
  placementMode: 'OVERLAY' | 'APPENDIX';
  visualOrder: number;
  coordinateVersion: number;
  sourceSnapshotChecksumSha256: string;
  pageIndex?: number | null;
  x?: number | null;
  y?: number | null;
  width?: number | null;
  height?: number | null;
  pageWidth?: number | null;
  pageHeight?: number | null;
  pageRotation?: number | null;
  cropBox?: { x: number; y: number; width: number; height: number } | null;
}

export interface SignaturePlacementManifest {
  version: 1;
  placements: readonly SignaturePlacementManifestEntry[];
}

export type QrPlacementMode = 'AUTO' | 'APPENDIX' | 'MANUAL';

export interface QrPlacementConfig {
  mode: QrPlacementMode;
  /** Zero-based page index in the normalized source PDF; required for MANUAL. */
  pageIndex?: number;
  /** Visible-page coordinates in PDF points, origin at bottom-left; required for MANUAL. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** Page geometry captured by the preview; required for MANUAL to reject stale placement. */
  pageWidth?: number;
  pageHeight?: number;
  pageRotation?: number;
  cropBox?: { x: number; y: number; width: number; height: number };
}

export interface FinalizePdfInput {
  normalizedPdfStorageKey: string;
  normalizedPdfChecksumSha256: string;
  sourceChecksumSha256: string;
  signerManifest: SignerSnapshotManifest;
  placementManifest: SignaturePlacementManifest;
  qrPlacement: QrPlacementConfig;
  publicVerificationIdentifier: string;
  finalizerVersion: string;
}

export interface FinalizePdfResult {
  finalPdfBuffer: Buffer;
  finalChecksumSha256: string;
  pageCount: number;
  mimeType: 'application/pdf';
  fileSize: bigint;
  finalizerVersion: string;
}

interface ResolvedSigner extends SignerSnapshotManifestEntry {
  imageBytes: Buffer;
  imageType: 'png' | 'jpeg';
}

interface VisiblePage {
  page: PDFPage;
  crop: { x: number; y: number; width: number; height: number };
  rotation: 0 | 90 | 180 | 270;
  width: number;
  height: number;
}

@Injectable()
export class PdfFinalizerService {
  constructor(private readonly config: ConfigService) {}

  async finalize(input: FinalizePdfInput): Promise<FinalizePdfResult> {
    validateInput(input);
    const storageRoot = resolve(
      this.config.get<string>('SIGNATURE_PRIVATE_STORAGE_ROOT') ??
        resolve(process.cwd(), 'storage'),
    );
    const signatureSnapshotRoot = resolve(
      this.config.get<string>('SIGNATURE_SOURCE_STORAGE_ROOT') ??
        resolve(process.cwd(), 'storage'),
    );
    const maxPdfBytes = positiveInteger(
      this.config.get<string>('PDF_FINALIZER_MAX_INPUT_BYTES'),
      DEFAULT_MAX_PDF_BYTES,
    );
    const maxSignatureBytes = positiveInteger(
      this.config.get<string>('PDF_FINALIZER_MAX_SIGNATURE_BYTES'),
      DEFAULT_MAX_SIGNATURE_BYTES,
    );

    const normalizedPdfBytes = await readPrivateFile(
      storageRoot,
      input.normalizedPdfStorageKey,
      maxPdfBytes,
      'Normalized PDF',
    );
    if (sha256(normalizedPdfBytes) !== input.normalizedPdfChecksumSha256) {
      throw new BadRequestException(
        'Normalized PDF checksum does not match its snapshot.',
      );
    }
    if (!normalizedPdfBytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
      throw new BadRequestException('Normalized input is not a PDF file.');
    }

    const signers = await Promise.all(
      input.signerManifest.signers.map(async (signer) => {
        const imageBytes = await readPrivateFile(
          signatureSnapshotRoot,
          signer.signatureSnapshotStorageKey,
          maxSignatureBytes,
          'Signature snapshot',
        );
        if (sha256(imageBytes) !== signer.signatureSnapshotChecksumSha256) {
          throw new BadRequestException(
            `Signature snapshot checksum mismatch for signer ${signer.signerId}.`,
          );
        }
        return {
          ...signer,
          imageBytes,
          imageType: detectImageType(imageBytes),
        };
      }),
    );
    const signersById = new Map(
      signers.map((signer) => [signer.signerId, signer]),
    );

    let pdf: PDFDocument;
    try {
      pdf = await PDFDocument.load(normalizedPdfBytes, {
        updateMetadata: false,
      });
    } catch {
      throw new BadRequestException('Normalized PDF could not be parsed.');
    }
    if (pdf.getPageCount() < 1) {
      throw new BadRequestException('Normalized PDF has no pages.');
    }

    const pages = pdf.getPages().map(readVisiblePage);
    validateQrPlacementAgainstPages(input.qrPlacement, pages);
    validatePlacements(
      input.placementManifest.placements,
      signersById,
      pages,
      input.sourceChecksumSha256,
      input.normalizedPdfChecksumSha256,
    );

    const embeddedSignatures = new Map<string, PDFImage>();
    try {
      for (const signer of signers) {
        embeddedSignatures.set(
          signer.signerId,
          signer.imageType === 'png'
            ? await pdf.embedPng(signer.imageBytes)
            : await pdf.embedJpg(signer.imageBytes),
        );
      }
    } catch {
      throw new BadRequestException(
        'A signature snapshot is not a decodable PNG or JPEG image.',
      );
    }

    for (const placement of [...input.placementManifest.placements]
      .filter((entry) => entry.placementMode === 'OVERLAY')
      .sort((left, right) => left.visualOrder - right.visualOrder)) {
      const image = embeddedSignatures.get(placement.signerId)!;
      drawOverlay(pages[placement.pageIndex!]!, image, placement);
    }

    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
    for (const placement of [...input.placementManifest.placements]
      .filter((entry) => entry.placementMode === 'APPENDIX')
      .sort((left, right) => left.visualOrder - right.visualOrder)) {
      const signer = signersById.get(placement.signerId)!;
      const page = pdf.addPage(A4);
      const image = embeddedSignatures.get(placement.signerId)!;
      drawAppendixSigner(
        page,
        image,
        signer,
        placement.visualOrder,
        font,
        boldFont,
      );
    }

    const verificationUrl = this.buildVerificationUrl(
      input.publicVerificationIdentifier,
    );
    let qrImage: PDFImage;
    try {
      const qrBytes = await QRCode.toBuffer(verificationUrl, {
        type: 'png',
        errorCorrectionLevel: 'H',
        margin: 4,
        width: 720,
      });
      qrImage = await pdf.embedPng(qrBytes);
    } catch {
      throw new InternalServerErrorException(
        'Document verification QR could not be generated.',
      );
    }
    const qrPlacement = input.qrPlacement;
    if (qrPlacement.mode === 'APPENDIX') {
      drawVerificationPage(
        pdf.addPage(A4),
        qrImage,
        verificationUrl,
        font,
        boldFont,
      );
    } else if (qrPlacement.mode === 'AUTO') {
      // Fixed, conservative footer placement on the last page of the source PDF.
      // This is deterministic; it does not attempt semantic content/overlap detection.
      const targetPageIndex = pages.length - 1;
      const targetPage = pages[targetPageIndex]!;
      const size = 72;
      const margin = 36;
      const placement = {
        x: targetPage.width - margin - size,
        y: margin,
        width: size,
        height: size,
      };
      if (placement.x < 0 || placement.y < 0) {
        throw new BadRequestException(
          'The last PDF page is too small for automatic QR placement.',
        );
      }
      drawOverlay(targetPage, qrImage, placement);
    } else {
      const placement = qrPlacement as QrPlacementConfig;
      const targetPage = pages[placement.pageIndex!]!;
      drawOverlay(targetPage, qrImage, {
        x: placement.x!,
        y: placement.y!,
        width: placement.width!,
        height: placement.height!,
      });
    }

    const expectedPageCount =
      pages.length +
      appendixCount(input.placementManifest.placements) +
      (qrPlacement.mode === 'APPENDIX' ? 1 : 0);

    let finalPdfBuffer: Buffer;
    try {
      finalPdfBuffer = Buffer.from(await pdf.save({ useObjectStreams: false }));
      if (
        finalPdfBuffer.length >
        positiveInteger(
          this.config.get<string>('PDF_FINALIZER_MAX_OUTPUT_BYTES'),
          DEFAULT_MAX_FINAL_BYTES,
        )
      ) {
        throw new BadRequestException(
          'Final PDF exceeds the configured size limit.',
        );
      }
      if (!finalPdfBuffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
        throw new Error('Invalid PDF header after finalization.');
      }
      const reopened = await PDFDocument.load(finalPdfBuffer, {
        updateMetadata: false,
      });
      if (reopened.getPageCount() !== expectedPageCount) {
        throw new Error(
          'Final PDF page count does not match the finalization plan.',
        );
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new InternalServerErrorException(
        'Final PDF failed post-generation validation.',
      );
    }

    return {
      finalPdfBuffer,
      finalChecksumSha256: sha256(finalPdfBuffer),
      pageCount: expectedPageCount,
      mimeType: 'application/pdf',
      fileSize: BigInt(finalPdfBuffer.length),
      finalizerVersion: input.finalizerVersion,
    };
  }

  private buildVerificationUrl(identifier: string): string {
    const baseUrl = this.config.get<string>(
      'PUBLIC_DOCUMENT_VERIFICATION_BASE_URL',
    );
    const pathTemplate = this.config.get<string>(
      'PUBLIC_DOCUMENT_VERIFICATION_PATH_TEMPLATE',
    );
    if (!baseUrl || !pathTemplate || !pathTemplate.includes('{identifier}')) {
      throw new InternalServerErrorException(
        'Public document verification URL configuration is incomplete.',
      );
    }
    if ((pathTemplate.match(/\{identifier\}/g) ?? []).length !== 1) {
      throw new InternalServerErrorException(
        'Public document verification URL template is invalid.',
      );
    }

    try {
      const base = new URL(baseUrl);
      if (
        (base.protocol !== 'https:' && base.hostname !== 'localhost') ||
        (base.protocol !== 'https:' && base.protocol !== 'http:')
      ) {
        throw new Error('Unsupported protocol.');
      }
      if (base.username || base.password || base.search || base.hash) {
        throw new Error('Verification base URL contains forbidden components.');
      }
      if (pathTemplate.includes('?') || pathTemplate.includes('#')) {
        throw new Error(
          'Verification path template must not contain a query or fragment.',
        );
      }
      const path = pathTemplate.replace(
        '{identifier}',
        encodeURIComponent(identifier),
      );
      const url = new URL(path, base);
      if (url.origin !== base.origin || url.username || url.password) {
        throw new Error('Verification URL must stay on the configured origin.');
      }
      return url.toString();
    } catch {
      throw new InternalServerErrorException(
        'Public document verification URL configuration is invalid.',
      );
    }
  }
}

function validateInput(input: FinalizePdfInput): void {
  if (!input || typeof input !== 'object') {
    throw new BadRequestException('PDF finalization input is required.');
  }
  if (
    !isStorageKey(input.normalizedPdfStorageKey) ||
    !SHA256.test(input.normalizedPdfChecksumSha256) ||
    !SHA256.test(input.sourceChecksumSha256) ||
    !UUID_V4.test(input.publicVerificationIdentifier) ||
    typeof input.finalizerVersion !== 'string' ||
    !input.finalizerVersion.trim() ||
    input.finalizerVersion.length > 80
  ) {
    throw new BadRequestException('PDF finalization metadata is invalid.');
  }
  if (
    input.signerManifest?.version !== 1 ||
    !Array.isArray(input.signerManifest.signers) ||
    !input.signerManifest.signers.length ||
    input.placementManifest?.version !== 1 ||
    !Array.isArray(input.placementManifest.placements) ||
    input.signerManifest.signers.length !==
      input.placementManifest.placements.length
  ) {
    throw new BadRequestException(
      'Signer and placement manifests must contain the same non-empty signer set.',
    );
  }

  validateQrPlacement(input.qrPlacement);

  const signerIds = new Set<string>();
  for (const signer of input.signerManifest.signers) {
    if (
      !signer ||
      !UUID_V4.test(signer.signerId) ||
      signerIds.has(signer.signerId) ||
      signer.status !== 'APPROVED' ||
      typeof signer.displayName !== 'string' ||
      !signer.displayName.trim() ||
      signer.displayName.length > 180 ||
      (signer.position != null &&
        (typeof signer.position !== 'string' ||
          signer.position.length > 180)) ||
      (signer.departmentName != null &&
        (typeof signer.departmentName !== 'string' ||
          signer.departmentName.length > 180)) ||
      typeof signer.actedAt !== 'string' ||
      Number.isNaN(Date.parse(signer.actedAt)) ||
      !isStorageKey(signer.signatureSnapshotStorageKey) ||
      !SHA256.test(signer.signatureSnapshotChecksumSha256)
    ) {
      throw new BadRequestException('Signer snapshot manifest is invalid.');
    }
    signerIds.add(signer.signerId);
  }
}

function validateQrPlacement(config: QrPlacementConfig): void {
  if (!['AUTO', 'APPENDIX', 'MANUAL'].includes(config.mode)) {
    throw new BadRequestException('QR placement mode is invalid.');
  }

  const geometryFields = [
    config.pageIndex,
    config.x,
    config.y,
    config.width,
    config.height,
    config.pageWidth,
    config.pageHeight,
    config.pageRotation,
    config.cropBox,
  ];

  if (config.mode !== 'MANUAL') {
    if (geometryFields.some((value) => value != null)) {
      throw new BadRequestException(
        `${config.mode} QR placement must not contain manual coordinates.`,
      );
    }
    return;
  }

  if (
    !Number.isInteger(config.pageIndex) ||
    config.pageIndex! < 0 ||
    ![
      config.x,
      config.y,
      config.width,
      config.height,
      config.pageWidth,
      config.pageHeight,
      config.pageRotation,
    ].every((value) => typeof value === 'number' && Number.isFinite(value)) ||
    config.width! <= 0 ||
    config.height! <= 0 ||
    config.pageWidth! <= 0 ||
    config.pageHeight! <= 0 ||
    !config.cropBox ||
    ![
      config.cropBox.x,
      config.cropBox.y,
      config.cropBox.width,
      config.cropBox.height,
    ].every((value) => Number.isFinite(value)) ||
    config.cropBox.width <= 0 ||
    config.cropBox.height <= 0
  ) {
    throw new BadRequestException(
      'Manual QR placement coordinates are invalid.',
    );
  }
}

function validateQrPlacementAgainstPages(
  config: QrPlacementConfig,
  pages: VisiblePage[],
): void {
  if (config.mode !== 'MANUAL') return;

  if (config.pageIndex! >= pages.length) {
    throw new BadRequestException(
      'Manual QR placement page index is outside the source PDF.',
    );
  }

  const page = pages[config.pageIndex!]!;
  if (
    !closeEnough(config.pageWidth, page.width) ||
    !closeEnough(config.pageHeight, page.height) ||
    config.pageRotation !== page.rotation ||
    !sameCropBox(config.cropBox!, page.crop)
  ) {
    throw new BadRequestException('QR placement page geometry is stale.');
  }

  if (
    config.x! < 0 ||
    config.y! < 0 ||
    config.x! + config.width! > page.width + BOUNDS_TOLERANCE ||
    config.y! + config.height! > page.height + BOUNDS_TOLERANCE
  ) {
    throw new BadRequestException(
      'Manual QR placement is outside the visible page.',
    );
  }
}

function validatePlacements(
  placements: readonly SignaturePlacementManifestEntry[],
  signers: Map<string, ResolvedSigner>,
  pages: VisiblePage[],
  sourceChecksumSha256: string,
  normalizedPdfChecksumSha256: string,
): void {
  const assigned = new Set<string>();
  const visualOrders = new Set<number>();
  for (const placement of placements) {
    if (
      !placement ||
      !signers.has(placement.signerId) ||
      assigned.has(placement.signerId) ||
      !Number.isInteger(placement.visualOrder) ||
      placement.visualOrder < 1 ||
      visualOrders.has(placement.visualOrder) ||
      placement.coordinateVersion !== 1 ||
      (placement.sourceSnapshotChecksumSha256 !== normalizedPdfChecksumSha256 &&
        !(
          placement.placementMode === 'APPENDIX' &&
          placement.sourceSnapshotChecksumSha256 === sourceChecksumSha256
        )) ||
      !SHA256.test(placement.sourceSnapshotChecksumSha256) ||
      !['OVERLAY', 'APPENDIX'].includes(placement.placementMode)
    ) {
      throw new BadRequestException('Signature placement manifest is invalid.');
    }
    assigned.add(placement.signerId);
    visualOrders.add(placement.visualOrder);

    if (placement.placementMode === 'APPENDIX') {
      if (
        [
          placement.pageIndex,
          placement.x,
          placement.y,
          placement.width,
          placement.height,
          placement.pageWidth,
          placement.pageHeight,
          placement.pageRotation,
          placement.cropBox,
        ].some((value) => value != null)
      ) {
        throw new BadRequestException(
          'APPENDIX placement must not contain page coordinates.',
        );
      }
      continue;
    }

    if (
      !Number.isInteger(placement.pageIndex) ||
      placement.pageIndex! < 0 ||
      placement.pageIndex! >= pages.length ||
      ![placement.x, placement.y, placement.width, placement.height].every(
        (value) => typeof value === 'number' && Number.isFinite(value),
      ) ||
      placement.width! <= 0 ||
      placement.height! <= 0 ||
      !placement.cropBox
    ) {
      throw new BadRequestException(
        'OVERLAY placement coordinates are invalid.',
      );
    }

    const page = pages[placement.pageIndex!]!;
    if (
      !closeEnough(placement.pageWidth, page.width) ||
      !closeEnough(placement.pageHeight, page.height) ||
      placement.pageRotation !== page.rotation ||
      !sameCropBox(placement.cropBox, page.crop)
    ) {
      throw new BadRequestException(
        `Placement page geometry is stale for signer ${placement.signerId}.`,
      );
    }
    if (
      placement.x! < 0 ||
      placement.y! < 0 ||
      placement.x! + placement.width! > page.width + BOUNDS_TOLERANCE ||
      placement.y! + placement.height! > page.height + BOUNDS_TOLERANCE
    ) {
      throw new BadRequestException(
        `Signature placement is outside the visible page for signer ${placement.signerId}.`,
      );
    }
  }
  if (assigned.size !== signers.size) {
    throw new BadRequestException(
      'Every signer snapshot must have exactly one visual placement.',
    );
  }
}

function readVisiblePage(page: PDFPage): VisiblePage {
  const crop = page.getCropBox();
  const rotation = normalizeRotation(page.getRotation().angle);
  const swaps = rotation === 90 || rotation === 270;
  return {
    page,
    crop,
    rotation,
    width: swaps ? crop.height : crop.width,
    height: swaps ? crop.width : crop.height,
  };
}

function normalizeRotation(value: number): 0 | 90 | 180 | 270 {
  const rotation = ((value % 360) + 360) % 360;
  if (
    rotation === 0 ||
    rotation === 90 ||
    rotation === 180 ||
    rotation === 270
  ) {
    return rotation;
  }
  throw new BadRequestException(
    'PDF page rotation must be a multiple of 90 degrees.',
  );
}

function drawOverlay(
  visiblePage: VisiblePage,
  image: PDFImage,
  placement: Pick<
    SignaturePlacementManifestEntry,
    'x' | 'y' | 'width' | 'height'
  >,
): void {
  const box = {
    x: placement.x!,
    y: placement.y!,
    width: placement.width!,
    height: placement.height!,
  };
  const scale = Math.min(box.width / image.width, box.height / image.height);
  const contentWidth = image.width * scale;
  const contentHeight = image.height * scale;
  const x = box.x + (box.width - contentWidth) / 2;
  const y = box.y + (box.height - contentHeight) / 2;
  const { crop, rotation, page } = visiblePage;

  if (rotation === 0) {
    page.drawImage(image, {
      x: crop.x + x,
      y: crop.y + y,
      width: contentWidth,
      height: contentHeight,
    });
  } else if (rotation === 90) {
    const rawX = crop.x + crop.width - (y + contentHeight);
    const rawY = crop.y + x;
    page.drawImage(image, {
      x: rawX + contentHeight,
      y: rawY,
      width: contentWidth,
      height: contentHeight,
      rotate: degrees(90),
    });
  } else if (rotation === 180) {
    const rawX = crop.x + crop.width - (x + contentWidth);
    const rawY = crop.y + crop.height - (y + contentHeight);
    page.drawImage(image, {
      x: rawX + contentWidth,
      y: rawY + contentHeight,
      width: contentWidth,
      height: contentHeight,
      rotate: degrees(180),
    });
  } else {
    const rawX = crop.x + y;
    const rawY = crop.y + crop.height - (x + contentWidth);
    page.drawImage(image, {
      x: rawX,
      y: rawY + contentWidth,
      width: contentWidth,
      height: contentHeight,
      rotate: degrees(270),
    });
  }
}

function drawAppendixSigner(
  page: PDFPage,
  image: PDFImage,
  signer: ResolvedSigner,
  visualOrder: number,
  font: PDFFont,
  boldFont: PDFFont,
): void {
  const margin = 54;
  page.drawText('Signature Appendix', {
    x: margin,
    y: 760,
    size: 22,
    font: boldFont,
  });
  page.drawText(`Signer ${visualOrder}`, {
    x: margin,
    y: 710,
    size: 12,
    font,
  });
  page.drawText(signer.displayName, {
    x: margin,
    y: 680,
    size: 16,
    font: boldFont,
    maxWidth: A4[0] - margin * 2,
  });
  if (signer.position?.trim()) {
    page.drawText(signer.position.trim(), {
      x: margin,
      y: 654,
      size: 11,
      font,
      maxWidth: A4[0] - margin * 2,
    });
  }
  const maxWidth = 220;
  const maxHeight = 80;
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
  page.drawImage(image, {
    x: margin,
    y: 560,
    width: image.width * scale,
    height: image.height * scale,
  });
  page.drawText('Electronic signature image from the signer snapshot.', {
    x: margin,
    y: 535,
    size: 9,
    font,
  });
}

function drawVerificationPage(
  page: PDFPage,
  qr: PDFImage,
  verificationUrl: string,
  font: PDFFont,
  boldFont: PDFFont,
): void {
  const margin = 54;
  page.drawText('Document Verification', {
    x: margin,
    y: 760,
    size: 22,
    font: boldFont,
  });
  page.drawText('Verify this document using the QR code below.', {
    x: margin,
    y: 720,
    size: 12,
    font,
  });
  page.drawImage(qr, {
    x: margin,
    y: 470,
    width: 190,
    height: 190,
  });
  page.drawText(verificationUrl, {
    x: margin,
    y: 440,
    size: 8,
    font,
    maxWidth: A4[0] - margin * 2,
  });
}

async function readPrivateFile(
  root: string,
  storageKey: string,
  maxSize: number,
  label: string,
): Promise<Buffer> {
  if (!isStorageKey(storageKey)) {
    throw new BadRequestException(`${label} storage key is invalid.`);
  }
  const targetPath = resolve(root, ...storageKey.split('/'));
  if (!targetPath.startsWith(`${root}${sep}`)) {
    throw new BadRequestException(`${label} storage key is invalid.`);
  }
  const [realRoot, realTarget] = await Promise.all([
    realpath(root).catch(() => null),
    realpath(targetPath).catch(() => null),
  ]);
  if (!realRoot || !realTarget || !realTarget.startsWith(`${realRoot}${sep}`)) {
    throw new NotFoundException(`${label} snapshot was not found.`);
  }
  const info = await stat(realTarget).catch(() => null);
  if (!info?.isFile() || info.size <= 0 || info.size > maxSize) {
    throw new BadRequestException(`${label} snapshot has an invalid size.`);
  }
  const bytes = await readFile(realTarget);
  if (bytes.length > maxSize) {
    throw new BadRequestException(`${label} snapshot has an invalid size.`);
  }
  return bytes;
}

function isStorageKey(value: string): boolean {
  return Boolean(
    typeof value === 'string' &&
    value &&
    !isAbsolute(value) &&
    !value.includes('\\') &&
    value
      .split('/')
      .every((segment) => segment && segment !== '.' && segment !== '..'),
  );
}

function detectImageType(bytes: Buffer): 'png' | 'jpeg' {
  if (bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return 'png';
  if (bytes.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) return 'jpeg';
  throw new BadRequestException('Signature snapshot must be PNG or JPEG.');
}

function sameCropBox(
  actual: { x: number; y: number; width: number; height: number },
  expected: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    closeEnough(actual.x, expected.x) &&
    closeEnough(actual.y, expected.y) &&
    closeEnough(actual.width, expected.width) &&
    closeEnough(actual.height, expected.height)
  );
}

function closeEnough(left: unknown, right: number): boolean {
  return typeof left === 'number' && Math.abs(left - right) <= BOUNDS_TOLERANCE;
}

function positiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function appendixCount(placements: readonly SignaturePlacementManifestEntry[]) {
  return placements.filter((entry) => entry.placementMode === 'APPENDIX')
    .length;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
