import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtemp,
  readFile,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PDFDocument, PDFName } from 'pdf-lib';

import {
  OPENDOC_DOCX_TO_PDF_CONVERTER,
  type OpenDocDocxConverter,
} from './opendoc-docx.converter.js';

export const PDF_PAGE_RASTERIZER = Symbol('PDF_PAGE_RASTERIZER');

export const DEFAULT_FLATTEN_DPI = 300;
const DEFAULT_TIMEOUT_MS = 120_000;
const PDF_MAGIC = Buffer.from('%PDF-');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface RasterizePageRequest {
  inputPdfPath: string;
  outputPrefixPath: string;
  /** 1-based page number. */
  pageNumber: number;
  dpi: number;
  timeoutMs: number;
}

export interface PdfPageRasterizer {
  rasterizePage(request: RasterizePageRequest): Promise<Buffer>;
}

export interface FlattenPdfOptions {
  dpi?: number;
  timeoutMs?: number;
}

export interface FlattenPdfResult {
  pdfBytes: Buffer;
  checksumSha256: string;
  pageCount: number;
  dpi: number;
  fileSize: string;
  mimeType: 'application/pdf';
}

function positiveInteger(raw: string | number | undefined, fallback: number): number {
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(raw ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function visiblePageSize(page: ReturnType<PDFDocument['getPage']>): {
  width: number;
  height: number;
} {
  const box = page.getCropBox() ?? page.getMediaBox();
  const angle = ((page.getRotation().angle % 360) + 360) % 360;
  if (angle === 90 || angle === 270) {
    return { width: box.height, height: box.width };
  }
  return { width: box.width, height: box.height };
}

/**
 * Poppler `pdftoppm` implementation of {@link PdfPageRasterizer}.
 * Renders a single PDF page to PNG at the requested DPI so peak memory stays
 * bounded to one rasterized page at a time.
 *
 * Compatible with both Linux (`pdftoppm`) and Windows (`pdftoppm.exe` or path
 * configured via `PDF_RASTERIZER_BINARY`).
 */
@Injectable()
export class PopplerPdfPageRasterizer implements PdfPageRasterizer {
  private readonly logger = new Logger(PopplerPdfPageRasterizer.name);

  constructor(private readonly configService: ConfigService) {}

  async rasterizePage(request: RasterizePageRequest): Promise<Buffer> {
    const binary = this.configService.get<string>(
      'PDF_RASTERIZER_BINARY',
      'pdftoppm',
    );
    const pngPath = `${request.outputPrefixPath}.png`;
    const args = [
      '-png',
      '-r',
      String(request.dpi),
      '-f',
      String(request.pageNumber),
      '-l',
      String(request.pageNumber),
      '-singlefile',
      request.inputPdfPath,
      request.outputPrefixPath,
    ];

    await new Promise<void>((resolve, reject) => {
      const child = spawn(binary, args, {
        shell: false,
        stdio: ['ignore', 'ignore', 'pipe'],
      });

      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGKILL');
        reject(
          new BadGatewayException(
            `PDF rasterization timed out on page ${request.pageNumber}.`,
          ),
        );
      }, request.timeoutMs);
      timer.unref();

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 1_000) {
          stderr += chunk.toString('utf8');
        }
      });

      child.once('error', (error: NodeJS.ErrnoException) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error.code === 'ENOENT') {
          this.logger.error(
            `PDF rasterizer executable "${binary}" was not found. Install Poppler (pdftoppm) or set PDF_RASTERIZER_BINARY.`,
          );
          reject(
            new ServiceUnavailableException(
              'PDF flattening engine (pdftoppm) is not available on this server.',
            ),
          );
          return;
        }
        reject(
          new BadGatewayException(
            `Failed to launch PDF rasterizer: ${error.message}`,
          ),
        );
      });

      child.once('close', (exitCode) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (exitCode !== 0) {
          this.logger.error(
            `pdftoppm exited with code ${exitCode} on page ${request.pageNumber}: ${stderr.slice(0, 500)}`,
          );
          reject(
            new BadGatewayException(
              `PDF rasterization failed on page ${request.pageNumber}.`,
            ),
          );
          return;
        }
        resolve();
      });
    });

    const info = await stat(pngPath).catch(() => null);
    if (!info?.isFile() || info.size === 0) {
      throw new BadGatewayException(
        `PDF rasterizer produced no output for page ${request.pageNumber}.`,
      );
    }

    const pngBytes = await readFile(pngPath);
    if (!pngBytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
      throw new BadGatewayException(
        `PDF rasterizer produced an invalid PNG for page ${request.pageNumber}.`,
      );
    }

    return pngBytes;
  }
}

/**
 * Flattens watermarked DOCX/PDF documents into rasterized PDFs so watermarks
 * are fused into each page bitmap and cannot be selected, moved, or deleted
 * as standalone text, shape, or image objects in PDF editors.
 *
 * Fail-closed: if conversion or rasterization fails, an error is thrown and
 * an unflattened PDF is never returned.
 */
