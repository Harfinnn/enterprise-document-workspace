
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { DocxCompletionWatermarkService } from './docx-completion-watermark.service.js';

describe('DocxCompletionWatermarkService', () => {
  async function createDocxFixture() {
    const zip = new JSZip();

    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p>
      <w:r><w:t>Dokumen pengujian</w:t></w:r>
    </w:p>
    <w:sectPr/>
  </w:body>
</w:document>`,
    );

    return zip.generateAsync({ type: 'nodebuffer' });
  }

  it('inserts completion timestamp into the final DOCX', async () => {
    const service = new DocxCompletionWatermarkService();
    const original = await createDocxFixture();

    const result = await service.addCompletionTimestamp(
      original,
      new Date('2026-12-22T07:45:00.000Z'),
    );

    const zip = await JSZip.loadAsync(result);
    const document = await zip.file('word/document.xml')!.async('string');

    expect(document).toContain('22-12-2026 14:45 WIB');
    expect(document).toContain('Completion Timestamp');
    expect(document).toContain('<wp:align>right</wp:align>');
    expect(document).toContain('<wp:align>bottom</wp:align>');
  });

  it('preserves the original DOCX buffer', async () => {
    const service = new DocxCompletionWatermarkService();
    const original = await createDocxFixture();
    const originalCopy = Buffer.from(original);

    await service.addCompletionTimestamp(
      original,
      new Date('2026-12-22T07:45:00.000Z'),
    );

    expect(original.equals(originalCopy)).toBe(true);
  });

  it('rejects an invalid completion timestamp', async () => {
    const service = new DocxCompletionWatermarkService();
    const original = await createDocxFixture();

    await expect(
      service.addCompletionTimestamp(original, new Date('invalid')),
    ).rejects.toThrow('Completion timestamp tidak valid.');
  });

  it('rejects an invalid DOCX buffer', async () => {
    const service = new DocxCompletionWatermarkService();

    await expect(
      service.addCompletionTimestamp(Buffer.alloc(0), new Date()),
    ).rejects.toThrow('DOCX tidak valid atau kosong.');
  });
});
