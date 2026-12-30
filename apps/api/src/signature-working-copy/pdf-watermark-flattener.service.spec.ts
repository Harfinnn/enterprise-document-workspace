import { createHash } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  BadGatewayException,
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { degrees, PDFDocument, PDFName, StandardFonts, rgb } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';

import type {
  OpenDocDocxConversionResult,
  OpenDocDocxConverter,
} from './opendoc-docx.converter.js';
import {
  DEFAULT_FLATTEN_DPI,
  PdfWatermarkFlattenerService,
  type PdfPageRasterizer,
  type RasterizePageRequest,
} from './pdf-watermark-flattener.service.js';

// Valid 1x1 white PNG for deterministic unit tests without requiring Poppler.
const MINIMAL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function createSamplePdf(
  pages: Array<{
    width: number;
    height: number;
    rotate?: number;
    watermarkText?: string;
    bodyText?: string;
  }>,
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);

  for (const spec of pages) {
    const page = doc.addPage([spec.width, spec.height]);
    if (spec.rotate) {
      page.setRotation(degrees(spec.rotate));
    }
    if (spec.bodyText) {
      page.drawText(spec.bodyText, {
        x: 50,
        y: spec.height - 80,
        size: 14,
        font,
        color: rgb(0, 0, 0),
      });
    }
    if (spec.watermarkText) {
      page.drawText(spec.watermarkText, {
        x: 120,
        y: spec.height / 2,
        size: 48,
        font,
        color: rgb(0.4, 0.25, 1),
        opacity: 0.3,
        rotate: degrees(45),
      });
    }
  }

  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

function makeConfig(overrides: Record<string, string> = {}): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) => overrides[key] ?? fallback),
  } as unknown as ConfigService;
}

function makeMockConverter(pdfBytes: Buffer, converterVersion = 'test') {
  return {
    convert: vi.fn(
      async (): Promise<OpenDocDocxConversionResult> => ({
        pdfBytes,
        converterName: 'OpenDoc',
        converterVersion,
      }),
    ),
  } satisfies OpenDocDocxConverter;
}

function makeMockRasterizer(
  onPage?: (request: RasterizePageRequest) => Promise<Buffer>,
): PdfPageRasterizer & { calls: RasterizePageRequest[] } {
  const calls: RasterizePageRequest[] = [];
  return {
    calls,
    rasterizePage: vi.fn(async (request: RasterizePageRequest) => {
      calls.push(request);
      if (onPage) return onPage(request);
      return MINIMAL_PNG;
    }),
  };
}

