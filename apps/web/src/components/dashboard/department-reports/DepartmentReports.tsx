
import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Clock3,
  FileText,
  RefreshCw,
  XCircle,
  RotateCcw,
  Loader2,
  Building2,
} from "lucide-react";
import { apiFetch } from "../../../services/api";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

interface DepartmentReportDocument {
  id: string;
  documentNumber: string;
  title: string;
  status: string;
  updatedAt: string;
  documentType?: {
    name: string;
  };
  owner?: {
    fullName: string;
  };
}

interface DepartmentReportsData {
  department: {
    id: string;
    code: string;
    name: string;
  };
  overview: {
    totalDocuments: number;
    activeDocuments: number;
    obsoleteDocuments: number;
  };
  documents: {
    byStatus: {
      status: string;
      total: number;
    }[];
  };
  approvals: {
    total: number;
    inProgress: number;
    approved: number;
    rejected: number;
    returned: number;
    cancelled: number;
  };
  recentDocuments: DepartmentReportDocument[];
}

const numberFormat = new Intl.NumberFormat("id-ID");

const formatNumber = (value: number) => numberFormat.format(value);

const formatDate = (value: string) =>
  new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));

const DOCUMENT_STATUS: Record<
  string,
  { label: string; color: string }
> = {
  DRAFT: { label: "Draft", color: "bg-slate-100 text-slate-600" },
  IN_REVIEW: {
    label: "Dalam Review",
    color: "bg-amber-100 text-amber-700",
  },
  APPROVED: {
    label: "Disetujui",
    color: "bg-emerald-100 text-emerald-700",
  },
  PUBLISHED: {
    label: "Dipublikasikan",
    color: "bg-blue-100 text-blue-700",
  },
  REJECTED: {
    label: "Ditolak",
    color: "bg-rose-100 text-rose-700",
  },
  ARCHIVED: {
    label: "Arsip",
    color: "bg-slate-200 text-slate-700",
  },
  OBSOLETE: {
    label: "Obsolete",
    color: "bg-orange-100 text-orange-700",
  },
};

function SummaryCard({
  label,
  value,
  icon: Icon,
  description,
}: {
  label: string;
  value: number;
  icon: typeof FileText;
  description: string;
}) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">{label}</p>
          <p className="mt-2 text-2xl font-bold text-edw-navy">
            {formatNumber(value)}
          </p>
          <p className="mt-1 text-xs text-slate-400">{description}</p>
        </div>
        <Icon size={20} className="shrink-0 text-edw-teal" />
      </div>
    </article>
  );
}

