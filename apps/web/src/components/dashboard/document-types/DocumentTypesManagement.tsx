import { useCallback, useEffect, useRef, useState } from "react";
import {
  FileText,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
  Pencil,
  Power,
  Workflow,
  X,
  AlertCircle,
} from "lucide-react";

import {
  getDocumentTypes,
  createDocumentType,
  updateDocumentType,
  updateDocumentTypeStatus,
} from "./document-types.service";

import type {
  ManagedDocumentType,
  DocumentTypeStatus,
  CreateDocumentTypePayload,
} from "./document-types.types";

import DocumentTypeFormModal from "./DocumentTypeFormModal";

const LIMIT = 10;

function getErrorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : "Terjadi kesalahan. Silakan coba kembali.";
}

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function DocumentTypesManagement() {
  const [documentTypes, setDocumentTypes] = useState<ManagedDocumentType[]>([]);

  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [status, setStatus] = useState<DocumentTypeStatus>("ALL");

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalFiltered, setTotalFiltered] = useState(0);

  const [summary, setSummary] = useState({
    total: 0,
    active: 0,
    inactive: 0,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedDocumentType, setSelectedDocumentType] =
    useState<ManagedDocumentType | null>(null);

  const [formError, setFormError] = useState("");
  const [pageError, setPageError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const [statusTarget, setStatusTarget] = useState<ManagedDocumentType | null>(
    null,
  );

  const requestId = useRef(0);

  const loadDocumentTypes = useCallback(async () => {
    const currentRequest = ++requestId.current;

    setLoading(true);
    setPageError("");

    try {
      const response = await getDocumentTypes(
        page,
        LIMIT,
        debouncedSearch,
        status === "ALL" ? undefined : status,
      );

      if (currentRequest !== requestId.current) return;

      setDocumentTypes(response.data);
      setTotalPages(response.meta.totalPages || 1);
      setTotalFiltered(response.meta.total);
      setSummary(response.summary);
    } catch (error) {
      if (currentRequest !== requestId.current) return;
      setPageError(getErrorMessage(error));
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
      }
    }
  }, [page, debouncedSearch, status]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);

    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let isMounted = true;

    const fetchData = async () => {
      const currentRequest = ++requestId.current;

      setLoading(true);
      setPageError("");

      try {
        const response = await getDocumentTypes(
          page,
          LIMIT,
          debouncedSearch,
          status === "ALL" ? undefined : status,
        );

        if (!isMounted || currentRequest !== requestId.current) return;

        setDocumentTypes(response.data);
        setTotalPages(response.meta.totalPages || 1);
        setTotalFiltered(response.meta.total);
        setSummary(response.summary);
      } catch (error) {
        if (!isMounted || currentRequest !== requestId.current) return;
        setPageError(getErrorMessage(error));
      } finally {
        if (isMounted && currentRequest === requestId.current) {
          setLoading(false);
        }
      }
    };

    fetchData();

    return () => {
      isMounted = false;
    };
  }, [page, debouncedSearch, status]);

  const showSuccess = (message: string) => {
    setSuccessMessage(message);
    setTimeout(() => setSuccessMessage(""), 3000);
  };

  const openCreateModal = () => {
    setSelectedDocumentType(null);
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (item: ManagedDocumentType) => {
    setSelectedDocumentType(item);
    setFormError("");
    setModalOpen(true);
  };

  const handleSubmit = async (payload: CreateDocumentTypePayload) => {
    setActionLoading(true);
    setFormError("");

    try {
      if (selectedDocumentType) {
        await updateDocumentType(selectedDocumentType.id, payload);
        showSuccess("Tipe dokumen berhasil diperbarui.");
      } else {
        await createDocumentType(payload);
        showSuccess("Tipe dokumen berhasil ditambahkan.");
      }

      setModalOpen(false);
      setSelectedDocumentType(null);

      if (page === 1) {
        await loadDocumentTypes();
      } else {
        setPage(1);
      }
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setActionLoading(false);
    }
  };

  const handleStatusChange = async () => {
    if (!statusTarget) return;

    setActionLoading(true);

    try {
      const nextStatus = !statusTarget.isActive;

      await updateDocumentTypeStatus(statusTarget.id, nextStatus);

      showSuccess(
        nextStatus
          ? "Tipe dokumen berhasil diaktifkan."
          : "Tipe dokumen berhasil dinonaktifkan.",
      );

      setStatusTarget(null);
      await loadDocumentTypes();
    } catch (error) {
      setPageError(getErrorMessage(error));
      setStatusTarget(null);
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-medium text-edw-teal">Document Control</p>

          <h1 className="mt-1 text-2xl font-bold text-edw-navy">
            Document Types
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            Kelola master tipe dokumen yang digunakan dalam sistem EDW.
          </p>
        </div>

        <button
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-navy"
        >
          <Plus size={18} />
          Tambah Tipe Dokumen
        </button>
      </div>

      {/* Feedback */}
      {successMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          <CheckCircle2 size={18} />
          {successMessage}
        </div>
      )}

      {pageError && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <div className="flex items-center gap-2">
            <AlertCircle size={18} />
            {pageError}
          </div>

          <button onClick={() => setPageError("")}>
            <X size={18} />
          </button>
        </div>
      )}

      {/* Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <SummaryCard
          title="Total Tipe Dokumen"
          value={summary.total}
          icon={<FileText size={21} />}
          iconClass="bg-slate-100 text-edw-navy"
        />

        <SummaryCard
          title="Tipe Dokumen Aktif"
          value={summary.active}
          icon={<CheckCircle2 size={21} />}
          iconClass="bg-emerald-50 text-emerald-600"
        />

        <SummaryCard
          title="Tipe Dokumen Nonaktif"
          value={summary.inactive}
          icon={<Power size={21} />}
          iconClass="bg-orange-50 text-orange-600"
        />
      </div>

      {/* Main Content */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {/* Toolbar */}
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="font-semibold text-edw-navy">Daftar Tipe Dokumen</h2>

            <p className="mt-1 text-xs text-slate-500">
              {totalFiltered} tipe dokumen ditemukan
            </p>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative">
              <Search
                size={17}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />

              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari kode atau nama..."
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-edw-teal sm:w-64"
              />
            </div>

            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as DocumentTypeStatus);
                setPage(1);
              }}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
            >
              <option value="ALL">Semua Status</option>
              <option value="ACTIVE">Aktif</option>
              <option value="INACTIVE">Nonaktif</option>
            </select>

            <button
              onClick={loadDocumentTypes}
              disabled={loading}
              title="Refresh data"
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-3 py-2.5 text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw size={17} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-4 font-semibold">Tipe Dokumen</th>
                <th className="px-5 py-4 font-semibold">Dokumen</th>
                <th className="px-5 py-4 font-semibold">Workflow</th>
                <th className="px-5 py-4 font-semibold">Status</th>
                <th className="px-5 py-4 font-semibold">Dibuat</th>
                <th className="px-5 py-4 text-right font-semibold">Aksi</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-12 text-center text-sm text-slate-500"
                  >
                    Memuat data tipe dokumen...
                  </td>
                </tr>
              ) : documentTypes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center">
                    <FileText
                      className="mx-auto mb-2 text-slate-300"
                      size={30}
                    />

                    <p className="text-sm font-medium text-slate-600">
                      Tidak ada tipe dokumen ditemukan
                    </p>

                    <p className="mt-1 text-xs text-slate-400">
                      Coba ubah kata kunci atau filter status.
                    </p>
                  </td>
                </tr>
              ) : (
                documentTypes.map((item) => (
                  <tr key={item.id} className="transition hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <p className="font-semibold text-edw-navy">{item.name}</p>

                      <p className="mt-1 text-xs text-slate-500">
                        Kode: {item.code}
                      </p>

                      {item.description && (
                        <p className="mt-1 max-w-sm text-xs text-slate-400">
                          {item.description}
                        </p>
                      )}
                    </td>

                    <td className="px-5 py-4">
                      <span className="inline-flex items-center gap-2 text-sm text-slate-600">
                        <FileText size={16} className="text-slate-400" />
                        {item._count.documents}
                      </span>
                    </td>

                    <td className="px-5 py-4">
                      <span className="inline-flex items-center gap-2 text-sm text-slate-600">
                        <Workflow size={16} className="text-slate-400" />
                        {item._count.workflows}
                      </span>
                    </td>

                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                          item.isActive
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {item.isActive ? "Aktif" : "Nonaktif"}
                      </span>
                    </td>

                    <td className="px-5 py-4 text-sm text-slate-500">
                      {formatDate(item.createdAt)}
                    </td>

                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => openEditModal(item)}
                          title="Edit tipe dokumen"
                          className="rounded-lg p-2 text-slate-500 transition hover:bg-edw-cyan/40 hover:text-edw-teal"
                        >
                          <Pencil size={17} />
                        </button>

                        <button
                          onClick={() => setStatusTarget(item)}
                          title={
                            item.isActive
                              ? "Nonaktifkan tipe dokumen"
                              : "Aktifkan tipe dokumen"
                          }
                          className={`rounded-lg p-2 transition ${
                            item.isActive
                              ? "text-orange-500 hover:bg-orange-50"
                              : "text-emerald-600 hover:bg-emerald-50"
                          }`}
                        >
                          <Power size={17} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Halaman {page} dari {totalPages}
          </p>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1 || loading}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft size={15} />
              Sebelumnya
            </button>

            <button
              onClick={() =>
                setPage((current) => Math.min(totalPages, current + 1))
              }
              disabled={page >= totalPages || loading}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Selanjutnya
              <ChevronRight size={15} />
            </button>
          </div>
        </div>
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <DocumentTypeFormModal
          key={selectedDocumentType?.id ?? "create"}
          documentType={selectedDocumentType}
          loading={actionLoading}
          error={formError}
          onClose={() => {
            if (!actionLoading) {
              setModalOpen(false);
              setSelectedDocumentType(null);
            }
          }}
          onSubmit={handleSubmit}
        />
      )}

      {/* Status Confirmation Modal */}
      {statusTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex size-11 items-center justify-center rounded-xl bg-orange-50 text-orange-600">
                <Power size={21} />
              </div>

              <button
                onClick={() => setStatusTarget(null)}
                disabled={actionLoading}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"
              >
                <X size={19} />
              </button>
            </div>

            <h3 className="text-lg font-bold text-edw-navy">
              {statusTarget.isActive
                ? "Nonaktifkan Tipe Dokumen?"
                : "Aktifkan Tipe Dokumen?"}
            </h3>

            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Apakah Anda yakin ingin{" "}
              {statusTarget.isActive ? "menonaktifkan" : "mengaktifkan"} tipe
              dokumen{" "}
              <strong className="text-edw-navy">{statusTarget.name}</strong>?
            </p>

            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setStatusTarget(null)}
                disabled={actionLoading}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>

              <button
                onClick={handleStatusChange}
                disabled={actionLoading}
                className="rounded-xl bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-navy disabled:opacity-50"
              >
                {actionLoading ? "Memproses..." : "Ya, Lanjutkan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SummaryCard({
  title,
  value,
  icon,
  iconClass,
}: {
  title: string;
  value: number;
  icon: React.ReactNode;
  iconClass: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm text-slate-500">{title}</p>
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
