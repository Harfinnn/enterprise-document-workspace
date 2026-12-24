import { useCallback, useEffect, useState } from "react";
import {
  History,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  FileText,
  CalendarDays,
  Users,
  Eye,
  Clock3,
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

const signerStatusLabel: Record<string, string> = {
  PENDING: "Menunggu",
  APPROVED: "Ditandatangani",
  REJECTED: "Ditolak",
  CANCELLED: "Dibatalkan",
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

  const handlePageChange = (nextPage: number) => {
    if (nextPage < 1 || nextPage > totalPages || nextPage === page) {
      return;
    }

    setLoading(true);
    setError("");
    void loadHistory(nextPage);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2">
            <History size={19} className="text-edw-teal" />

            <h2 className="text-lg font-semibold text-edw-navy">
              Signature History
            </h2>
          </div>

          <p className="mt-1 text-sm text-slate-500">
            Riwayat pengajuan dan aktivitas tanda tangan dokumen.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setError("");
            void loadHistory(page);
          }}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {/* Summary */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-teal-50">
            <FileText size={19} className="text-edw-teal" />
          </div>

          <div>
            <p className="text-xs font-medium text-slate-500">Total Riwayat</p>

            <p className="text-xl font-bold text-edw-navy">{total}</p>
          </div>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-red-700">{error}</p>

          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setError("");
              void loadHistory(page);
            }}
            className="text-sm font-semibold text-red-700 hover:underline"
          >
            Coba lagi
          </button>
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <RefreshCw size={24} className="mx-auto animate-spin text-edw-teal" />

          <p className="mt-3 text-sm text-slate-500">
            Memuat riwayat tanda tangan...
          </p>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && history.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-slate-100">
            <History size={25} className="text-slate-400" />
          </div>

          <h3 className="mt-4 font-semibold text-edw-navy">
            Belum Ada Riwayat
          </h3>

          <p className="mt-1 text-sm text-slate-500">
            Riwayat pengajuan dan aktivitas tanda tangan akan muncul di sini.
          </p>
        </div>
      )}

      {/* History List */}
      {!loading && !error && history.length > 0 && (
        <div className="space-y-3">
          {history.map((item) => {
            const status = getStatusConfig(item.status);

            return (
              <article
                key={item.id}
                className="rounded-xl border border-slate-200 bg-white p-4 transition hover:border-teal-200 hover:shadow-sm sm:p-5"
              >
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-edw-navy">
                        {item.requestNumber}
                      </span>

                      <span
                        className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${status.className}`}
                      >
                        {status.label}
                      </span>
                    </div>

                    <h3 className="mt-3 break-words font-semibold text-slate-800">
                      {item.document.title}
                    </h3>

                    <p className="mt-1 text-xs text-slate-500">
                      {item.document.documentNumber}
                      <span className="mx-2">•</span>
                      Versi {getVersionLabel(item)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenDetail(item.id)}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-edw-teal/30 px-3 py-2 text-sm font-medium text-edw-teal transition hover:bg-teal-50"
                  >
                    <Eye size={15} />
                    Detail
                  </button>
                </div>

                <div className="my-4 border-t border-slate-100" />

                <div className="grid gap-4 sm:grid-cols-2">
                  {/* Requester */}
                  <div>
                    <div className="mb-1 flex items-center gap-2 text-xs font-medium text-slate-400">
                      <Users size={14} />
                      Pemohon
                    </div>

                    <p className="text-sm font-medium text-slate-700">
                      {item.requester.fullName}
                    </p>

                    {item.requester.employeeNo && (
                      <p className="mt-0.5 text-xs text-slate-400">
                        {item.requester.employeeNo}
                      </p>
                    )}
                  </div>

                  {/* Submission Date */}
                  <div>
                    <div className="mb-1 flex items-center gap-2 text-xs font-medium text-slate-400">
                      <CalendarDays size={14} />
                      Tanggal Pengajuan
                    </div>

                    <p className="text-sm text-slate-700">
                      {formatDate(item.submittedAt)}
                    </p>
                  </div>
                </div>

                {/* Recommended Signatories */}
                <div className="mt-4 rounded-lg border border-blue-100 bg-blue-50/50 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-700">
                      Rekomendasi Calon Penanda Tangan
                    </p>

                    <span className="text-xs text-slate-400">
                      {item.proposedSigners.length} orang
                    </span>
                  </div>

                  {item.proposedSigners.length > 0 ? (
                    <div className="space-y-2">
                      {item.proposedSigners.map((proposed) => (
                        <div
                          key={proposed.id}
                          className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <span className="text-sm text-slate-700">
                            {proposed.signer.fullName}
                          </span>

                          <span className="text-xs text-blue-600">
                            Rekomendasi Pemohon
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Pemohon tidak memberikan rekomendasi penanda tangan.
                    </p>
                  )}
                </div>

                {/* Final Signatories */}
                <div className="mt-3 rounded-lg bg-slate-50 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-600">
                      Signatory Final
                    </p>

                    <span className="text-xs text-slate-400">
                      {item.signers.length} orang
                    </span>
                  </div>

                  {item.signers.length > 0 ? (
                    <div className="space-y-2">
                      {item.signers.map((signer) => (
                        <div
                          key={signer.id}
                          className="flex flex-col justify-between gap-1 sm:flex-row sm:items-center"
                        >
                          <span className="text-sm text-slate-700">
                            {signer.signer.fullName}
                          </span>

                          <span className="text-xs text-slate-500">
                            {signerStatusLabel[signer.status] ?? signer.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      Belum ada signatory final yang ditetapkan oleh Document
                      Control.
                    </p>
                  )}
                </div>

                {/* Completion Date */}
                {item.completedAt && (
                  <div className="mt-3 flex items-center gap-2 text-xs text-emerald-700">
                    <Clock3 size={14} />
                    Selesai pada {formatDate(item.completedAt)}
                  </div>
                )}

                {/* Request Note */}
                {item.requestNote && (
                  <div className="mt-3">
                    <p className="text-xs font-medium text-slate-400">
                      Catatan Pengajuan
                    </p>

                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">
                      {item.requestNote}
                    </p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {!loading && !error && history.length > 0 && (
        <div className="flex flex-col justify-between gap-3 border-t border-slate-200 pt-4 sm:flex-row sm:items-center">
          <p className="text-sm text-slate-500">
            Menampilkan {history.length} dari {total} riwayat
          </p>

          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <button
              type="button"
              onClick={() => handlePageChange(page - 1)}
              disabled={page <= 1 || loading}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft size={16} />
              Sebelumnya
            </button>

            <span className="text-sm font-medium text-slate-600">
              {page} / {Math.max(totalPages, 1)}
            </span>

            <button
              type="button"
              onClick={() => handlePageChange(page + 1)}
              disabled={page >= totalPages || loading}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Berikutnya
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