export default function DepartmentReports() {
  const [data, setData] = useState<DepartmentReportsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const loadReports = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);

    setError("");

    try {
      const token = sessionStorage.getItem("edw_access_token");

      if (!token) {
        throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
      }

      const response = await apiFetch(
        `${API_URL}/documents/department-reports`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.message || "Gagal mengambil laporan departemen.",
        );
      }

      if (
        !result ||
        !result.department ||
        !result.overview ||
        !result.documents ||
        !result.approvals
      ) {
        throw new Error("Format data laporan departemen tidak valid.");
      }

      setData(result as DepartmentReportsData);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Terjadi kesalahan saat mengambil laporan.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  if (loading) {
    return (
      <div className="flex min-h-64 items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white text-sm text-slate-500">
        <Loader2 size={20} className="animate-spin text-edw-teal" />
        Memuat laporan departemen...
      </div>
    );
  }

  if (!data && error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
        <AlertCircle size={26} className="mx-auto text-rose-500" />
        <p className="mt-3 text-sm text-rose-700">{error}</p>
        <button
          type="button"
          onClick={() => void loadReports()}
          className="mt-4 rounded-lg bg-edw-navy px-4 py-2 text-sm font-semibold text-white"
        >
          Coba lagi
        </button>
      </div>
    );
  }

  if (!data) return null;

  const documentStatusRows = data.documents.byStatus;

  const approvalCards = [
    {
      label: "Dalam Proses",
      value: data.approvals.inProgress,
      icon: Clock3,
      color: "text-amber-600",
    },
    {
      label: "Disetujui",
      value: data.approvals.approved,
      icon: CheckCircle2,
      color: "text-emerald-600",
    },
    {
      label: "Ditolak",
      value: data.approvals.rejected,
      icon: XCircle,
      color: "text-rose-600",
    },
    {
      label: "Dikembalikan",
      value: data.approvals.returned,
      icon: RotateCcw,
      color: "text-orange-600",
    },
    {
      label: "Dibatalkan",
      value: data.approvals.cancelled,
      icon: Archive,
      color: "text-slate-500",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-lg font-bold text-edw-navy">
            Department Reports
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Ringkasan dokumen dan proses persetujuan departemen.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void loadReports(true)}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-edw-navy hover:border-edw-teal disabled:opacity-50"
        >
          <RefreshCw
            size={16}
            className={refreshing ? "animate-spin" : ""}
          />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
        >
          <AlertCircle size={17} />
          {error}
        </div>
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-[#B9E4E8]/40 p-3">
            <Building2 size={22} className="text-edw-teal" />
          </div>
          <div>
            <p className="text-xs text-slate-500">Departemen</p>
            <h3 className="font-bold text-edw-navy">
              {data.department.name}
            </h3>
            <p className="text-xs text-slate-400">
              Kode: {data.department.code}
            </p>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-3 font-bold text-edw-navy">Document Overview</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SummaryCard
            label="Total Dokumen"
            value={data.overview.totalDocuments}
            icon={FileText}
            description="Seluruh dokumen departemen"
          />
          <SummaryCard
            label="Dokumen Aktif"
            value={data.overview.activeDocuments}
            icon={CheckCircle2}
            description="Selain archived dan obsolete"
          />
          <SummaryCard
            label="Dokumen Obsolete"
            value={data.overview.obsoleteDocuments}
            icon={Archive}
            description="Dokumen yang sudah obsolete"
          />
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 p-4">
          <h3 className="font-bold text-edw-navy">Document Status</h3>
          <p className="mt-1 text-xs text-slate-500">
            Distribusi dokumen berdasarkan status.
          </p>
        </div>

        <div className="space-y-4 p-4">
          {documentStatusRows.map((item) => {
            const percentage =
              data.overview.totalDocuments > 0
                ? (item.total / data.overview.totalDocuments) * 100
                : 0;

            const config = DOCUMENT_STATUS[item.status] ?? {
              label: item.status,
              color: "bg-slate-100 text-slate-600",
            };

            return (
              <div key={item.status}>
                <div className="mb-1 flex items-center justify-between gap-3 text-sm">
                  <span className="font-medium text-slate-700">
                    {config.label}
                  </span>
                  <span className="font-semibold text-edw-navy">
                    {formatNumber(item.total)}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-edw-teal transition-all"
                    style={{ width: `${percentage}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="font-bold text-edw-navy">Approval Overview</h3>
            <p className="mt-1 text-xs text-slate-500">
              Total {formatNumber(data.approvals.total)} permintaan approval.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {approvalCards.map((item) => {
            const Icon = item.icon;

            return (
              <article
                key={item.label}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <Icon size={19} className={item.color} />
                <p className="mt-3 text-xs text-slate-500">{item.label}</p>
                <p className="mt-1 text-xl font-bold text-edw-navy">
                  {formatNumber(item.value)}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 p-4">
          <h3 className="font-bold text-edw-navy">Dokumen Terakhir Diperbarui</h3>
          <p className="mt-1 text-xs text-slate-500">
            Maksimal 10 dokumen terbaru dari departemen ini.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Nomor Dokumen</th>
                <th className="px-4 py-3">Judul</th>
                <th className="px-4 py-3">Jenis</th>
                <th className="px-4 py-3">Pemilik</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Diperbarui</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.recentDocuments.length ? (
                data.recentDocuments.map((document) => {
                  const config = DOCUMENT_STATUS[document.status] ?? {
                    label: document.status,
                    color: "bg-slate-100 text-slate-600",
                  };

                  return (
                    <tr key={document.id}>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-edw-teal">
                        {document.documentNumber}
                      </td>
                      <td className="max-w-xs px-4 py-3 font-medium text-edw-navy">
                        {document.title}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {document.documentType?.name || "-"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {document.owner?.fullName || "-"}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${config.color}`}
                        >
                          {config.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-500">
                        {formatDate(document.updatedAt)}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-8 text-center text-sm text-slate-500"
                  >
                    Belum ada dokumen pada departemen ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
