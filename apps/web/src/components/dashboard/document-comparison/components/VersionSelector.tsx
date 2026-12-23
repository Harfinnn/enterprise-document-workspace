import type { ComparisonVersion } from "../document-comparison.types";
import { CustomSelect } from "../../../ui/CustomSelect";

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
      <span className="mb-2 block text-sm font-semibold text-[#071B2B]">
        {label}
      </span>
      <CustomSelect
        value={value}
        onChange={onChange}
        placeholder="Pilih versi"
        options={versions.map((version) => ({
          value: version.id,
          label: `${version.label} · ${version.originalFileName} · ${formatDate(version.createdAt)}${
            version.comparisonSupported ? "" : " · format belum didukung"
          }`,
          disabled: version.id === disabledVersionId,
        }))}
      />
      {selected && (
        <span className="mt-1.5 block truncate text-xs text-slate-500">
          Diunggah oleh {selected.uploadedBy.fullName} ·{" "}
          {selected.originalFileName}
        </span>
      )}
    </label>
  );
}