describe('PdfWatermarkFlattenerService', () => {
  it('flattens a single-page PDF at 300 DPI and removes standalone watermark text objects', async () => {
    const sourcePdf = await createSamplePdf([
      {
        width: 595.28,
        height: 841.89,
        bodyText: 'Isi dokumen rahasia EDW',
        watermarkText: 'EDW_COMPLETION_WATERMARK',
      },
    ]);
    const rasterizer = makeMockRasterizer();
    const service = new PdfWatermarkFlattenerService(
      makeConfig(),
      makeMockConverter(sourcePdf),
      rasterizer,
    );

    const result = await service.flattenPdfBytes(sourcePdf);

    expect(result.dpi).toBe(DEFAULT_FLATTEN_DPI);
    expect(result.dpi).toBe(300);
    expect(result.pageCount).toBe(1);
    expect(result.mimeType).toBe('application/pdf');
    expect(result.checksumSha256).toBe(
      createHash('sha256').update(result.pdfBytes).digest('hex'),
    );
    expect(rasterizer.calls).toHaveLength(1);
    expect(rasterizer.calls[0].dpi).toBe(300);
    expect(rasterizer.calls[0].pageNumber).toBe(1);

    // Output PDF must NOT contain the standalone watermark or body text strings
    const rawText = result.pdfBytes.toString('latin1');
    expect(rawText).not.toContain('EDW_COMPLETION_WATERMARK');
    expect(rawText).not.toContain('Isi dokumen rahasia EDW');

    // Verify no OCG layers, AcroForm, or annotations exist
    const outPdf = await PDFDocument.load(result.pdfBytes);
    expect(outPdf.getPageCount()).toBe(1);
    expect(outPdf.catalog.has(PDFName.of('OCProperties'))).toBe(false);
    expect(outPdf.catalog.has(PDFName.of('AcroForm'))).toBe(false);
    const outPage = outPdf.getPage(0);
    expect(outPage.getWidth()).toBeCloseTo(595.28, 2);
    expect(outPage.getHeight()).toBeCloseTo(841.89, 2);
    expect(outPage.node.has(PDFName.of('Annots'))).toBe(false);

    // Exactly one XObject (the single full-page raster image)
    const resources = outPage.node.Resources();
    const xObjects = resources?.lookup(PDFName.of('XObject')) as
      | { entries(): Array<[unknown, unknown]> }
      | undefined;
    expect(xObjects?.entries().length).toBe(1);
  });

  it('preserves page count, portrait/landscape orientation, rotation, and mixed sizes', async () => {
    const sourcePdf = await createSamplePdf([
      { width: 595.28, height: 841.89, bodyText: 'A4 Portrait' },
      { width: 841.89, height: 595.28, bodyText: 'A4 Landscape' },
      {
        width: 595.28,
        height: 841.89,
        rotate: 90,
        bodyText: 'Rotated 90 -> Landscape',
      },
      { width: 612, height: 792, bodyText: 'US Letter Portrait' },
    ]);
    const rasterizer = makeMockRasterizer();
    const service = new PdfWatermarkFlattenerService(
      makeConfig(),
      makeMockConverter(sourcePdf),
      rasterizer,
    );

    const result = await service.flattenPdfBytes(sourcePdf);

    expect(result.pageCount).toBe(4);
    expect(rasterizer.calls.map((c) => c.pageNumber)).toEqual([1, 2, 3, 4]);

    const outPdf = await PDFDocument.load(result.pdfBytes);
    expect(outPdf.getPageCount()).toBe(4);

    // Page 1: A4 Portrait
    expect(outPdf.getPage(0).getWidth()).toBeCloseTo(595.28, 2);
    expect(outPdf.getPage(0).getHeight()).toBeCloseTo(841.89, 2);
    // Page 2: A4 Landscape
    expect(outPdf.getPage(1).getWidth()).toBeCloseTo(841.89, 2);
    expect(outPdf.getPage(1).getHeight()).toBeCloseTo(595.28, 2);
    // Page 3: Rotated 90° A4 -> visible landscape dimensions
    expect(outPdf.getPage(2).getWidth()).toBeCloseTo(841.89, 2);
    expect(outPdf.getPage(2).getHeight()).toBeCloseTo(595.28, 2);
    // Page 4: US Letter Portrait
    expect(outPdf.getPage(3).getWidth()).toBeCloseTo(612, 2);
    expect(outPdf.getPage(3).getHeight()).toBeCloseTo(792, 2);
  });

  it('converts DOCX via OpenDoc converter and leaves source DOCX bytes untouched', async () => {
    const sourcePdf = await createSamplePdf([
      {
        width: 595.28,
        height: 841.89,
        watermarkText: 'DOKUMEN RAHASIA',
      },
    ]);
    const sourceDocx = Buffer.from('PK\x03\x04mock-docx-content');
    const originalChecksum = createHash('sha256')
      .update(sourceDocx)
      .digest('hex');

    const converter = makeMockConverter(sourcePdf);
    const rasterizer = makeMockRasterizer();
    const service = new PdfWatermarkFlattenerService(
      makeConfig(),
      converter,
      rasterizer,
    );

    const result = await service.convertAndFlattenDocx(sourceDocx, {
      timeoutMs: 5000,
    });

    expect(converter.convert).toHaveBeenCalledTimes(1);
    expect(converter.convert).toHaveBeenCalledWith({
      docxBytes: sourceDocx,
      timeoutMs: 5000,
    });
    expect(result.pageCount).toBe(1);
    expect(result.pdfBytes.toString('latin1')).not.toContain('DOKUMEN RAHASIA');
    // Source DOCX buffer must remain completely unchanged
    expect(createHash('sha256').update(sourceDocx).digest('hex')).toBe(
      originalChecksum,
    );
  });

  it('rejects empty DOCX input before invoking the converter', async () => {
    const converter = makeMockConverter(Buffer.from('%PDF-'));
    const service = new PdfWatermarkFlattenerService(
      makeConfig(),
      converter,
      makeMockRasterizer(),
    );

    await expect(
      service.convertAndFlattenDocx(Buffer.alloc(0)),
    ).rejects.toThrow(BadRequestException);
    expect(converter.convert).not.toHaveBeenCalled();
  });

  it('fails closed when the OpenDoc converter returns empty or invalid PDF output', async () => {
    for (const invalidPdf of [Buffer.alloc(0), Buffer.from('not a pdf')]) {
      const service = new PdfWatermarkFlattenerService(
        makeConfig(),
        makeMockConverter(invalidPdf),
        makeMockRasterizer(),
      );

      await expect(
        service.convertAndFlattenDocx(Buffer.from('PK\x03\x04docx')),
      ).rejects.toThrow(BadGatewayException);
    }
  });

  it('fails closed when the OpenDoc converter times out or fails', async () => {
    const failingConverter: OpenDocDocxConverter = {
      convert: vi.fn(async () => {
        throw new BadGatewayException('OpenDoc DOCX to PDF conversion timed out.');
      }),
    };
    const service = new PdfWatermarkFlattenerService(
      makeConfig(),
      failingConverter,
      makeMockRasterizer(),
    );

    await expect(
      service.convertAndFlattenDocx(Buffer.from('PK\x03\x04docx')),
    ).rejects.toThrow(BadGatewayException);
  });

  it('rejects empty or invalid PDF buffers', async () => {
    const service = new PdfWatermarkFlattenerService(
      makeConfig(),
      makeMockConverter(Buffer.alloc(0)),
      makeMockRasterizer(),
    );

    await expect(service.flattenPdfBytes(Buffer.alloc(0))).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.flattenPdfBytes(Buffer.from('not a pdf')),
    ).rejects.toThrow(BadRequestException);
  });

  it('cleans up temporary raster directories on success and failure', async () => {
    const sourcePdf = await createSamplePdf([
      { width: 595.28, height: 841.89, watermarkText: 'CLEANUP' },
    ]);
    const snapshot = () =>
      readdirSync(tmpdir()).filter((entry) => entry.startsWith('edw-pdf-'));
    const before = new Set(snapshot());

    const successService = new PdfWatermarkFlattenerService(
      makeConfig(),
      makeMockConverter(sourcePdf),
      makeMockRasterizer(),
    );
    await successService.flattenPdfBytes(sourcePdf);

    const failingRasterizer = makeMockRasterizer(async () => {
      throw new ServiceUnavailableException('pdftoppm not available');
    });
    const failureService = new PdfWatermarkFlattenerService(
      makeConfig(),
      makeMockConverter(sourcePdf),
      failingRasterizer,
    );
    await expect(failureService.flattenPdfBytes(sourcePdf)).rejects.toThrow(
      ServiceUnavailableException,
    );

    const after = snapshot().filter((entry) => !before.has(entry));
    expect(after).toEqual([]);
  });
});
