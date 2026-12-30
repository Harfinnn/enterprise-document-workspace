import { useMemo } from "react";
import { Info, Lock, Unlock } from "lucide-react";

import {
  resolveWatermarkPreviewText,
  type WatermarkConfig,
} from "./watermark.types";

interface WatermarkPreviewProps {
  config: WatermarkConfig;
}

const HORIZONTAL_ALIGN_CLASS = {
  left: "justify-start text-left",
  center: "justify-center text-center",
  right: "justify-end text-right",
} as const;

const VERTICAL_ALIGN_CLASS = {
  top: "items-start pt-6",
  middle: "items-center",
  bottom: "items-end pb-6",
} as const;

export default function WatermarkPreview({ config }: WatermarkPreviewProps) {
  const previewText = useMemo(
    () =>
      resolveWatermarkPreviewText(
        config.content.text.trim() || "PREVIEW WATERMARK",
      ),
    [config.content.text],
  );

  // Skala ukuran font agar proporsional terhadap kanvas simulasi A4.
  const scaledFontSize = Math.max(
    8,
    Math.min(48, Math.round(config.style.fontSize * 0.45)),
  );

  const offsetX = Math.round(config.position.offsetX * 0.35);
  const offsetY = Math.round(config.position.offsetY * 0.35);

  const pageModeLabel =
    config.pages.mode === "all"
      ? "Seluruh Halaman"
      : config.pages.mode === "last"
        ? "Halaman Terakhir"
        : "Halaman Terpilih (belum didukung renderer)";

  return (
    <div className="flex h-full flex-col rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-edw-teal">
            Live Preview
          </p>
          <p className="text-xs text-slate-500">
            Penerapan:{" "}
            <span className="font-medium text-edw-navy">{pageModeLabel}</span>
          </p>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
            config.locked
              ? "bg-edw-cyan/40 text-edw-navy"
              : "bg-slate-200 text-slate-600"
          }`}
        >
          {config.locked ? <Lock size={11} /> : <Unlock size={11} />}
          {config.locked ? "Locked" : "Unlocked"}
        </span>
      </div>

      {/* Kanvas simulasi halaman A4 */}
      <div className="relative mx-auto flex aspect-[1/1.414] w-full max-w-[300px] overflow-hidden rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        {/* Dummy konten dokumen untuk konteks visual */}
        <div
          aria-hidden="true"
          className="relative z-0 flex w-full flex-col gap-2.5 select-none opacity-45"
        >
          <div className="h-3.5 w-2/3 rounded bg-slate-200" />
          <div className="h-2 w-1/3 rounded bg-slate-200" />
          <div className="mt-2 space-y-1.5">
            <div className="h-2 w-full rounded bg-slate-100" />
            <div className="h-2 w-11/12 rounded bg-slate-100" />
            <div className="h-2 w-4/5 rounded bg-slate-100" />
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="h-2 w-full rounded bg-slate-100" />
            <div className="h-2 w-full rounded bg-slate-100" />
            <div className="h-2 w-3/4 rounded bg-slate-100" />
          </div>
          <div className="mt-3 space-y-1.5">
            <div className="h-2 w-5/6 rounded bg-slate-100" />
            <div className="h-2 w-2/3 rounded bg-slate-100" />
          </div>
          <div className="mt-auto flex justify-end gap-4 pt-6">
            <div className="flex flex-col items-center gap-1">
              <div className="h-8 w-14 rounded border border-dashed border-slate-200" />
              <div className="h-1.5 w-12 rounded bg-slate-200" />
            </div>
          </div>
        </div>

        {/* Overlay simulasi watermark */}
        <div
          className={`pointer-events-none absolute inset-0 z-10 flex overflow-hidden px-4 ${HORIZONTAL_ALIGN_CLASS[config.position.horizontal]} ${VERTICAL_ALIGN_CLASS[config.position.vertical]}`}
        >
          <span
            style={{
              fontFamily: config.style.fontFamily || "Arial",
              fontSize: `${scaledFontSize}px`,
              fontWeight:
                config.style.fontWeight === "bold"
                  ? 700
                  : config.style.fontWeight === "semibold"
                    ? 600
                    : config.style.fontWeight === "medium"
                      ? 500
                      : 400,
              color: config.style.color || "#64748B",
              opacity: Math.max(0, Math.min(1, config.style.opacity)),
              transform: `translate(${offsetX}px, ${offsetY}px) rotate(${config.style.rotation}deg)`,
              lineHeight: 1.2,
              wordBreak: "break-word",
            }}
            className="max-w-full whitespace-pre-wrap"
          >
            {previewText}
          </span>
        </div>
      </div>

      <div className="mt-3 flex items-start gap-2 rounded-xl border border-edw-cyan/70 bg-edw-cyan/20 p-2.5 text-[11px] leading-relaxed text-edw-navy/80">
        <Info size={14} className="mt-0.5 shrink-0 text-edw-teal" />
        <span>
          Preview ini adalah <strong>simulasi visual</strong> untuk membantu
          konfigurasi dan bukan render final file DOCX. Posisi, ukuran, rotasi,
          dan transparansi akhir dapat sedikit berbeda pada Microsoft Word.
        </span>
      </div>
    </div>
  );
}
