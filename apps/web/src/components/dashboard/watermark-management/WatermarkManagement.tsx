import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Stamp,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { useFeedback } from "../../feedback/FeedbackProvider";
import {
  createWatermarkTemplate,
  deleteWatermarkTemplate,
  getWatermarkTemplates,
  setDefaultWatermarkTemplate,
  updateWatermarkTemplate,
} from "./watermark.service";
import WatermarkTemplateFormModal from "./WatermarkTemplateFormModal";
import type {
  CreateWatermarkTemplatePayload,
  UpdateWatermarkTemplatePayload,
  WatermarkTemplate,
} from "./watermark.types";

interface WatermarkManagementProps {
  permissions: string[];
}

function getErrorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Terjadi kesalahan. Silakan coba kembali.";
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatPageModeLabel(mode: string | undefined) {
  if (mode === "all") return "Seluruh Halaman";
  if (mode === "last") return "Halaman Terakhir";
  if (mode === "selected") return "Halaman Terpilih";
  return "-";
}

export default function WatermarkManagement({
  permissions,
}: WatermarkManagementProps) {
  const { confirm } = useFeedback();

  const canRead = permissions.includes("watermark.template.read");
  const canCreate = permissions.includes("watermark.template.create");
  const canUpdate = permissions.includes("watermark.template.update");
  const canDelete = permissions.includes("watermark.template.delete");
  const canSetDefault = permissions.includes("watermark.template.set_default");

  const [templates, setTemplates] = useState<WatermarkTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [pageError, setPageError] = useState("");
  const [search, setSearch] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedTemplate, setSelectedTemplate] =
    useState<WatermarkTemplate | null>(null);
  const [formError, setFormError] = useState("");

  const requestId = useRef(0);

  const loadTemplates = useCallback(async () => {
    if (!canRead) {
      setLoading(false);
      return;
    }

    const currentRequest = ++requestId.current;
    setLoading(true);
    setPageError("");

    try {
      const response = await getWatermarkTemplates();
      if (currentRequest !== requestId.current) return;
      setTemplates(response.data);
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      setPageError(getErrorMessage(error));
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
      }
    }
  }, [canRead]);

  useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  const filteredTemplates = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return templates;
    return templates.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        (item.description ?? "").toLowerCase().includes(query) ||
        (item.config?.content?.text ?? "").toLowerCase().includes(query),
    );
  }, [templates, search]);

  const summary = useMemo(() => {
    const total = templates.length;
    const active = templates.filter((item) => item.isActive).length;
    const defaultTemplate = templates.find((item) => item.isDefault);
    return {
      total,
      active,
      defaultName: defaultTemplate?.name ?? "Belum ditetapkan",
    };
  }, [templates]);

  const openCreateModal = () => {
    setSelectedTemplate(null);
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (template: WatermarkTemplate) => {
    setSelectedTemplate(template);
    setFormError("");
    setModalOpen(true);
  };

  const handleCreate = async (payload: CreateWatermarkTemplatePayload) => {
    setActionLoading(true);
    setFormError("");
    try {
      await createWatermarkTemplate(payload);
      toast.success("Template watermark berhasil ditambahkan.");
      setModalOpen(false);
      setSelectedTemplate(null);
      await loadTemplates();
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdate = async (
    id: string,
    payload: UpdateWatermarkTemplatePayload,
  ) => {
    setActionLoading(true);
    setFormError("");
    try {
      await updateWatermarkTemplate(id, payload);
      toast.success("Template watermark berhasil diperbarui.");
      setModalOpen(false);
      setSelectedTemplate(null);
      await loadTemplates();
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  const handleSetDefault = async (template: WatermarkTemplate) => {
    const result = await confirm({
      title: "Jadikan Template Default?",
      description: `Template "${template.name}" akan digunakan sebagai watermark default untuk dokumen yang selesai ditandatangani berikutnya.`,
      confirmLabel: "Jadikan Default",
      cancelLabel: "Batal",
      variant: "default",
    });

    if (!result.confirmed) return;

    setActionLoading(true);
    try {
      await setDefaultWatermarkTemplate(template.id);
      toast.success(`"${template.name}" ditetapkan sebagai template default.`);
      await loadTemplates();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDelete = async (template: WatermarkTemplate) => {
    const result = await confirm({
      title: "Hapus Template Watermark?",
      description: `Template "${template.name}" akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`,
      confirmLabel: "Hapus",
      cancelLabel: "Batal",
      variant: "danger",
    });

    if (!result.confirmed) return;

    setActionLoading(true);
    try {
      await deleteWatermarkTemplate(template.id);
      toast.success("Template watermark berhasil dihapus.");
      await loadTemplates();
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  if (!canRead) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-red-50 text-red-500">
          <AlertCircle size={22} />
        </div>
        <h2 className="mt-4 text-lg font-bold text-edw-navy">Akses Ditolak</h2>
        <p className="mt-1 text-sm text-slate-500">
          Anda tidak memiliki izin untuk melihat Master Watermark Management.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-edw-teal">
            Master Configuration
          </p>
          <h1 className="mt-1 text-2xl font-bold text-edw-navy">
            Master Watermark Management
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Kelola template watermark yang diterapkan saat dokumen final DOCX
            diunduh. Dokumen asli tetap immutable.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadTemplates()}
            disabled={loading || actionLoading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            Muat Ulang
          </button>

          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              disabled={actionLoading}
              className="inline-flex items-center gap-2 rounded-xl bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:opacity-50"
            >
              <Plus size={16} />
              Tambah Template
            </button>
          )}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">Total Template</p>
            <div className="flex size-10 items-center justify-center rounded-xl bg-edw-cyan/40 text-edw-teal">
              <Stamp size={19} />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-edw-navy">
            {summary.total}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">Template Aktif</p>
            <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 size={19} />
            </div>
          </div>
          <p className="mt-3 text-2xl font-bold text-edw-navy">
            {summary.active}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-500">
              Template Default
            </p>
            <div className="flex size-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Star size={19} />
            </div>
          </div>
          <p className="mt-3 truncate text-base font-bold text-edw-navy">
            {summary.defaultName}
          </p>
        </div>
      </div>

      {/* Error Banner */}
      {pageError && (
        <div className="flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <AlertCircle size={18} className="shrink-0" />
            <span>{pageError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadTemplates()}
            className="self-start rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 sm:self-auto"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Table Card */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {/* Search Toolbar */}
        <div className="border-b border-slate-100 p-4">
          <div className="relative max-w-md">
            <Search
              size={17}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nama, deskripsi, atau teks watermark..."
              className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-edw-teal"
            />
          </div>
        </div>

        {/* Table Content */}
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 text-slate-500">
            <RefreshCw size={24} className="animate-spin text-edw-teal" />
            <p className="text-sm">Memuat daftar template watermark...</p>
          </div>
        ) : filteredTemplates.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl bg-slate-100 text-slate-400">
              <Stamp size={22} />
            </div>
            <h3 className="mt-4 text-sm font-semibold text-edw-navy">
              {search.trim()
                ? "Template tidak ditemukan"
                : "Belum ada template watermark"}
            </h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              {search.trim()
                ? "Coba ubah kata kunci pencarian untuk menemukan template."
                : canCreate
                  ? "Tambahkan template watermark pertama untuk digunakan saat dokumen selesai ditandatangani."
                  : "Belum ada template watermark yang tersedia."}
            </p>
            {!search.trim() && canCreate && (
              <button
                type="button"
                onClick={openCreateModal}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-edw-teal px-4 py-2 text-xs font-semibold text-white transition hover:bg-edw-teal/90"
              >
                <Plus size={14} />
                Tambah Template
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3.5">Template</th>
                  <th className="px-5 py-3.5">Versi</th>
                  <th className="px-5 py-3.5">Halaman</th>
                  <th className="px-5 py-3.5">Status</th>
                  <th className="px-5 py-3.5">Diperbarui</th>
                  {(canSetDefault || canUpdate || canDelete) && (
                    <th className="px-5 py-3.5 text-right">Aksi</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTemplates.map((template) => {
                  const snapshotCount = template._count?.snapshots ?? 0;
                  const canDeleteRow = !template.isDefault && snapshotCount === 0;
                  const deleteTooltip = template.isDefault
                    ? "Template default tidak dapat dihapus."
                    : snapshotCount > 0
                      ? `Template sudah digunakan pada ${snapshotCount} dokumen.`
                      : "Hapus template";

                  const canSetDefaultRow = !template.isDefault && template.isActive;
                  const setDefaultTooltip = template.isDefault
                    ? "Sudah menjadi template default"
                    : !template.isActive
                      ? "Template nonaktif tidak dapat dijadikan default"
                      : "Jadikan default";

                  return (
                    <tr
                      key={template.id}
                      className="transition hover:bg-slate-50/60"
                    >
                      <td className="px-5 py-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-edw-navy">
                            {template.name}
                          </span>
                          {template.isDefault && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                              <Star size={11} className="fill-amber-500 text-amber-500" />
                              Default
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">
                          {template.description || "Tanpa deskripsi"}
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-semibold text-slate-700">
                          v{template.version}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-600">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-1 font-medium ${
                            template.config?.pages?.mode === "selected"
                              ? "bg-amber-50 text-amber-700"
                              : "bg-edw-cyan/30 text-edw-navy"
                          }`}
                        >
                          {formatPageModeLabel(template.config?.pages?.mode)}
                        </span>
                      </td>
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                            template.isActive
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          {template.isActive ? "Aktif" : "Nonaktif"}
                        </span>
                      </td>
                      <td className="px-5 py-4 text-xs text-slate-500">
                        <div>{formatDateTime(template.updatedAt)}</div>
                        {template.updatedBy?.fullName && (
                          <div className="mt-0.5 text-[11px] text-slate-400">
                            oleh {template.updatedBy.fullName}
                          </div>
                        )}
                      </td>
                      {(canSetDefault || canUpdate || canDelete) && (
                        <td className="px-5 py-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {canSetDefault && !template.isDefault && (
                              <button
                                type="button"
                                onClick={() => void handleSetDefault(template)}
                                disabled={actionLoading || !canSetDefaultRow}
                                title={setDefaultTooltip}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <Star size={13} />
                                Set Default
                              </button>
                            )}

                            {canUpdate && (
                              <button
                                type="button"
                                onClick={() => openEditModal(template)}
                                disabled={actionLoading}
                                title="Edit template"
                                className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:border-edw-teal hover:bg-edw-cyan/20 hover:text-edw-teal disabled:opacity-45"
                              >
                                <Pencil size={15} />
                              </button>
                            )}

                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDelete(template)}
                                disabled={actionLoading || !canDeleteRow}
                                title={deleteTooltip}
                                className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Trash2 size={15} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <WatermarkTemplateFormModal
          template={selectedTemplate}
          loading={actionLoading}
          error={formError}
          onClose={() => {
            setModalOpen(false);
            setSelectedTemplate(null);
            setFormError("");
          }}
          onCreate={(payload) => void handleCreate(payload)}
          onUpdate={(id, payload) => void handleUpdate(id, payload)}
        />
      )}
    </div>
  );
}
