// Save and export: exporting the document in a chosen format, and Save itself.
// Moved out of `main.js` unchanged (docs/177); it reaches the rest of the
// editor only through the context `ed`.
import { downloadBytes } from "./save_formats.mjs";
import { findingTotals } from "./compat_findings.mjs";
import { downloadNameForFormat } from "./format_io.mjs";
import { ensurePdfSavePlanner, needsPdfSavePlanner } from "./pdf_module.mjs";

/** Installs this domain on the editor context `ed` (docs/177) and returns what the rest
 *  of the editor calls. Runs once, from `main.js`, at the point this code used to sit. */
export function createSave(ed) {
  /** Exports and downloads the document. Synchronous, except the first PDF
   *  save of a PDF session, which first loads the PDF module's save planner on
   *  this thread (`needsPdfSavePlanner`) and returns that promise. */
  function exportDocumentAs(targetFormat, intent = "export") {
    if (!ed.doc || !targetFormat) return undefined;
    if (needsPdfSavePlanner(ed.currentSourceFormat, targetFormat)) {
      const doc = ed.doc;
      // A document replaced while the module loaded is not the one asked for.
      return ensurePdfSavePlanner().then(() => {
        if (ed.doc === doc) writeExport(targetFormat, intent);
      });
    }
    writeExport(targetFormat, intent);
    return undefined;
  }

  function writeExport(targetFormat, intent) {
    try {
      let artifact;
      if (targetFormat === ed.currentSourceFormat) {
        try {
          artifact = ed.doc.exportAs(targetFormat, "exact_if_unchanged");
        } catch {
          artifact = ed.doc.exportAs(targetFormat, "preserve_when_safe");
        }
      } else {
        artifact = ed.doc.exportAs(targetFormat, "semantic");
      }
      const bytes = artifact.bytes;
      const mimeType = artifact.mimeType;
      const extension = artifact.suggestedExtension;
      const report = artifact.reportJson;
      const findings = findingTotals(report).headline; // the chip's count: Word's bookkeeping excluded (FID-FW-01)
      artifact.free();
      const saved = downloadBytes(bytes, mimeType, downloadNameForFormat(ed.currentName, extension), document);
      ed.hostSession?.noteWrite(intent, { format: targetFormat, name: saved, bytes: bytes.length });
      ed.markDocumentSaved();
      ed.compatFindings.show(report, "export");
      ed.setStatus(
        findings === 0
          ? `Saved ${saved}`
          : `Saved ${saved} with ${findings.toLocaleString()} compatibility finding${findings === 1 ? "" : "s"}`,
      );
    } catch (err) {
      console.error(err);
      ed.setStatus(`Save failed: ${err?.message ?? err}`, "error");
    }
  }

    /**
   * Exports the current document as bytes for a trusted host (EDW).
   * Does not download the file or mark the document as saved.
   */
  async function exportDocumentBytes(targetFormat) {
    const doc = ed.doc;
    const format =
      targetFormat ||
      (ed.saveFormatEl?.value || ed.currentSourceFormat);

    if (!doc || !format) {
      throw new Error("Tidak ada dokumen atau format ekspor.");
    }

    if (needsPdfSavePlanner(ed.currentSourceFormat, format)) {
      await ensurePdfSavePlanner();

      if (ed.doc !== doc) {
        throw new Error("Dokumen berubah selama proses ekspor.");
      }
    }

    let artifact;

    try {
      if (format === ed.currentSourceFormat) {
        try {
          artifact = doc.exportAs(format, "exact_if_unchanged");
        } catch {
          artifact = doc.exportAs(format, "preserve_when_safe");
        }
      } else {
        artifact = doc.exportAs(format, "semantic");
      }

      // Salin byte sebelum artifact dibebaskan.
      const bytes = new Uint8Array(artifact.bytes);

      return {
        bytes,
        mimeType: artifact.mimeType,
        fileName: downloadNameForFormat(
          ed.currentName,
          artifact.suggestedExtension,
        ),
      };
    } finally {
      artifact?.free();
    }
  }

  /** Saves using the format chosen in the Save-format selector (default: source). */
  function saveDocument() {
    exportDocumentAs(ed.saveFormatEl && ed.saveFormatEl.value ? ed.saveFormatEl.value : ed.currentSourceFormat, "save");
  }
  ed.saveBtn?.addEventListener("click", saveDocument);

  /** Moves the caret to an engine Caret result (document bounds). Shift extends. */
  return {
    exportDocumentAs,
    exportDocumentBytes,
    saveDocument,
  };
}
