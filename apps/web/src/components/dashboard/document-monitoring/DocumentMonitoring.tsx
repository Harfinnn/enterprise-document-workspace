import { useCallback, useEffect, useState } from "react";
import {
  FileText,
  Files,
  Archive,
  Search,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Building2,
  LoaderCircle,
} from "lucide-react";

import { apiFetch } from "../../../services/api";
const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

type DocumentStatus =
  | "DRAFT"
  | "IN_REVIEW"
  | "APPROVED"
  | "PUBLISHED"
  | "REJECTED"
  | "ARCHIVED"
  | "OBSOLETE";

type Classification =
  | "PUBLIC"
  | "INTERNAL"
  | "CONFIDENTIAL"
  | "HIGHLY_CONFIDENTIAL";

interface MonitoringDocument {
  id: string;
  documentNumber: string;
  title: string;
  status: DocumentStatus;
  classification: Classification;
  workspaceType: "PERSONAL" | "DEPARTMENT";
  currentMajorVersion?: number;
  currentMinorVersion?: number;
  createdAt: string;
  updatedAt: string;
  department?: { name: string } | null;
  owner?: { name: string; fullName?: string } | null;
  documentType?: { name: string } | null;
  versions?: { id: string }[];
}

interface Statistics {
  totalDocuments: number;
  activeDocuments: number;
  obsoleteDocuments: number;
  byStatus: { status: string; total: number }[];
  byClassification: { classification: string; total: number }[];
  byWorkspace: { workspaceType: string; total: number }[];
}

interface Department {
  id: string;
  code: string;
  name: string;
  totalDocuments: number;
}

interface DocumentsResponse {
  data: MonitoringDocument[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const statusLabels: Record<string, string> = {
  DRAFT: "Draft",
  IN_REVIEW: "In Review",
  APPROVED: "Approved",
  PUBLISHED: "Published",
  REJECTED: "Rejected",
  ARCHIVED: "Archived",
  OBSOLETE: "Obsolete",
};

const classificationLabels: Record<string, string> = {
  PUBLIC: "Public",
  INTERNAL: "Internal",
  CONFIDENTIAL: "Confidential",
  HIGHLY_CONFIDENTIAL: "Highly Confidential",
};

const statusColors: Record<string, string> = {
  DRAFT: "bg-slate-100 text-slate-600",
  IN_REVIEW: "bg-amber-100 text-amber-700",
  APPROVED: "bg-blue-100 text-blue-700",
  PUBLISHED: "bg-emerald-100 text-emerald-700",
  REJECTED: "bg-rose-100 text-rose-700",
  ARCHIVED: "bg-slate-200 text-slate-700",
  OBSOLETE: "bg-red-100 text-red-700",
};

function formatDate(value?: string) {
  if (!value) return "-";

  return new Date(value).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("id-ID").format(value || 0);
}

function StatCard({
  title,
  value,
  description,
  icon: Icon,
}: {
  title: string;
  value: number;
  description: string;
  icon: typeof Files;
}) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-slate-500">{title}</p>
          <h3 className="mt-3 text-3xl font-bold text-edw-navy">
            {formatNumber(value)}
          </h3>
          <p className="mt-2 text-xs text-slate-400">{description}</p>
        </div>

        <div className="rounded-xl bg-teal-50 p-3 text-edw-teal">
          <Icon size={22} />
        </div>
      </div>
    </div>
  );
}

