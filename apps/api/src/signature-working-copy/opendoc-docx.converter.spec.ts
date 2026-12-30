import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { OpenDocDocxToPdfConverter } from './opendoc-docx.converter.js';

const SAMPLE_DOCX_PATH = fileURLToPath(
  new URL('../../../../opendoc/sample.docx', import.meta.url),
);

describe('OpenDocDocxToPdfConverter', () => {
  const converter = new OpenDocDocxToPdfConverter();

  it('converts DOCX bytes to a valid PDF without mutating the source buffer', async () => {
    const docxBytes = await readFile(SAMPLE_DOCX_PATH);
    const originalChecksum = createHash('sha256').update(docxBytes).digest('hex');

    const result = await converter.convert({ docxBytes, timeoutMs: 30_000 });

    expect(result.converterName).toBe('OpenDoc');
    expect(typeof result.converterVersion).toBe('string');
    expect(result.converterVersion.length).toBeGreaterThan(0);
    expect(result.pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(result.pdfBytes.length).toBeGreaterThan(0);
    const parsed = await PDFDocument.load(result.pdfBytes);
    expect(parsed.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(createHash('sha256').update(docxBytes).digest('hex')).toBe(
      originalChecksum,
    );
  });

  it('rejects empty DOCX bytes and invalid timeout before starting a worker', async () => {
    await expect(
      converter.convert({ docxBytes: Buffer.alloc(0), timeoutMs: 1000 }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      converter.convert({
        docxBytes: Buffer.from('PK\x03\x04docx'),
        timeoutMs: 0,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('fails closed when conversion times out', async () => {
    const docxBytes = await readFile(SAMPLE_DOCX_PATH);
    const startedAt = Date.now();

    await expect(
      converter.convert({ docxBytes, timeoutMs: 1 }),
    ).rejects.toThrow(BadGatewayException);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it('fails closed when OpenDoc cannot open the DOCX', async () => {
    await expect(
      converter.convert({
        docxBytes: Buffer.from([0, 1, 2, 3, 4, 5, 255, 254]),
        timeoutMs: 30_000,
      }),
    ).rejects.toThrow(BadGatewayException);
  });
});
