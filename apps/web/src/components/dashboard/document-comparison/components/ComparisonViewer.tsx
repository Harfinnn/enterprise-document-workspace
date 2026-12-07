import { Columns2, List } from "lucide-react";
import { useState } from "react";
import type { ComparisonResult } from "../document-comparison.types";

type Change = ComparisonResult["changes"][number];

function ChangeText({ change, side }: { change: Change; side: "from" | "to" }) {
  const value = side === "from" ? change.fromText : change.toText;
  const visible = change.type === "unchanged" || (side === "from" ? change.type !== "added" : change.type !== "removed");
  if (!visible || value === null) return <span className="text-slate-300">—</span>;
  const tone = change.type === "added"
    ? "bg-emerald-50 text-emerald-900"
    : change.type === "removed"
      ? "bg-red-50 text-red-900 line-through decoration-red-500"
      : change.type === "modified"
        ? side === "from"
          ? "bg-red-50 text-red-900 line-through decoration-red-500"
          : "bg-emerald-50 text-emerald-900"
        : "text-slate-700";
  return <span className={`block whitespace-pre-wrap break-words rounded px-1 py-0.5 ${tone}`}>{value}</span>;
}

function VersionHeader({ title, label, fileName }: { title: string; label: string; fileName: string }) {
  return <header className="border-b border-slate-200 bg-slate-50 px-4 py-3"><p className="text-xs font-semibold uppercase tracking-wide text-[#167D8D]">{title} · {label}</p><p className="mt-1 truncate text-sm font-medium text-[#071B2B]" title={fileName}>{fileName}</p></header>;
}

export default function ComparisonViewer({ result }: { result: ComparisonResult }) {
  const [view, setView] = useState<"side-by-side" | "unified">("side-by-side");
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div><h3 className="font-semibold text-[#071B2B]">Hasil Perbandingan</h3><p className="mt-0.5 text-xs text-slate-500">Perubahan dibaca per paragraf · read-only</p></div>
        <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
          <button type="button" onClick={() => setView("side-by-side")} aria-pressed={view === "side-by-side"} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${view === "side-by-side" ? "bg-[#071B2B] text-white" : "text-slate-600 hover:bg-white"}`}><Columns2 size={15} /> Side-by-side</button>
          <button type="button" onClick={() => setView("unified")} aria-pressed={view === "unified"} className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${view === "unified" ? "bg-[#071B2B] text-white" : "text-slate-600 hover:bg-white"}`}><List size={15} /> Unified</button>
        </div>
      </div>

      {view === "side-by-side" ? (
        <div className="grid min-w-0 grid-cols-1 divide-y divide-slate-200 lg:grid-cols-2 lg:divide-x lg:divide-y-0">
          {[{ side: "from" as const, version: result.fromVersion }, { side: "to" as const, version: result.toVersion }].map(({ side, version }) => (
            <div key={side} className="min-w-0">
              <VersionHeader title={side === "from" ? "Compare From" : "Compare To"} label={version.label} fileName={version.fileName} />
              <div className="max-h-[560px] space-y-2 overflow-auto p-3">
                {result.changes.map((change, index) => <div key={`${index}-${change.type}`} className="min-h-9 rounded-lg border border-slate-100 px-2 py-2 text-sm leading-6"><ChangeText change={change} side={side} /></div>)}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="max-h-[620px] space-y-2 overflow-auto p-4">
          {result.changes.map((change, index) => (
            <div key={`${index}-${change.type}`} className="rounded-lg border border-slate-100 px-3 py-2 text-sm leading-6">
              {change.type === "modified" ? <><ChangeText change={change} side="from" /><ChangeText change={change} side="to" /></> : <ChangeText change={change} side={change.type === "removed" ? "from" : "to"} />}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