@Injectable()
export class PdfWatermarkFlattenerService {
  constructor(
    private readonly configService: ConfigService,
    @Inject(OPENDOC_DOCX_TO_PDF_CONVERTER)
    private readonly docxConverter: OpenDocDocxConverter,
    @Inject(PDF_PAGE_RASTERIZER)
    private readonly rasterizer: PdfPageRasterizer,
  ) {}

  async convertAndFlattenDocx(
    docxBytes: Buffer,
    options: FlattenPdfOptions = {},
  ): Promise<FlattenPdfResult> {
    if (!Buffer.isBuffer(docxBytes) || docxBytes.length === 0) {
      throw new BadRequestException('DOCX input for PDF flattening is empty.');
    }

    const timeoutMs = positiveInteger(
      options.timeoutMs ??
        this.configService.get<string>('PDF_FLATTEN_TIMEOUT_MS'),
      DEFAULT_TIMEOUT_MS,
    );
    const dpi = positiveInteger(
      options.dpi ?? this.configService.get<string>('PDF_FLATTEN_DPI'),
      DEFAULT_FLATTEN_DPI,
    );

    const converted = await this.docxConverter.convert({
      docxBytes,
      timeoutMs,
    });
    const convertedPdf = converted?.pdfBytes;

    if (
      !Buffer.isBuffer(convertedPdf) ||
      convertedPdf.length === 0 ||
      !convertedPdf.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
    ) {
      throw new BadGatewayException('Converted PDF output is invalid.');
    }

    return await this.flattenPdfBytes(convertedPdf, { dpi, timeoutMs });
  }

  async flattenPdfBytes(
    inputPdfBytes: Buffer,
    options: FlattenPdfOptions = {},
  ): Promise<FlattenPdfResult> {
    if (
      !Buffer.isBuffer(inputPdfBytes) ||
      inputPdfBytes.length === 0 ||
      !inputPdfBytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
    ) {
      throw new BadRequestException('Input buffer is not a valid PDF.');
    }

    const dpi = positiveInteger(
      options.dpi ?? this.configService.get<string>('PDF_FLATTEN_DPI'),
      DEFAULT_FLATTEN_DPI,
    );
    const timeoutMs = positiveInteger(
      options.timeoutMs ??
        this.configService.get<string>('PDF_FLATTEN_TIMEOUT_MS'),
      DEFAULT_TIMEOUT_MS,
    );

    const sourcePdf = await PDFDocument.load(inputPdfBytes, {
      ignoreEncryption: true,
    });
    const pageCount = sourcePdf.getPageCount();
    if (pageCount < 1) {
      throw new BadRequestException('Input PDF contains no pages.');
    }

    const tempDir = await mkdtemp(join(tmpdir(), 'edw-pdf-raster-'));
    try {
      const inputPdfPath = join(tempDir, 'source.pdf');
      await writeFile(inputPdfPath, inputPdfBytes, { flag: 'wx', mode: 0o600 });

      const flattenedPdf = await PDFDocument.create();

      // Render and embed one page at a time to keep memory usage bounded.
      for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
        const pageNumber = pageIndex + 1;
        const sourcePage = sourcePdf.getPage(pageIndex);
        const { width, height } = visiblePageSize(sourcePage);
        const outputPrefixPath = join(tempDir, `page-${pageNumber}`);
        const pngPath = `${outputPrefixPath}.png`;

        try {
          const pngBytes = await this.rasterizer.rasterizePage({
            inputPdfPath,
            outputPrefixPath,
            pageNumber,
            dpi,
            timeoutMs,
          });

          const embeddedImage = await flattenedPdf.embedPng(pngBytes);
          const newPage = flattenedPdf.addPage([width, height]);
          newPage.drawImage(embeddedImage, {
            x: 0,
            y: 0,
            width,
            height,
          });
          newPage.node.delete(PDFName.of('Annots'));
        } finally {
          await unlink(pngPath).catch(() => undefined);
        }
      }

      // Ensure no optional content groups (layers) or annotations leak through.
      flattenedPdf.catalog.delete(PDFName.of('OCProperties'));
      flattenedPdf.catalog.delete(PDFName.of('AcroForm'));

      const outBytes = Buffer.from(
        await flattenedPdf.save({ useObjectStreams: false }),
      );
      if (
        outBytes.length === 0 ||
        !outBytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
      ) {
        throw new BadGatewayException('Flattened PDF output is invalid.');
      }

      const verified = await PDFDocument.load(outBytes, {
        ignoreEncryption: true,
      });
      if (verified.getPageCount() !== pageCount) {
        throw new BadGatewayException(
          'Flattened PDF page count does not match source PDF.',
        );
      }

      return {
        pdfBytes: outBytes,
        checksumSha256: sha256Hex(outBytes),
        pageCount,
        dpi,
        fileSize: String(outBytes.length),
        mimeType: 'application/pdf',
      };
    } finally {
      await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
