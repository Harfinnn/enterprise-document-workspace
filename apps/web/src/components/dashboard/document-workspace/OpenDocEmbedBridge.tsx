
import { useEffect, useRef, useState } from "react";
// @ts-expect-error OpenDoc source-relative monorepo import bypasses package resolution.
import { defineOpenDocEditor } from "../../../../../../opendoc/packages/opendoc-embed/src/embed_element.mjs";
import { createHostClient } from "../../../../../../opendoc/packages/opendoc-embed/src/host_client.mjs";
import { Loader2, X } from "lucide-react";

type ExportedDocx = {
  name: string;
  bytes: Uint8Array;
  mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
};

type OpenDocHostEvent = {
  event: string;
  detail: unknown;
};

interface OpenDocEmbedBridgeProps {
  onClose: () => void;
  onExport: (result: ExportedDocx) => void;
}

const OPENDOC_URL =
  import.meta.env.VITE_OPENDOC_EDITOR_URL ||
  "http://localhost:8099/editor.html";

const DOCX_FORMAT = "org.openxmlformats.wordprocessingml.document";

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document" as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

export default function OpenDocEmbedBridge({
  onClose,
  onExport,
}: OpenDocEmbedBridgeProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const clientRef = useRef<ReturnType<typeof createHostClient> | null>(null);
  const exportHandlerRef = useRef(onExport);

  const [ready, setReady] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    exportHandlerRef.current = onExport;
  }, [onExport]);

  useEffect(() => {
    let active = true;

    let removeExportListener: (() => void) | undefined;
    let removeReadyListener: (() => void) | undefined;
    let removeErrorListener: (() => void) | undefined;

    const initializationTimer = window.setTimeout(() => {
      if (active && !clientRef.current) {
        setError("Integrated Word Editor belum berhasil diinisialisasi.");
      }
    }, 20_000);

    const initialize = async () => {
      try {
        defineOpenDocEditor();

        await customElements.whenDefined("opendoc-editor");

        if (!active || !mountRef.current) return;

        const editor = document.createElement(
          "opendoc-editor",
        ) as HTMLElement & {
          frame: HTMLIFrameElement | null;
        };

        const editorUrl = new URL(OPENDOC_URL);

        editorUrl.searchParams.set("blank", "1");
        editorUrl.searchParams.set("hostOrigin", window.location.origin);

        editor.setAttribute("editor-src", editorUrl.href);
        editor.setAttribute("mode", "edit");
        editor.setAttribute("frame-title", "Integrated Word Editor EDW");
        editor.setAttribute("class", "block h-full min-h-[70vh] w-full");

        mountRef.current.replaceChildren(editor);

        const frame = editor.frame;

        if (!frame) {
          throw new Error("OpenDoc tidak menyediakan frame editor.");
        }

        const client = createHostClient({
          frame,
          editorOrigin: editorUrl.origin,
          view: window,
        });

        clientRef.current = client;

        removeReadyListener = client.on("ready", () => {
          if (!active) return;

          window.clearTimeout(initializationTimer);
          setReady(true);
          setError(null);
        });

        removeExportListener = client.on("export", (event: OpenDocHostEvent) => {
          if (!active) return;

          const detail = event.detail;

          if (!isRecord(detail)) {
            setError("Data ekspor OpenDoc tidak valid.");
            setExporting(false);
            return;
          }

          if (detail.format !== DOCX_FORMAT) {
            setError("OpenDoc mengembalikan format ekspor selain DOCX.");
            setExporting(false);
            return;
          }

          const rawBytes = detail.bytes;

          let bytes: Uint8Array | null = null;

          if (rawBytes instanceof Uint8Array) {
            bytes = new Uint8Array(rawBytes);
          } else if (rawBytes instanceof ArrayBuffer) {
            bytes = new Uint8Array(rawBytes.slice(0));
          } else if (ArrayBuffer.isView(rawBytes)) {
            bytes = new Uint8Array(
              rawBytes.buffer.slice(
                rawBytes.byteOffset,
                rawBytes.byteOffset + rawBytes.byteLength,
              ),
            );
          }

          if (!bytes?.byteLength) {
            setError("Data ekspor DOCX dari OpenDoc kosong atau tidak valid.");
            setExporting(false);
            return;
          }

          exportHandlerRef.current({
            name:
              typeof detail.name === "string" && detail.name
                ? detail.name
                : "document.docx",
            bytes,
            mimeType: DOCX_MIME,
          });

          setExporting(false);
          setError(null);
        });

        removeErrorListener = client.on("error", (event: OpenDocHostEvent) => {
          if (!active) return;

          const detail = event.detail;

          const errorDetail = isRecord(detail) ? detail : {};

          setError(
            typeof errorDetail.message === "string"
              ? errorDetail.message
              : "OpenDoc mengalami kesalahan.",
          );

          setExporting(false);
        });
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Gagal membuka OpenDoc.",
          );
        }
      }
    };

    void initialize();

    return () => {
      active = false;

      window.clearTimeout(initializationTimer);

      removeExportListener?.();
      removeReadyListener?.();
      removeErrorListener?.();

      clientRef.current?.dispose();
      clientRef.current = null;

      mountRef.current?.replaceChildren();
    };
  }, []);

  const requestDocxExport = async () => {
    const client = clientRef.current;

    if (!client || !ready || exporting) return;

    setExporting(true);
    setError(null);

    try {
      const result = await client.execute("file.export.docx");

      if (!result.ok) {
        throw new Error(
          result.refusal?.message || "OpenDoc menolak ekspor DOCX.",
        );
      }
    } catch (cause) {
      setExporting(false);

      setError(
        cause instanceof Error
          ? cause.message
          : "Ekspor DOCX gagal.",
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Integrated Word Editor"
    >
      <div className="flex h-[min(92vh,900px)] w-full max-w-7xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3">
          <div>
            <h2 className="font-semibold text-edw-navy">
              Integrated Word Editor
            </h2>

            <p className="text-xs text-slate-500">
              Bridge OpenDoc · ekspor DOCX diterima di frontend saja
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void requestDocxExport()}
              disabled={!ready || exporting}
              className="inline-flex items-center gap-2 rounded-lg bg-edw-teal px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {exporting ? (
                <Loader2 size={16} className="animate-spin" />
              ) : null}

              {exporting ? "Mengekspor…" : "Ekspor DOCX"}
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup editor"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
            >
              <X size={19} />
            </button>
          </div>
        </header>

        {error && (
          <p
            role="alert"
            className="border-b border-red-200 bg-red-50 px-5 py-2 text-sm text-red-700"
          >
            {error}
          </p>
        )}

        {!ready && !error && (
          <p className="flex items-center gap-2 border-b border-slate-100 px-5 py-2 text-sm text-slate-500">
            <Loader2 size={15} className="animate-spin" />
            Memuat OpenDoc…
          </p>
        )}

        <div ref={mountRef} className="min-h-0 flex-1 bg-slate-100" />
      </div>
    </div>
  );
}

export type { ExportedDocx };
