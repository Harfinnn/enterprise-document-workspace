import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Settings,
  Building2,
  FileText,
  GitBranch,
  ShieldCheck,
  Bell,
  Save,
  RotateCcw,
  RefreshCw,
  AlertCircle,
  Clock3,
  SlidersHorizontal,
} from "lucide-react";

import { toast } from "sonner";

import { getSystemSettings, updateSystemSettings } from "./settings.service";

import type {
  SettingCategory,
  SettingValue,
  SystemSetting,
} from "./settings.types";
import { CustomSelect, type SelectOption } from "../../ui/CustomSelect";

const TIMEZONE_OPTIONS: SelectOption[] = [
  { value: "Asia/Jakarta", label: "WIB - Asia/Jakarta" },
  { value: "Asia/Makassar", label: "WITA - Asia/Makassar" },
  { value: "Asia/Jayapura", label: "WIT - Asia/Jayapura" },
  { value: "UTC", label: "UTC" },
];

const CATEGORY_CONFIG: {
  key: SettingCategory;
  label: string;
  description: string;
  icon: typeof Settings;
}[] = [
  {
    key: "GENERAL",
    label: "General",
    description: "Identitas dan konfigurasi umum aplikasi.",
    icon: Building2,
  },
  {
    key: "DOCUMENT",
    label: "Document",
    description: "Pengaturan dokumen dan batas penyimpanan.",
    icon: FileText,
  },
  {
    key: "VERSION_CONTROL",
    label: "Version Control",
    description: "Pengaturan pengelolaan versi dokumen.",
    icon: GitBranch,
  },
  {
    key: "SECURITY",
    label: "Security",
    description: "Konfigurasi keamanan dan sesi pengguna.",
    icon: ShieldCheck,
  },
  {
    key: "NOTIFICATION",
    label: "Notification",
    description: "Pengaturan notifikasi sistem.",
    icon: Bell,
  },
];

const SETTING_LABELS: Record<string, string> = {
  "app.name": "Nama Aplikasi",
  "app.timezone": "Zona Waktu",
  "app.company_name": "Nama Perusahaan",
  "document.max_file_size_mb": "Maksimal Ukuran File",
  "document.versioning_enabled": "Aktifkan Version Control",
  "security.session_timeout_minutes": "Durasi Sesi",
  "notification.approval_enabled": "Notifikasi Approval",
};

function getSettingLabel(key: string) {
  return SETTING_LABELS[key] ?? key;
}

function getErrorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Terjadi kesalahan. Silakan coba kembali.";
}

function formatCategory(category: SettingCategory) {
  return CATEGORY_CONFIG.find((item) => item.key === category);
}

