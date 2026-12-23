import JSZip from 'jszip';

const DOCX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const EMU_PER_INCH = 914400;

function formatCompletionTimestamp(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new Error('Completion timestamp tidak valid.');
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.day}-${values.month}-${values.year} ${values.hour}:${values.minute} WIB`;
}

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function getNextDrawingId(xml: string): number {
  const ids = [...xml.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)]
    .map((match) => Number(match[1]))
    .filter(Number.isSafeInteger);

  return ids.length > 0 ? Math.max(...ids) + 1 : 1;
}

function createTimestampDrawing(timestamp: string, drawingId: number): string {
  const width = Math.round(2.2 * EMU_PER_INCH);
  const height = Math.round(0.25 * EMU_PER_INCH);

  return `
<w:r>
  <w:drawing>
    <wp:anchor
      distT="0"
      distB="0"
      distL="0"
      distR="0"
      simplePos="0"
      relativeHeight="251658240"
      behindDoc="0"
      locked="0"
      layoutInCell="1"
      allowOverlap="1">
      <wp:simplePos x="0" y="0"/>
      <wp:positionH relativeFrom="page">
        <wp:align>right</wp:align>
      </wp:positionH>
      <wp:positionV relativeFrom="page">
        <wp:align>bottom</wp:align>
      </wp:positionV>
      <wp:extent cx="${width}" cy="${height}"/>
      <wp:wrapNone/>
      <wp:docPr id="${drawingId}" name="Completion Timestamp"/>
      <wp:cNvGraphicFramePr/>
      <a:graphic>
        <a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape">
          <wps:wsp>
            <wps:cNvSpPr txBox="1"/>
            <wps:spPr>
              <a:xfrm>
                <a:off x="0" y="0"/>
                <a:ext cx="${width}" cy="${height}"/>
              </a:xfrm>
              <a:prstGeom prst="rect">
                <a:avLst/>
              </a:prstGeom>
              <a:noFill/>
              <a:ln w="0">
                <a:noFill/>
              </a:ln>
            </wps:spPr>
            <wps:txbx>
              <w:txbxContent>
                <w:p>
                  <w:pPr>
                    <w:jc w:val="right"/>
                  </w:pPr>
                  <w:r>
                    <w:rPr>
                      <w:rFonts w:ascii="Arial" w:hAnsi="Arial"/>
                      <w:sz w:val="16"/>
                      <w:color w:val="666666"/>
                    </w:rPr>
                    <w:t>${escapeXml(timestamp)}</w:t>
                  </w:r>
                </w:p>
              </w:txbxContent>
            </wps:txbx>
            <wps:bodyPr
              rot="0"
              vert="horz"
              wrap="none"
              lIns="0"
              tIns="0"
              rIns="0"
              bIns="0"
              anchor="ctr"/>
          </wps:wsp>
        </a:graphicData>
      </a:graphic>
    </wp:anchor>
  </w:drawing>
</w:r>`;
}

export class DocxCompletionWatermarkService {
  async addCompletionTimestamp(
    originalBytes: Buffer,
    completedAt: Date,
  ): Promise<Buffer> {
    if (!Buffer.isBuffer(originalBytes) || originalBytes.length === 0) {
      throw new Error('DOCX tidak valid atau kosong.');
    }

    const timestamp = formatCompletionTimestamp(completedAt);
    const zip = await JSZip.loadAsync(originalBytes);

    const documentPart = zip.file('word/document.xml');

    if (!documentPart) {
      throw new Error('DOCX tidak memiliki word/document.xml.');
    }

    let xml = await documentPart.async('string');

    const requiredNamespaces: Record<string, string> = {
      wp: 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing',
      a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
      wps: 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape',
    };

    for (const [prefix, namespace] of Object.entries(requiredNamespaces)) {
      const declaration = `xmlns:${prefix}=`;

      if (!xml.includes(declaration)) {
        xml = xml.replace(
          /<w:document\b/,
          `<w:document xmlns:${prefix}="${namespace}"`,
        );
      }
    }

    const bodyEnd = xml.lastIndexOf('</w:body>');
    const paragraphEnd = xml.lastIndexOf('</w:p>', bodyEnd);

    if (bodyEnd < 0 || paragraphEnd < 0) {
      throw new Error('Tidak dapat menemukan paragraf terakhir pada DOCX.');
    }

    const drawingId = getNextDrawingId(xml);
    const drawing = createTimestampDrawing(timestamp, drawingId);

    xml = xml.slice(0, paragraphEnd) + drawing + xml.slice(paragraphEnd);

    zip.file('word/document.xml', xml);

    const output = await zip.generateAsync({
      type: 'nodebuffer',
      mimeType: DOCX_CONTENT_TYPE,
      compression: 'DEFLATE',
      compressionOptions: {
        level: 6,
      },
    });

    return output;
  }
}
