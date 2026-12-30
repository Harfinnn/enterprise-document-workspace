import { useState, type FormEvent } from "react";
import { Stamp, X } from "lucide-react";

import { CustomSelect, type SelectOption } from "../../ui/CustomSelect";
import WatermarkPreview from "./WatermarkPreview";
import {
  DEFAULT_WATERMARK_CONFIG,
  WATERMARK_PLACEHOLDERS,
  extractWatermarkPlaceholders,
  type CreateWatermarkTemplatePayload,
  type UpdateWatermarkTemplatePayload,
  type WatermarkConfig,
  type WatermarkHorizontalPosition,
  type WatermarkPageMode,
  type WatermarkTemplate,
  type WatermarkVerticalPosition,
  type WatermarkFontWeight,
} from "./watermark.types";

interface WatermarkTemplateFormModalProps {
  template: WatermarkTemplate | null;
  loading: boolean;
  error: string;
  onClose: () => void;
  onCreate: (payload: CreateWatermarkTemplatePayload) => void;
  onUpdate: (id: string, payload: UpdateWatermarkTemplatePayload) => void;
}

const horizontalOptions: SelectOption<WatermarkHorizontalPosition>[] = [
  { value: "left", label: "Kiri (Left)" },
  { value: "center", label: "Tengah (Center)" },
  { value: "right", label: "Kanan (Right)" },
];

const verticalOptions: SelectOption<WatermarkVerticalPosition>[] = [
  { value: "top", label: "Atas (Top)" },
  { value: "middle", label: "Tengah (Middle)" },
  { value: "bottom", label: "Bawah (Bottom)" },
];

const pageModeOptions: SelectOption<WatermarkPageMode>[] = [
  {
    value: "all",
    label: "Seluruh Halaman",
    description: "Diterapkan melalui header pada semua halaman dokumen.",
  },
  {
    value: "last",
    label: "Halaman Terakhir",
    description: "Diterapkan pada bagian akhir isi dokumen.",
  },
];

const fontFamilyOptions: SelectOption<string>[] = [
  { value: "Arial", label: "Arial" },
  { value: "Calibri", label: "Calibri" },
  { value: "Times New Roman", label: "Times New Roman" },
  { value: "Helvetica", label: "Helvetica" },
  { value: "Verdana", label: "Verdana" },
  { value: "Georgia", label: "Georgia" },
  { value: "Courier New", label: "Courier New" },
];

const fontWeightOptions: SelectOption<WatermarkFontWeight>[] = [
  { value: "regular", label: "Regular" },
  { value: "medium", label: "Medium" },
  { value: "semibold", label: "Semi-bold" },
  { value: "bold", label: "Bold" },
];

function cloneInitialConfig(
  template: WatermarkTemplate | null,
): WatermarkConfig {
  if (!template?.config) {
    return structuredClone(DEFAULT_WATERMARK_CONFIG);
  }

  return {
    content: {
      text:
        template.config.content?.text ?? DEFAULT_WATERMARK_CONFIG.content.text,
      placeholders: template.config.content?.placeholders ?? [],
    },
    position: {
      horizontal: template.config.position?.horizontal ?? "center",
      vertical: template.config.position?.vertical ?? "middle",
      offsetX: Number(template.config.position?.offsetX ?? 0),
      offsetY: Number(template.config.position?.offsetY ?? 0),
    },
    style: {
      fontFamily: template.config.style?.fontFamily ?? "Arial",
      fontSize: Number(template.config.style?.fontSize ?? 36),
      fontWeight: template.config.style?.fontWeight ?? "regular",
      color: template.config.style?.color ?? "#64748B",
      opacity: Number(template.config.style?.opacity ?? 0.3),
      rotation: Number(template.config.style?.rotation ?? -45),
    },
    pages: {
      // Mode "selected" belum didukung; fallback ke "all" saat disimpan ulang.
      mode: template.config.pages?.mode === "last" ? "last" : "all",
    },
    locked: Boolean(template.config.locked ?? true),
  };
}