export default function SystemSettings() {
  const [settings, setSettings] = useState<SystemSetting[]>([]);
  const [draftValues, setDraftValues] = useState<Record<string, SettingValue>>(
    {},
  );

  const [activeCategory, setActiveCategory] =
    useState<SettingCategory>("GENERAL");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pageError, setPageError] = useState("");

  const applySettings = useCallback((response: SystemSetting[]) => {
    setSettings(response);

    const values: Record<string, SettingValue> = {};

    response.forEach((setting) => {
      values[setting.key] = setting.value;
    });

    setDraftValues(values);
  }, []);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setPageError("");

    try {
      const response = await getSystemSettings();
      applySettings(response);
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [applySettings]);

  useEffect(() => {
    let isMounted = true;

    getSystemSettings()
      .then((response) => {
        if (!isMounted) return;

        applySettings(response);
      })
      .catch((error) => {
        if (!isMounted) return;

        setPageError(getErrorMessage(error));
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, [applySettings]);

  const changedSettings = useMemo(() => {
    return settings.filter(
      (setting) =>
        JSON.stringify(draftValues[setting.key]) !==
        JSON.stringify(setting.value),
    );
  }, [settings, draftValues]);

  const categorySettings = useMemo(
    () => settings.filter((item) => item.category === activeCategory),
    [settings, activeCategory],
  );

  const updateDraft = (key: string, value: SettingValue) => {
    setDraftValues((current) => ({
      ...current,
      [key]: value,
    }));
  };

  const handleReset = () => {
    const values: Record<string, SettingValue> = {};

    settings.forEach((setting) => {
      values[setting.key] = setting.value;
    });

    setDraftValues(values);
  };

  const handleSave = async () => {
    if (changedSettings.length === 0) return;

    setSaving(true);
    setPageError("");

    try {
      await updateSystemSettings({
        settings: changedSettings.map((setting) => ({
          key: setting.key,
          value: draftValues[setting.key],
        })),
      });

      await loadSettings();
      toast.success("Pengaturan sistem berhasil disimpan.");
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const renderSettingInput = (setting: SystemSetting) => {
    const value = draftValues[setting.key];

    if (setting.isSensitive) {
      return (
        <p className="text-sm text-slate-400">
          Nilai sensitif tidak ditampilkan.
        </p>
      );
    }

    if (typeof setting.value === "boolean") {
      return (
        <button
          type="button"
          role="switch"
          aria-checked={value === true}
          onClick={() => updateDraft(setting.key, value !== true)}
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${
            value === true ? "bg-edw-teal" : "bg-slate-300"
          }`}
        >
          <span
            className={`inline-block size-5 rounded-full bg-white shadow transition ${
              value === true ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      );
    }

    if (typeof setting.value === "number") {
      return (
        <input
          type="number"
          value={typeof value === "number" ? value : ""}
          onChange={(event) =>
            updateDraft(
              setting.key,
              event.target.value === "" ? null : Number(event.target.value),
            )
          }
          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10 sm:max-w-xs"
        />
      );
    }

    if (setting.key === "app.timezone") {
      return (
        <CustomSelect
          ariaLabel="Timezone aplikasi"
          placeholder="Pilih timezone"
          options={TIMEZONE_OPTIONS}
          value={typeof value === "string" ? value : ""}
          onChange={(nextValue) => updateDraft(setting.key, nextValue)}
          className="sm:max-w-xs"
        />
      );
    }

    return (
      <input
        type="text"
        value={typeof value === "string" ? value : ""}
        onChange={(event) => updateDraft(setting.key, event.target.value)}
        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10 sm:max-w-md"
      />
    );
  };

  const activeConfig = formatCategory(activeCategory);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-medium text-edw-teal">
            <Settings size={16} />
            Administration
          </div>

          <h1 className="mt-1 text-2xl font-bold text-edw-navy">
            System Settings
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            Kelola konfigurasi dan perilaku sistem Enterprise Document
            Workspace.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadSettings()}
          disabled={loading || saving}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {pageError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle size={18} />
            {pageError}
          </div>

          <button
            type="button"
            onClick={() => setPageError("")}
            className="rounded-lg p-1 hover:bg-red-100"
          >
            ×
          </button>
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard
          label="Total Konfigurasi"
          value={settings.length}
          icon={<SlidersHorizontal size={21} />}
          iconClass="bg-slate-100 text-edw-navy"
        />

        <SummaryCard
          label="Perubahan Belum Disimpan"
          value={changedSettings.length}
          icon={<Clock3 size={21} />}
          iconClass="bg-orange-50 text-orange-600"
        />

        <SummaryCard
          label="Kategori Pengaturan"
          value={CATEGORY_CONFIG.length}
          icon={<Settings size={21} />}
          iconClass="bg-edw-cyan/40 text-edw-teal"
        />
      </div>

      {/* Settings Layout */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[250px_minmax(0,1fr)]">
        {/* Category Sidebar */}
        <div className="h-fit rounded-2xl border border-slate-200 bg-white p-3">
          <p className="px-3 pb-3 pt-2 text-xs font-bold uppercase tracking-wider text-slate-400">
            Configuration
          </p>

          <div className="space-y-1">
            {CATEGORY_CONFIG.map((category) => {
              const Icon = category.icon;
              const active = activeCategory === category.key;
              const count = settings.filter(
                (item) => item.category === category.key,
              ).length;

              return (
                <button
                  key={category.key}
                  type="button"
                  onClick={() => setActiveCategory(category.key)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition ${
                    active
                      ? "bg-edw-cyan/30 text-edw-navy"
                      : "text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  <span
                    className={`flex size-9 items-center justify-center rounded-lg ${
                      active
                        ? "bg-white text-edw-teal"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <Icon size={18} />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">
                      {category.label}
                    </span>
                    <span className="text-xs text-slate-400">
                      {count} konfigurasi
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Settings Content */}
        <div className="min-w-0 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
            <div className="flex items-start gap-3">
              {activeConfig && (
                <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-edw-cyan/30 text-edw-teal">
                  <activeConfig.icon size={21} />
                </div>
              )}

              <div>
                <h2 className="text-lg font-bold text-edw-navy">
                  {activeConfig?.label}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {activeConfig?.description}
                </p>
              </div>
            </div>

            <div className="mt-6 divide-y divide-slate-100">
              {loading ? (
                <div className="py-12 text-center text-sm text-slate-500">
                  <RefreshCw
                    size={22}
                    className="mx-auto mb-3 animate-spin text-edw-teal"
                  />
                  Memuat konfigurasi sistem...
                </div>
              ) : categorySettings.length === 0 ? (
                <div className="py-12 text-center">
                  <Settings size={28} className="mx-auto mb-2 text-slate-300" />
                  <p className="text-sm font-medium text-slate-600">
                    Belum ada konfigurasi
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    Tidak ada pengaturan pada kategori ini.
                  </p>
                </div>
              ) : (
                categorySettings.map((setting) => {
                  const changed = changedSettings.some(
                    (item) => item.key === setting.key,
                  );

                  return (
                    <div
                      key={setting.key}
                      className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 sm:max-w-[48%]">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-edw-navy">
                            {getSettingLabel(setting.key)}
                          </h3>

                          {changed && (
                            <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[10px] font-semibold text-orange-600">
                              Belum disimpan
                            </span>
                          )}
                        </div>

                        <p className="mt-1 text-xs leading-relaxed text-slate-500">
                          {setting.description || setting.key}
                        </p>

                        <p className="mt-1 text-[10px] text-slate-400">
                          {setting.key}
                        </p>
                      </div>

                      <div className="flex items-center sm:min-w-[45%] sm:justify-end">
                        {renderSettingInput(setting)}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Save Actions */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">
              {changedSettings.length > 0
                ? `${changedSettings.length} perubahan menunggu untuk disimpan.`
                : "Semua konfigurasi sudah tersimpan."}
            </p>

            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <button
                type="button"
                onClick={handleReset}
                disabled={changedSettings.length === 0 || saving}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw size={16} />
                Batalkan Perubahan
              </button>

              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={changedSettings.length === 0 || saving || loading}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-edw-teal px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-navy disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? (
                  <RefreshCw size={16} className="animate-spin" />
                ) : (
                  <Save size={16} />
                )}
                {saving ? "Menyimpan..." : "Simpan Pengaturan"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  icon,
  iconClass,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  iconClass: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-bold text-edw-navy">{value}</p>
        </div>

        <div
          className={`flex size-11 items-center justify-center rounded-xl ${iconClass}`}
        >
          {icon}
        </div>
      </div>
    </div>
  );
}
