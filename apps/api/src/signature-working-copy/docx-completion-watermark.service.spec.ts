import JSZip from 'jszip';
import { SaxesParser } from 'saxes';
import { describe, expect, it } from 'vitest';

import { DocxCompletionWatermarkService } from './docx-completion-watermark.service.js';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const R_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const config = {
  content: {
    text: 'DOKUMEN RAHASIA',
  },
  position: {
    horizontal: 'center' as const,
    vertical: 'middle' as const,
    offsetX: 0,
    offsetY: 0,
  },
  style: {
    fontFamily: 'Arial',
    fontSize: 48,
    color: '#6040FF',
    opacity: 0.3,
    rotation: 45,
  },
  pages: {
    mode: 'last' as const,
  },
  locked: false,
};

async function createFixtureDocx(): Promise<Buffer> {
  const zip = new JSZip();

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <w:document
      xmlns:w="${W_NS}"
      xmlns:r="${R_NS}">
      <w:body>
        <w:p>
          <w:r><w:t>Dokumen pengujian EDW</w:t></w:r>
        </w:p>
        <w:sectPr>
          <w:pgSz w:w="11906" w:h="16838"/>
          <w:pgMar w:top="1440" w:right="1440"
            w:bottom="1440" w:left="1440"/>
        </w:sectPr>
      </w:body>
    </w:document>`,
  );

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8"?>
  <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  </Relationships>`,
  );

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels"
        ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml"
        ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`,
  );

  return zip.generateAsync({ type: 'nodebuffer' });
}

function validateXml(xml: string): void {
  const parser = new SaxesParser({ xmlns: true });

  try {
    parser.write(xml).close();
  } catch (error) {
    console.error('\n===== XML YANG GAGAL DIPARSE =====');
    console.error(xml);
    console.error('===== AKHIR XML =====');

    console.error('\n===== 500 KARAKTER PERTAMA =====');
    console.error(JSON.stringify(xml.slice(0, 500)));

    throw error;
  }
}

describe('DocxCompletionWatermarkService', () => {
  const service = new DocxCompletionWatermarkService();
  const completedAt = new Date('2026-12-24T03:00:00.000Z');

  it('generates valid DOCX with configured watermark in LAST mode', async () => {
    const original = await createFixtureDocx();

    const result = await service.addConfiguredWatermark(
      original,
      completedAt,
      config,
    );

    const zip = await JSZip.loadAsync(result);
    const documentXml = await zip.file('word/document.xml')!.async('string');

    validateXml(documentXml);

    expect(documentXml).toContain('EDW_COMPLETION_WATERMARK');
    expect(documentXml).toContain('DOKUMEN RAHASIA');

    const txbxIndex = documentXml.indexOf('<wps:txbx>');
    const bodyPrIndex = documentXml.indexOf('<wps:bodyPr');

    expect(txbxIndex).toBeGreaterThan(-1);
    expect(bodyPrIndex).toBeGreaterThan(txbxIndex);

    expect(documentXml).toContain('<w:txbxContent>');

    // Protection & editable range checks (mode LAST)
    const permStartIndex = documentXml.indexOf('<w:permStart ');
    const permEndIndex = documentXml.indexOf('<w:permEnd ');
    const watermarkDrawingIndex = documentXml.indexOf(
      'EDW_COMPLETION_WATERMARK',
    );
    expect(permStartIndex).toBeGreaterThan(documentXml.indexOf('<w:body'));
    expect(permEndIndex).toBeGreaterThan(permStartIndex);
    expect(permEndIndex).toBeLessThan(watermarkDrawingIndex);
    expect(documentXml).toContain('w:edGrp="everyone"');

    // Shape locks & no accidental stray 'X'
    expect(documentXml).toContain('<a:spLocks ');
    expect(documentXml).toContain('noSelect="1"');
    expect(documentXml).toContain('noMove="1"');
    expect(documentXml).toContain('noResize="1"');
    expect(documentXml).toContain('noRot="1"');
    expect(documentXml).toContain('noTextEdit="1"');
    expect(documentXml).not.toContain('</w:rPr>X');

    // Visual/geometry attributes remain intact
    expect(documentXml).toContain('behindDoc="1"');
    expect(documentXml).toContain('allowOverlap="1"');
    expect(documentXml).toContain('relativeFrom="page"');
    expect(documentXml).toContain('rot="2700000"');
    expect(documentXml).toContain('<w:sz w:val="96"/>');

    // word/settings.xml with ECMA-376 documentProtection
    const settingsXml = await zip.file('word/settings.xml')!.async('string');
    validateXml(settingsXml);
    expect(settingsXml).toContain('w:edit="readOnly"');
    expect(settingsXml).toContain('w:enforcement="1"');
    expect(settingsXml).toContain('w:cryptProviderType="rsaAES"');
    expect(settingsXml).toContain('w:cryptAlgorithmSid="14"');
    expect(settingsXml).toContain('w:cryptSpinCount="100000"');
    expect(settingsXml).toMatch(/w:hash="[A-Za-z0-9+/=]+"/);
    expect(settingsXml).toMatch(/w:salt="[A-Za-z0-9+/=]+"/);

    const relsXml = await zip
      .file('word/_rels/document.xml.rels')!
      .async('string');
    const contentTypesXml = await zip
      .file('[Content_Types].xml')!
      .async('string');
    validateXml(relsXml);
    validateXml(contentTypesXml);
    expect(relsXml).toContain('Target="settings.xml"');
    expect(contentTypesXml).toContain('PartName="/word/settings.xml"');
  });

  it('generates valid DOCX with watermark headers in ALL mode', async () => {
    const original = await createFixtureDocx();

    const allPagesConfig = {
      ...config,
      pages: {
        mode: 'all' as const,
      },
    };

    const result = await service.addConfiguredWatermark(
      original,
      completedAt,
      allPagesConfig,
    );

    const zip = await JSZip.loadAsync(result);

    const documentXml = await zip.file('word/document.xml')!.async('string');

    validateXml(documentXml);

    expect(documentXml).toContain('w:headerReference');

    // Entire body wrapped in editable range, ending before final sectPr
    const permStartIndex = documentXml.indexOf('<w:permStart ');
    const permEndIndex = documentXml.indexOf('<w:permEnd ');
    const sectPrIndex = documentXml.lastIndexOf('<w:sectPr');
    expect(permStartIndex).toBeGreaterThan(documentXml.indexOf('<w:body'));
    expect(permEndIndex).toBeGreaterThan(permStartIndex);
    expect(permEndIndex).toBeLessThan(sectPrIndex);
    expect(documentXml).toContain('w:edGrp="everyone"');

    const settingsXml = await zip.file('word/settings.xml')!.async('string');
    validateXml(settingsXml);
    expect(settingsXml).toContain('w:edit="readOnly"');
    expect(settingsXml).toContain('w:enforcement="1"');
    expect(settingsXml).toContain('w:cryptAlgorithmSid="14"');

    const headerFiles = Object.keys(zip.files).filter((name) =>
      /^word\/header\d+\.xml$/.test(name),
    );

    expect(headerFiles.length).toBeGreaterThan(0);

    for (const headerFile of headerFiles) {
      const headerXml = await zip.file(headerFile)!.async('string');

      validateXml(headerXml);

      expect(headerXml).toContain('EDW_COMPLETION_WATERMARK');
      expect(headerXml).toContain('DOKUMEN RAHASIA');
      expect(headerXml).toContain('<a:spLocks ');
      expect(headerXml).toContain('noSelect="1"');
      expect(headerXml).toContain('noMove="1"');
      expect(headerXml).not.toContain('</w:rPr>X');

      const txbxIndex = headerXml.indexOf('<wps:txbx>');
      const bodyPrIndex = headerXml.indexOf('<wps:bodyPr');

      expect(txbxIndex).toBeGreaterThan(-1);
      expect(bodyPrIndex).toBeGreaterThan(txbxIndex);
    }

    validateXml(
      await zip.file('word/_rels/document.xml.rels')!.async('string'),
    );
    validateXml(await zip.file('[Content_Types].xml')!.async('string'));
  });

  it('replaces existing documentProtection while preserving other settings', async () => {
    const zip = await JSZip.loadAsync(await createFixtureDocx());
    zip.file(
      'word/settings.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <w:settings xmlns:w="${W_NS}">
        <w:zoom w:percent="100"/>
        <w:documentProtection w:edit="comments" w:enforcement="0"/>
      </w:settings>`,
    );
    const input = await zip.generateAsync({ type: 'nodebuffer' });

    const output = await service.addConfiguredWatermark(input, completedAt, {
      ...config,
      pages: { mode: 'all' as const },
    });

    const outZip = await JSZip.loadAsync(output);
    const settingsXml = await outZip.file('word/settings.xml')!.async('string');
    validateXml(settingsXml);
    expect(settingsXml).toContain('<w:zoom w:percent="100"/>');
    expect(settingsXml).toContain('w:edit="readOnly"');
    expect(settingsXml).toContain('w:enforcement="1"');
    expect(settingsXml).not.toContain('w:edit="comments"');
  });

  it('escapes XML characters in watermark text', async () => {
    const original = await createFixtureDocx();

    const specialConfig = {
      ...config,
      content: {
        text: 'EDW & <PRIVATE> "CONFIDENTIAL"',
      },
    };

    const result = await service.addConfiguredWatermark(
      original,
      completedAt,
      specialConfig,
    );

    const zip = await JSZip.loadAsync(result);
    const xml = await zip.file('word/document.xml')!.async('string');

    validateXml(xml);

    expect(xml).toContain('EDW &amp; &lt;PRIVATE&gt;');
  });

  it('keeps anchor wp:extent equal to shape extent across configured rotations', async () => {
    const original = await createFixtureDocx();
    const rotations = [0, 45, -90, 135];

    for (const rotation of rotations) {
      const configured = {
        ...config,
        style: {
          ...config.style,
          fontSize: 40,
          color: '#5AB021',
          opacity: 1,
          rotation,
        },
        pages: { mode: 'all' as const },
      };
      const result = await service.addConfiguredWatermark(
        original,
        completedAt,
        configured,
      );
      const zip = await JSZip.loadAsync(result);
      const headerName = Object.keys(zip.files).find((name) =>
        /^word\/header\d+\.xml$/.test(name),
      );
      expect(headerName).toBeDefined();
      const headerXml = await zip.file(headerName!)!.async('string');
      validateXml(headerXml);

      const drawingStart = headerXml.indexOf('<w:drawing>');
      const drawingEnd = headerXml.indexOf('</w:drawing>');
      const drawing = headerXml.slice(drawingStart, drawingEnd + '</w:drawing>'.length);
      const wpExtent = drawing.match(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/);
      const shapeExtent = drawing.match(/<a:ext cx="(\d+)" cy="(\d+)"\/>/);

      expect(wpExtent, `wp:extent for rotation ${rotation}`).not.toBeNull();
      expect(shapeExtent, `a:ext for rotation ${rotation}`).not.toBeNull();
      expect([wpExtent![1], wpExtent![2]]).toEqual([
        shapeExtent![1],
        shapeExtent![2],
      ]);
      expect(drawing).toContain(`rot="${Math.round(rotation * 60000)}"`);
      expect(headerXml).toContain('<w:sz w:val="80"/>');
      expect(headerXml).toContain('<w:color w:val="5AB021"/>');
    }
  });

  it('resolves the download timestamp from the supplied value and changes between downloads', async () => {
    const original = await createFixtureDocx();
    const timestampConfig = {
      ...config,
      content: {
        text: 'CONTROLLED COPY {{DOWNLOADED_AT}}',
        placeholders: ['{{DOWNLOADED_AT}}'],
      },
      pages: { mode: 'last' as const },
    };

    const watermarkText = async (bytes: Buffer): Promise<string | undefined> => {
      const zip = await JSZip.loadAsync(bytes);
      const xml = await zip.file('word/document.xml')!.async('string');
      return [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)]
        .map((match) => match[1])
        .find((value) => value.includes('CONTROLLED COPY'));
    };

    const firstTimestamp = new Date('2026-12-28T07:25:00.000Z');
    const secondTimestamp = new Date('2026-12-28T08:10:00.000Z');
    const first = await service.addConfiguredWatermark(
      original,
      completedAt,
      timestampConfig,
      firstTimestamp,
    );
    const second = await service.addConfiguredWatermark(
      original,
      completedAt,
      timestampConfig,
      secondTimestamp,
    );
    const repeatedFirst = await service.addConfiguredWatermark(
      original,
      completedAt,
      timestampConfig,
      firstTimestamp,
    );

    const firstText = await watermarkText(first);
    const secondText = await watermarkText(second);
    const repeatedFirstText = await watermarkText(repeatedFirst);

    expect(firstText).toBe('CONTROLLED COPY 28-12-2026 14:25 WIB');
    expect(secondText).toBe('CONTROLLED COPY 28-12-2026 15:10 WIB');
    expect(secondText).not.toBe(firstText);
    expect(repeatedFirstText).toBe(firstText);
  });
});