export default function WatermarkTemplateFormModal({
  template,
  loading,
  error,
  onClose,
  onCreate,
  onUpdate,
}: WatermarkTemplateFormModalProps) {
  const isEditing = Boolean(template);
  const wasSelectedMode = template?.config?.pages?.mode === "selected";

  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [config, setConfig] = useState<WatermarkConfig>(() =>
    cloneInitialConfig(template),
  );
  const [isActive, setIsActive] = useState(template?.isActive ?? true);
  const [isDefault, setIsDefault] = useState(false);
  const [localError, setLocalError] = useState("");

  const insertPlaceholder = (token: string) => {
    setConfig((prev) => {
      const separator =
        prev.content.text && !prev.content.text.endsWith(" ") ? " " : "";
      const nextText = `${prev.content.text}${separator}${token}`;
      return {
        ...prev,
        content: {
          text: nextText.slice(0, 500),
          placeholders: extractWatermarkPlaceholders(nextText.slice(0, 500)),
        },
      };
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError("");

    const trimmedName = name.trim();
    const trimmedText = config.content.text.trim();

    if (!trimmedName) {
      setLocalError("Nama template wajib diisi.");
      return;
    }

    if (!trimmedText) {
      setLocalError("Teks watermark wajib diisi.");
      return;
    }

    if (!/^#[0-9A-Fa-f]{6}$/.test(config.style.color)) {
      setLocalError(
        "Warna harus menggunakan format HEX 6 digit (contoh: #64748B).",
      );
      return;
    }

    const normalizedConfig: WatermarkConfig = {
      ...config,
      content: {
        text: trimmedText,
        placeholders: extractWatermarkPlaceholders(trimmedText),
      },
      pages: {
        mode: config.pages.mode === "last" ? "last" : "all",
      },
    };

    if (template) {
      onUpdate(template.id, {
        name: trimmedName,
        description: description.trim() || undefined,
        config: normalizedConfig,
        isActive,
      });
      return;
    }

    onCreate({
      name: trimmedName,
      description: description.trim() || undefined,
      config: normalizedConfig,
      isActive,
      isDefault,
    });
  };

  const displayError = localError || error;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-11 items-center justify-center rounded-xl bg-edw-cyan/40 text-edw-teal">
              <Stamp size={21} />
            </div>
            <div>
              <h2 className="font-bold text-edw-navy">
                {isEditing
                  ? "Edit Template Watermark"
                  : "Tambah Template Watermark"}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Konfigurasi teks, posisi, gaya, dan penerapan halaman watermark
                untuk dokumen final DOCX.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 disabled:opacity-50"
          >
            <X size={19} />
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto p-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(290px,1fr)]">
            {/* Left: Form fields */}
            <div className="space-y-5">
              {displayError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  {displayError}
                </div>
              )}

              {wasSelectedMode && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
                  Template ini sebelumnya memakai mode halaman terpilih yang
                  belum didukung renderer. Jika disimpan, mode penerapan akan
                  diperbarui menjadi{" "}
                  <strong>
                    {config.pages.mode === "last"
                      ? "Halaman Terakhir"
                      : "Seluruh Halaman"}
                  </strong>
                  .
                </div>
              )}

              {/* Identitas Template */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-semibold text-edw-navy">
                    Nama Template <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    maxLength={150}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Contoh: Standard Controlled Copy"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-edw-teal"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1.5 block text-sm font-semibold text-edw-navy">
                    Deskripsi
                  </label>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder="Keterangan singkat penggunaan template watermark..."
                    className="w-full resize-none rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-edw-teal"
                  />
                </div>
              </div>

              {/* Konten Watermark */}
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-edw-navy">
                  Teks Watermark <span className="text-red-500">*</span>
                </label>
                <textarea
                  required
                  rows={2}
                  maxLength={500}
                  value={config.content.text}
                  onChange={(event) => {
                    const value = event.target.value;
                    setConfig((prev) => ({
                      ...prev,
                      content: {
                        text: value,
                        placeholders: extractWatermarkPlaceholders(value),
                      },
                    }));
                  }}
                  placeholder="Contoh: CONTROLLED COPY - {{COMPLETED_AT}}"
                  className="w-full resize-none rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none transition focus:border-edw-teal"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-slate-500">
                    Sisipkan placeholder:
                  </span>
                  {WATERMARK_PLACEHOLDERS.map((placeholder) => (
                    <button
                      key={placeholder.token}
                      type="button"
                      onClick={() => insertPlaceholder(placeholder.token)}
                      title={placeholder.description}
                      className="rounded-lg border border-edw-cyan bg-edw-cyan/25 px-2.5 py-1 text-xs font-medium text-edw-teal transition hover:bg-edw-cyan/50"
                    >
                      + {placeholder.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Posisi & Offset */}
              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Posisi & Offset
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <CustomSelect
                    label="Horizontal"
                    options={horizontalOptions}
                    value={config.position.horizontal}
                    onChange={(value) =>
                      setConfig((prev) => ({
                        ...prev,
                        position: { ...prev.position, horizontal: value },
                      }))
                    }
                    size="sm"
                  />
                  <CustomSelect
                    label="Vertikal"
                    options={verticalOptions}
                    value={config.position.vertical}
                    onChange={(value) =>
                      setConfig((prev) => ({
                        ...prev,
                        position: { ...prev.position, vertical: value },
                      }))
                    }
                    size="sm"
                  />
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-edw-navy">
                      Offset X (-1000 s/d 1000)
                    </label>
                    <input
                      type="number"
                      min={-1000}
                      max={1000}
                      step={1}
                      value={config.position.offsetX}
                      onChange={(event) =>
                        setConfig((prev) => ({
                          ...prev,
                          position: {
                            ...prev.position,
                            offsetX: Number(event.target.value),
                          },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none transition focus:border-edw-teal"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-edw-navy">
                      Offset Y (-1000 s/d 1000)
                    </label>
                    <input
                      type="number"
                      min={-1000}
                      max={1000}
                      step={1}
                      value={config.position.offsetY}
                      onChange={(event) =>
                        setConfig((prev) => ({
                          ...prev,
                          position: {
                            ...prev.position,
                            offsetY: Number(event.target.value),
                          },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none transition focus:border-edw-teal"
                    />
                  </div>
                </div>
              </div>

              {/* Gaya */}
              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Gaya Teks
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <CustomSelect
                    label="Font Family"
                    options={fontFamilyOptions}
                    value={config.style.fontFamily}
                    onChange={(value) =>
                      setConfig((prev) => ({
                        ...prev,
                        style: { ...prev.style, fontFamily: value },
                      }))
                    }
                    size="sm"
                  />
                  <CustomSelect
                    label="Ketebalan Font"
                    options={fontWeightOptions}
                    value={config.style.fontWeight}
                    onChange={(value) =>
                      setConfig((prev) => ({
                        ...prev,
                        style: {
                          ...prev.style,
                          fontWeight: value,
                        },
                      }))
                    }
                  />
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-edw-navy">
                      Font Size (6 - 144 pt)
                    </label>
                    <input
                      type="number"
                      min={6}
                      max={144}
                      step={1}
                      value={config.style.fontSize}
                      onChange={(event) =>
                        setConfig((prev) => ({
                          ...prev,
                          style: {
                            ...prev.style,
                            fontSize: Number(event.target.value),
                          },
                        }))
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none transition focus:border-edw-teal"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-edw-navy">
                      Warna (HEX)
                    </label>

                    <div className="flex items-center gap-3">
                      <input
                        type="color"
                        value={
                          /^#[0-9A-Fa-f]{6}$/.test(config.style.color)
                            ? config.style.color
                            : "#64748B"
                        }
                        onChange={(event) =>
                          setConfig((prev) => ({
                            ...prev,
                            style: {
                              ...prev.style,
                              color: event.target.value.toUpperCase(),
                            },
                          }))
                        }
                        aria-label="Pilih warna watermark"
                        className="h-10 w-14 cursor-pointer rounded-lg border border-slate-200 bg-white p-1"
                      />

                      <input
                        type="text"
                        maxLength={7}
                        value={config.style.color}
                        onChange={(event) =>
                          setConfig((prev) => ({
                            ...prev,
                            style: { ...prev.style, color: event.target.value },
                          }))
                        }
                        placeholder="#64748B"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm uppercase outline-none transition focus:border-edw-teal"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <label className="font-semibold text-edw-navy">
                        Opacity
                      </label>
                      <span className="font-medium text-slate-600">
                        {Math.round(config.style.opacity * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={config.style.opacity}
                      onChange={(event) =>
                        setConfig((prev) => ({
                          ...prev,
                          style: {
                            ...prev.style,
                            opacity: Number(event.target.value),
                          },
                        }))
                      }
                      className="mt-2 w-full accent-edw-teal"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <label className="font-semibold text-edw-navy">
                        Rotasi (-180° s/d 180°)
                      </label>
                      <span className="font-medium text-slate-600">
                        {config.style.rotation}°
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={-180}
                        max={180}
                        step={1}
                        value={config.style.rotation}
                        onChange={(event) =>
                          setConfig((prev) => ({
                            ...prev,
                            style: {
                              ...prev.style,
                              rotation: Number(event.target.value),
                            },
                          }))
                        }
                        className="flex-1 accent-edw-teal"
                      />
                      <input
                        type="number"
                        min={-180}
                        max={180}
                        step={1}
                        value={config.style.rotation}
                        onChange={(event) =>
                          setConfig((prev) => ({
                            ...prev,
                            style: {
                              ...prev.style,
                              rotation: Number(event.target.value),
                            },
                          }))
                        }
                        className="w-20 rounded-xl border border-slate-200 px-2.5 py-1.5 text-sm outline-none transition focus:border-edw-teal"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Penerapan Halaman & Opsi */}
              <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Penerapan & Status
                </p>

                <CustomSelect
                  label="Penerapan Halaman"
                  options={pageModeOptions}
                  value={config.pages.mode === "last" ? "last" : "all"}
                  onChange={(value) =>
                    setConfig((prev) => ({
                      ...prev,
                      pages: { mode: value },
                    }))
                  }
                  size="sm"
                />

                <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-edw-navy">
                    <input
                      type="checkbox"
                      checked={config.locked}
                      onChange={(event) =>
                        setConfig((prev) => ({
                          ...prev,
                          locked: event.target.checked,
                        }))
                      }
                      className="size-4 rounded border-slate-300 accent-edw-teal"
                    />
                    Locked (kunci posisi drawing)
                  </label>

                  <label
                    className={`inline-flex items-center gap-2 text-sm ${
                      template?.isDefault
                        ? "cursor-not-allowed text-slate-400"
                        : "cursor-pointer text-edw-navy"
                    }`}
                    title={
                      template?.isDefault
                        ? "Template default tidak dapat dinonaktifkan sebelum default dipindahkan."
                        : undefined
                    }
                  >
                    <input
                      type="checkbox"
                      checked={isActive}
                      disabled={Boolean(template?.isDefault)}
                      onChange={(event) => setIsActive(event.target.checked)}
                      className="size-4 rounded border-slate-300 accent-edw-teal disabled:opacity-50"
                    />
                    Status Aktif
                  </label>

                  {!isEditing && (
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-edw-navy">
                      <input
                        type="checkbox"
                        checked={isDefault}
                        onChange={(event) => setIsDefault(event.target.checked)}
                        className="size-4 rounded border-slate-300 accent-edw-teal"
                      />
                      Jadikan Default
                    </label>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Live simulation preview */}
            <div className="lg:sticky lg:top-0 lg:self-start">
              <WatermarkPreview config={config} />
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-4">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={loading}
              className="rounded-xl bg-edw-teal px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading
                ? "Menyimpan..."
                : isEditing
                  ? "Simpan Perubahan"
                  : "Simpan Template"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
