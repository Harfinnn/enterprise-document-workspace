import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  PDFDocument,
  StandardFonts,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';

export interface SignaturePlacement {
  /** Zero-based page index in the source PDF. */
  pageIndex: number;
  /** Position and maximum bounds in PDF points, with origin at bottom-left. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfFinalizerPocOptions {
  sourcePdfPath: string;
  signatureImagePath: string;
  qrCodePngPath: string;
  outputPdfPath: string;
  signaturePlacement: SignaturePlacement;
  verification: {
    documentNumber: string;
    description: string;
    verificationText: string;
  };
}

export interface PdfFinalizerPocResult {
  outputPdfPath: string;
  sha256: string;
  sourcePageCount: number;
  finalPageCount: number;
}

const PDF_MAGIC = Buffer.from('%PDF-');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const A4_PAGE_SIZE: [number, number] = [595.28, 841.89];

/**
 * Isolated POC utility. It only reads its input files and creates a new output
 * file; it is deliberately not wired into any EDW workflow or module.
 */
export async function finalizePdfPoc(
  options: PdfFinalizerPocOptions,
): Promise<PdfFinalizerPocResult> {
  const sourcePath = resolve(options.sourcePdfPath);
  const signaturePath = resolve(options.signatureImagePath);
  const qrPath = resolve(options.qrCodePngPath);
  const outputPath = resolve(options.outputPdfPath);

  if (outputPath === sourcePath) {
    throw new Error('POC output path must differ from the source PDF path.');
  }

  validatePlacement(options.signaturePlacement);

  const [sourceBytes, signatureBytes, qrBytes] = await Promise.all([
    readFile(sourcePath),
    readFile(signaturePath),
    readFile(qrPath),
  ]);

  if (!sourceBytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    throw new Error('Source file does not have a PDF header.');
  }
  if (!qrBytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw new Error('QR code input must be a PNG image.');
  }

  const signatureType = detectSignatureType(signatureBytes);
  const pdf = await PDFDocument.load(sourceBytes);
  const sourcePageCount = pdf.getPageCount();
  const targetPage = pdf.getPage(options.signaturePlacement.pageIndex);
  const targetWidth = targetPage.getWidth();
  const targetHeight = targetPage.getHeight();
  const { x, y, width, height } = options.signaturePlacement;
  if (x < 0 || y < 0 || x + width > targetWidth || y + height > targetHeight) {
    throw new Error('Signature placement must fit entirely within its source page.');
  }
  const signatureImage =
    signatureType === 'png'
      ? await pdf.embedPng(signatureBytes)
      : await pdf.embedJpg(signatureBytes);
  drawContainedImage(targetPage, signatureImage, options.signaturePlacement);

  await appendVerificationPage(pdf, qrBytes, options.verification);
  const finalBytes = Buffer.from(await pdf.save());
  const sha256 = createHash('sha256').update(finalBytes).digest('hex');

  // `wx` prevents overwriting an existing artifact or any accidentally
  // selected source file. The POC never writes to the inputs.
  await writeFile(outputPath, finalBytes, { flag: 'wx' });

  return {
    outputPdfPath: outputPath,
    sha256,
    sourcePageCount,
    finalPageCount: sourcePageCount + 1,
  };
}

function validatePlacement(placement: SignaturePlacement): void {
  const values = [placement.x, placement.y, placement.width, placement.height];
  if (
    !Number.isInteger(placement.pageIndex) ||
    placement.pageIndex < 0 ||
    values.some((value) => !Number.isFinite(value)) ||
    placement.width <= 0 ||
    placement.height <= 0
  ) {
    throw new Error('Signature placement must use a valid page index and bounds.');
  }
}

function detectSignatureType(bytes: Buffer): 'png' | 'jpeg' {
  if (bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) return 'png';
  if (bytes.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) return 'jpeg';
  throw new Error('Signature image must be a PNG or JPEG file.');
}

function drawContainedImage(
  page: PDFPage,
  image: PDFImage,
  bounds: SignaturePlacement,
): void {
  const scale = Math.min(bounds.width / image.width, bounds.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  page.drawImage(image, {
    x: bounds.x + (bounds.width - width) / 2,
    y: bounds.y + (bounds.height - height) / 2,
    width,
    height,
  });
}

async function appendVerificationPage(
  pdf: PDFDocument,
  qrBytes: Buffer,
  verification: PdfFinalizerPocOptions['verification'],
): Promise<void> {
  const page = pdf.addPage(A4_PAGE_SIZE);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const boldFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const qr = await pdf.embedPng(qrBytes);
  const margin = 54;

  page.drawText('Document Verification', {
    x: margin,
    y: 760,
    size: 22,
    font: boldFont,
  });
  page.drawText(`Document number: ${verification.documentNumber}`, {
    x: margin,
    y: 710,
    size: 12,
    font: boldFont,
  });
  page.drawText(`Verification note: ${verification.description}`, {
    x: margin,
    y: 686,
    size: 11,
    font,
    maxWidth: A4_PAGE_SIZE[0] - margin * 2,
  });

  const qrSize = 180;
  page.drawImage(qr, {
    x: margin,
    y: 450,
    width: qrSize,
    height: qrSize,
  });
  page.drawText('Scan the QR code to verify this demo document.', {
    x: margin,
    y: 426,
    size: 10,
    font,
  });
  page.drawText(verification.verificationText, {
    x: margin,
    y: 406,
    size: 9,
    font,
    maxWidth: A4_PAGE_SIZE[0] - margin * 2,
  });
}
