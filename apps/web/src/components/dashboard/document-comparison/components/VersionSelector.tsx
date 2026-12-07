import type { ComparisonVersion } from "../document-comparison.types";

interface VersionSelectorProps {
  label: string;
  value: string;
  versions: ComparisonVersion[];
  disabledVersionId?: string;
  onChange: (value: string) => void;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function VersionSelector({
  label,
  value,
  versions,
  disabledVersionId,
  onChange,
}: VersionSelectorProps) {
  const selected = versions.find((version) => version.id === value);
  return (
    <label className="block min-w-0">
      <span className="mb-2 block text-sm font-semibold text-[#071B2B]">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-[#071B2B] outline-none focus:border-[#167D8D] focus:ring-2 focus:ring-[#167D8D]/15"
      >
        <option value="">Pilih versi</option>
        {versions.map((version) => (
          <option
            key={version.id}
            value={version.id}
            disabled={version.id === disabledVersionId}
          >
            {version.label} · {version.originalFileName} · {formatDate(version.createdAt)}
            {version.comparisonSupported ? "" : " · format belum didukung"}
          </option>
        ))}
      </select>
      {selected && (
        <span className="mt-1.5 block truncate text-xs text-slate-500">
          Diunggah oleh {selected.uploadedBy.fullName} · {selected.originalFileName}
        </span>
      )}
    </label>
  );
}
