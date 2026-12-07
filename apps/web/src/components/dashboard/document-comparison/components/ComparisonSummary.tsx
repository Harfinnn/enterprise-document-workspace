import { CircleDot, Minus, Plus, RefreshCw } from "lucide-react";
import type { ComparisonResult } from "../document-comparison.types";

export default function ComparisonSummary({ summary }: { summary: ComparisonResult["summary"] }) {
  const cards = [
    { label: "Added", value: summary.added, icon: Plus, tone: "text-emerald-700 bg-emerald-50" },
    { label: "Removed", value: summary.removed, icon: Minus, tone: "text-red-700 bg-red-50" },
    { label: "Modified", value: summary.modified, icon: RefreshCw, tone: "text-amber-700 bg-amber-50" },
    { label: "Unchanged", value: summary.unchanged, icon: CircleDot, tone: "text-slate-700 bg-slate-100" },
  ];

  return (
    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Ringkasan perubahan">
      {cards.map(({ label, value, icon: Icon, tone }) => (
        <div key={label} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <span className={`flex h-10 w-10 items-center justify-center rounded-lg ${tone}`}><Icon size={18} /></span>
          <div><p className="text-xs text-slate-500">{label}</p><p className="text-xl font-bold text-[#071B2B]">{value.toLocaleString("id-ID")}</p></div>
        </div>
      ))}
    </section>
  );
}