export default function DocumentMonitoring() {
  const [statistics, setStatistics] = useState<Statistics | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [documents, setDocuments] = useState<MonitoringDocument[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [classification, setClassification] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [workspaceType, setWorkspaceType] = useState("");

  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });

  const fetchMonitoringData = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: "10",
      });

      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      if (classification) params.set("classification", classification);
      if (departmentId) params.set("departmentId", departmentId);
      if (workspaceType) params.set("workspaceType", workspaceType);

      const [statisticsResponse, departmentsResponse, documentsResponse] =
        await Promise.all([
          apiFetch(`${API_URL}/documents/monitoring/statistics`),
          apiFetch(`${API_URL}/documents/monitoring/departments`),
          apiFetch(`${API_URL}/documents/monitoring?${params.toString()}`),
        ]);

      if (
        !statisticsResponse.ok ||
        !departmentsResponse.ok ||
        !documentsResponse.ok
      ) {
        throw new Error("Gagal mengambil data monitoring dokumen.");
      }

      const statisticsData = await statisticsResponse.json();
      const departmentsData = await departmentsResponse.json();
      const documentsData: DocumentsResponse = await documentsResponse.json();

      setStatistics(statisticsData);
      setDepartments(departmentsData.data ?? []);
      setDocuments(documentsData.data ?? []);
      setMeta(documentsData.meta);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat mengambil data.",
      );
    } finally {
      setLoading(false);
    }
  }, [page, search, status, classification, departmentId, workspaceType]);

  useEffect(() => {
    const timeout = setTimeout(() => {
      fetchMonitoringData();
    }, 300);

    return () => clearTimeout(timeout);
  }, [fetchMonitoringData]);

  const resetFilters = () => {
    setSearch("");
    setStatus("");
    setClassification("");
    setDepartmentId("");
    setWorkspaceType("");
    setPage(1);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-7">
      {/* PAGE HEADER */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-edw-navy">
            Document Monitoring
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Monitoring dokumen organisasi secara menyeluruh.
          </p>
        </div>

        <button
          onClick={fetchMonitoringData}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-edw-navy transition hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          Refresh Data
        </button>
      </div>

      {/* ERROR */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* STATISTICS */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard
          title="Total Documents"
          value={statistics?.totalDocuments ?? 0}
          description="Seluruh dokumen organisasi"
          icon={Files}
        />

        <StatCard
          title="Active Documents"
          value={statistics?.activeDocuments ?? 0}
          description="Dokumen yang belum obsolete"
          icon={FileText}
        />

        <StatCard
          title="Obsolete Documents"
          value={statistics?.obsoleteDocuments ?? 0}
          description="Dokumen yang sudah obsolete"
          icon={Archive}
        />
      </div>

      {/* DOCUMENT STATUS */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-edw-navy">Document Status</h2>
          <p className="mt-1 text-xs text-slate-400">
            Distribusi dokumen berdasarkan status.
          </p>

          <div className="mt-5 space-y-4">
            {(statistics?.byStatus ?? []).map((item) => {
              const total = statistics?.totalDocuments || 1;
              const percentage = (item.total / total) * 100;

              return (
                <div key={item.status}>
                  <div className="mb-2 flex justify-between text-sm">
                    <span className="font-medium text-slate-600">
                      {statusLabels[item.status] ?? item.status}
                    </span>
                    <span className="font-semibold text-edw-navy">
                      {formatNumber(item.total)}
                    </span>
                  </div>

                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-edw-teal"
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                </div>
              );
            })}

            {!statistics?.byStatus?.length && (
              <p className="text-sm text-slate-400">Belum ada data status.</p>
            )}
          </div>
        </div>

        {/* CLASSIFICATION */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-edw-navy">Document Classification</h2>
          <p className="mt-1 text-xs text-slate-400">
            Distribusi berdasarkan klasifikasi dokumen.
          </p>

          <div className="mt-5 space-y-4">
            {(statistics?.byClassification ?? []).map((item) => {
              const total = statistics?.totalDocuments || 1;
              const percentage = (item.total / total) * 100;

              return (
                <div key={item.classification}>
                  <div className="mb-2 flex justify-between text-sm">
                    <span className="font-medium text-slate-600">
                      {classificationLabels[item.classification] ??
                        item.classification}
                    </span>
                    <span className="font-semibold text-edw-navy">
                      {formatNumber(item.total)}
                    </span>
                  </div>

                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-sky-600"
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                </div>
              );
            })}

            {!statistics?.byClassification?.length && (
              <p className="text-sm text-slate-400">
                Belum ada data klasifikasi.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* DEPARTMENT MONITORING */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-5">
          <h2 className="font-bold text-edw-navy">Department Monitoring</h2>
          <p className="mt-1 text-xs text-slate-400">
            Jumlah dokumen yang dimiliki setiap departemen.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {departments.map((department) => (
            <button
              key={department.id}
              onClick={() => {
                setDepartmentId(department.id);
                setPage(1);
              }}
              className={`rounded-xl border p-4 text-left transition ${
                departmentId === department.id
                  ? "border-edw-teal bg-teal-50"
                  : "border-slate-200 hover:border-teal-300 hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="rounded-lg bg-slate-100 p-2 text-edw-teal">
                  <Building2 size={19} />
                </div>
                <span className="text-xl font-bold text-edw-navy">
                  {formatNumber(department.totalDocuments)}
                </span>
              </div>

              <p className="mt-3 text-sm font-semibold text-edw-navy">
                {department.name}
              </p>
              <p className="mt-1 text-xs text-slate-400">{department.code}</p>
            </button>
          ))}
        </div>

        {departments.length === 0 && (
          <p className="py-6 text-center text-sm text-slate-400">
            Belum ada data departemen.
          </p>
        )}
      </div>

      {/* DOCUMENT REGISTRY */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="border-b border-slate-100 p-5">
          <h2 className="font-bold text-edw-navy">Document Registry</h2>
          <p className="mt-1 text-xs text-slate-400">
            Daftar metadata dokumen seluruh departemen.
          </p>

          {/* FILTERS */}
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-1">
              <Search
                size={17}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Cari dokumen..."
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-edw-teal"
              />
            </div>

            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
            >
              <option value="">Semua Status</option>
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>

            <select
              value={classification}
              onChange={(event) => {
                setClassification(event.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
            >
              <option value="">Semua Klasifikasi</option>
              {Object.entries(classificationLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>

            <select
              value={workspaceType}
              onChange={(event) => {
                setWorkspaceType(event.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
            >
              <option value="">Semua Workspace</option>
              <option value="PERSONAL">Personal</option>
              <option value="DEPARTMENT">Department</option>
            </select>

            <button
              onClick={resetFilters}
              className="rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
            >
              Reset Filter
            </button>
          </div>
        </div>

        {/* TABLE */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1050px] text-left">
            <thead className="bg-slate-50">
              <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-5 py-4">Document</th>
                <th className="px-5 py-4">Department</th>
                <th className="px-5 py-4">Owner</th>
                <th className="px-5 py-4">Classification</th>
                <th className="px-5 py-4">Status</th>
                <th className="px-5 py-4">Version</th>
                <th className="px-5 py-4">Last Updated</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-16 text-center">
                    <LoaderCircle
                      size={25}
                      className="mx-auto animate-spin text-edw-teal"
                    />
                    <p className="mt-3 text-sm text-slate-400">
                      Memuat data dokumen...
                    </p>
                  </td>
                </tr>
              ) : documents.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-5 py-16 text-center text-sm text-slate-400"
                  >
                    Tidak ada dokumen yang ditemukan.
                  </td>
                </tr>
              ) : (
                documents.map((document) => (
                  <tr
                    key={document.id}
                    className="transition hover:bg-slate-50"
                  >
                    <td className="px-5 py-4">
                      <p className="text-sm font-semibold text-edw-navy">
                        {document.title}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        {document.documentNumber}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">
                        {document.documentType?.name ?? "-"}
                      </p>
                    </td>

                    <td className="px-5 py-4 text-sm text-slate-600">
                      {document.department?.name ?? "Personal"}
                    </td>

                    <td className="px-5 py-4 text-sm text-slate-600">
                      {document.owner?.fullName ?? document.owner?.name ?? "-"}
                    </td>

                    <td className="px-5 py-4">
                      <span className="text-xs font-medium text-slate-600">
                        {classificationLabels[document.classification] ??
                          document.classification}
                      </span>
                    </td>

                    <td className="px-5 py-4">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                          statusColors[document.status] ??
                          "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {statusLabels[document.status] ?? document.status}
                      </span>
                    </td>

                    <td className="px-5 py-4 text-sm font-medium text-slate-600">
                      v{document.currentMajorVersion ?? 1}.
                      {document.currentMinorVersion ?? 0}
                    </td>

                    <td className="px-5 py-4 text-sm text-slate-500">
                      {formatDate(document.updatedAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* PAGINATION */}
        <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Menampilkan{" "}
            {documents.length ? (meta.page - 1) * meta.limit + 1 : 0}
            {" - "}
            {(meta.page - 1) * meta.limit + documents.length}
            {" dari "}
            {formatNumber(meta.total)} dokumen
          </p>

          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1 || loading}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronLeft size={17} />
            </button>

            <span className="px-2 text-sm font-medium text-edw-navy">
              {meta.page} / {Math.max(meta.totalPages, 1)}
            </span>

            <button
              disabled={page >= meta.totalPages || loading}
              onClick={() =>
                setPage((value) => Math.min(meta.totalPages, value + 1))
              }
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
