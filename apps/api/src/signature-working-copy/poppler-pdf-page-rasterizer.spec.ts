import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BadGatewayException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';

import {
  PopplerPdfPageRasterizer,
  type RasterizePageRequest,
} from './pdf-watermark-flattener.service.js';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WINDOWS_POPPLER_DEFAULT =
  'C:\\poppler-26.09.0\\Library\\bin\\pdftoppm.exe';

function resolvePopplerBinary(): string {
  return (
    process.env.PDF_RASTERIZER_BINARY ??
    (existsSync(WINDOWS_POPPLER_DEFAULT)
      ? WINDOWS_POPPLER_DEFAULT
      : 'pdftoppm')
  );
}

function makeConfig(binary: string): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) =>
      key === 'PDF_RASTERIZER_BINARY' ? binary : fallback,
    ),
  } as unknown as ConfigService;
}

async function createSamplePdf(): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([200, 200]);
  page.drawText('Poppler raster test', {
    x: 20,
    y: 100,
    size: 12,
    font,
  });
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

describe('PopplerPdfPageRasterizer', () => {
  it('rasterizes a PDF page to a PNG using the configured Poppler executable', async () => {
    const binary = resolvePopplerBinary();
    const workDir = await mkdtemp(join(tmpdir(), 'edw-poppler-test-'));
    try {
      const inputPdfPath = join(workDir, 'source.pdf');
      const pdfBytes = await createSamplePdf();
      await writeFile(inputPdfPath, pdfBytes, { flag: 'wx', mode: 0o600 });

      const rasterizer = new PopplerPdfPageRasterizer(makeConfig(binary));
      const request: RasterizePageRequest = {
        inputPdfPath,
        outputPrefixPath: join(workDir, 'page-1'),
        pageNumber: 1,
        dpi: 300,
        timeoutMs: 30_000,
      };

      const pngBytes = await rasterizer.rasterizePage(request);

      expect(pngBytes.length).toBeGreaterThan(0);
      expect(pngBytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)).toBe(
        true,
      );
      const width = pngBytes.readUInt32BE(16);
      const height = pngBytes.readUInt32BE(20);
      expect(width).toBeGreaterThan(800);
      expect(height).toBeGreaterThan(800);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });

  it('maps a missing Poppler executable to ServiceUnavailableException', async () => {
    const missingBinary = join(tmpdir(), 'edw-missing-pdftoppm-binary');
    const rasterizer = new PopplerPdfPageRasterizer(makeConfig(missingBinary));

    await expect(
      rasterizer.rasterizePage({
        inputPdfPath: join(tmpdir(), 'edw-missing-input.pdf'),
        outputPrefixPath: join(tmpdir(), 'edw-missing-output'),
        pageNumber: 1,
        dpi: 300,
        timeoutMs: 1_000,
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('maps a rasterization timeout to BadGatewayException', async () => {
    const binary = resolvePopplerBinary();
    const workDir = await mkdtemp(join(tmpdir(), 'edw-poppler-timeout-'));
    try {
      const inputPdfPath = join(workDir, 'source.pdf');
      await writeFile(inputPdfPath, await createSamplePdf(), {
        flag: 'wx',
        mode: 0o600,
      });
      const rasterizer = new PopplerPdfPageRasterizer(makeConfig(binary));

      await expect(
        rasterizer.rasterizePage({
          inputPdfPath,
          outputPrefixPath: join(workDir, 'page-1'),
          pageNumber: 1,
          dpi: 300,
          timeoutMs: 1,
        }),
      ).rejects.toThrow(BadGatewayException);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  });
});
