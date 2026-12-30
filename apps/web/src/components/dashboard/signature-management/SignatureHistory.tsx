import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Eye,
  FileText,
  RefreshCw,
} from "lucide-react";

import { SignatureRequestService } from "../../../services/signature/signature.service";

import type {
  SignatureHistoryListItem,
  SignatureHistoryListResponse,
} from "./signature.types";

interface SignatureHistoryProps {
  onOpenDetail: (requestId: string) => void;
}

const PAGE_SIZE = 10;

const statusConfig: Record<string, { label: string; className: string }> = {
  SUBMITTED: {
    label: "Diajukan",
    className: "bg-blue-50 text-blue-700 ring-blue-200",
  },
  UNDER_REVIEW: {
    label: "Dalam Review",
    className: "bg-amber-50 text-amber-700 ring-amber-200",
  },
  NEEDS_CORRECTION: {
    label: "Perlu Revisi",
    className: "bg-orange-50 text-orange-700 ring-orange-200",
  },
  APPROVED_FOR_SIGNATURE: {
    label: "Menunggu Tanda Tangan",
    className: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  },
  IN_SIGNATURE: {
    label: "Dalam Proses Tanda Tangan",
    className: "bg-violet-50 text-violet-700 ring-violet-200",
  },
  COMPLETED: {
    label: "Selesai",
    className: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  },
  FINALIZING: {
    label: "Finalisasi Dokumen",
    className: "bg-cyan-50 text-cyan-700 ring-cyan-200",
  },
  FINALIZATION_FAILED: {
    label: "Finalisasi Gagal",
    className: "bg-red-50 text-red-700 ring-red-200",
  },
  REJECTED: {
    label: "Ditolak",
    className: "bg-red-50 text-red-700 ring-red-200",
  },
  CANCELLED: {
    label: "Dibatalkan",
    className: "bg-slate-100 text-slate-600 ring-slate-200",
  },
};

function formatDate(value: string | null) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "-";

  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function getStatusConfig(status: string) {
  return (
    statusConfig[status] ?? {
      label: status,
      className: "bg-slate-100 text-slate-600 ring-slate-200",
    }
  );
}

function getVersionLabel(item: SignatureHistoryListItem) {
  return `v${item.documentMajorVersion}.${item.documentMinorVersion}`;
}

export default function SignatureHistory({
  onOpenDetail,
}: SignatureHistoryProps) {
  const [history, setHistory] = useState<SignatureHistoryListItem[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadHistory = useCallback(async (targetPage: number) => {
    try {
      const response = (await SignatureRequestService.getHistoryList({
        page: targetPage,
        limit: PAGE_SIZE,
      })) as SignatureHistoryListResponse;

      setHistory(response.data ?? []);
      setPage(response.meta?.page ?? targetPage);
      setTotal(response.meta?.total ?? 0);
      setTotalPages(response.meta?.totalPages ?? 0);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memuat riwayat tanda tangan.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      void loadHistory(1);
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadHistory]);

  const handleRefresh = () => {
    setLoading(true);
    setError("");
    void loadHistory(page);
  };

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage > totalPages || nextPage === page) {
      return;
    }

    setLoading(true);
    setError("");
    void loadHistory(nextPage);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">

      {/* Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Total Riwayat</p>
          <p className="mt-2 text-2xl font-bold text-edw-navy">{total}</p>
        </div>
      </section>

      {/* List Container */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        {error && (
          <div
            role="alert"
            className="m-4 flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-center gap-2 text-sm text-red-700">
              <AlertCircle size={17} className="shrink-0" />
              <p>{error}</p>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              className="w-fit text-sm font-semibold text-red-700 hover:underline"
            >
              Coba lagi
            </button>
          </div>
        )}

        {loading ? (
          <div className="p-10 text-center">
            <RefreshCw
              size={22}
              className="mx-auto animate-spin text-edw-teal"
            />
            <p className="mt-3 text-sm text-slate-500">
              Memuat riwayat tanda tangan…
            </p>
          </div>
        ) : !error && history.length === 0 ? (
          <div className="p-12 text-center">
            <FileText size={30} className="mx-auto text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-edw-navy">
              Belum Ada Riwayat
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Riwayat pengajuan dan aktivitas tanda tangan akan muncul di sini.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {history.map((item) => {
              const status = getStatusConfig(item.status);

              return (
                <article
                  key={item.id}
                  className="flex flex-col gap-4 p-5 transition hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-teal-50 px-2 py-1 text-xs font-semibold text-edw-teal">
                        {item.requestNumber}
                      </span>

                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${status.className}`}
                      >
                        {status.label}
                      </span>
                    </div>

                    <h2 className="mt-2 truncate text-base font-bold text-edw-navy">
                      {item.document.title}
                    </h2>

                    <p className="mt-1 text-xs text-slate-500">
                      {item.document.documentNumber} · {getVersionLabel(item)} ·
                      Diajukan oleh {item.requester.fullName}
                    </p>

                    <p className="mt-2 inline-flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <Clock3 size={14} className="shrink-0" />
                      <span>{formatDate(item.submittedAt)}</span>
                      {item.completedAt && (
                        <>
                          <span>·</span>
                          <span className="text-emerald-700">
                            Selesai {formatDate(item.completedAt)}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenDetail(item.id)}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-edw-navy px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal"
                  >
                    <Eye size={15} />
                    Lihat detail
                  </button>
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        <footer className="flex items-center justify-between border-t border-slate-100 px-4 py-3">
          <p className="text-xs text-slate-500">
            {total > 0
              ? `Menampilkan ${history.length} dari ${total} riwayat`
              : "0 riwayat"}
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Halaman sebelumnya"
              disabled={page <= 1 || loading}
              onClick={() => handlePageChange(page - 1)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft size={16} />
            </button>

            <span className="text-xs text-slate-500">
              {page} / {Math.max(totalPages, 1)}
            </span>

            <button
              type="button"
              aria-label="Halaman berikutnya"
              disabled={loading || page >= totalPages}
              onClick={() => handlePageChange(page + 1)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
