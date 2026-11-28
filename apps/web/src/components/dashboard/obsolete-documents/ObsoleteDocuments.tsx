import { useCallback, useEffect, useState } from "react";
import {
  Search,
  RefreshCw,
  FileClock,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  UserRound,
  Building2,
  FileText,
} from "lucide-react";

import { getObsoleteDocuments } from "./obsolete-documents.service";

import type {
  ObsoleteDocument,
  ObsoleteDocumentResponse,
} from "./obsolete-documents.service";

const initialMeta: ObsoleteDocumentResponse["meta"] = {
  page: 1,
  limit: 10,
  total: 0,
  totalPages: 0,
};

export default function ObsoleteDocuments() {
  const [documents, setDocuments] = useState<ObsoleteDocument[]>([]);
  const [meta, setMeta] = useState(initialMeta);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const fetchDocuments = useCallback(
    async (page: number) => {
      setLoading(true);
      setError("");

      try {
        const response = await getObsoleteDocuments(page, 10, search);
        setDocuments(response.data);
        setMeta(response.meta);
      } catch {
        setError("Gagal mengambil daftar dokumen Obsolete.");
      } finally {
        setLoading(false);
      }
    },
    [search],
  );

  useEffect(() => {
    const timeout = setTimeout(() => {
      fetchDocuments(1);
    }, 300);

    return () => clearTimeout(timeout);
  }, [fetchDocuments]);

  const formatDate = (date: string | null) => {
    if (!date) return "-";

    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "long",
      year: "numeric",
    }).format(new Date(date));
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-amber-100 p-2.5 text-amber-700">
              <FileClock size={22} />
            </div>
            <div>
              <h1 className="text-xl font-bold text-edw-navy">
                Obsolete Documents
              </h1>
              <p className="text-sm text-slate-500">
                Daftar dokumen yang telah ditetapkan sebagai Obsolete.
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => fetchDocuments(meta.page)}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Total Dokumen Obsolete</p>
              <p className="mt-2 text-2xl font-bold text-edw-navy">
                {meta.total}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50 p-3 text-amber-600">
              <FileClock size={24} />
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Halaman Aktif</p>
              <p className="mt-2 text-2xl font-bold text-edw-navy">
                {meta.totalPages === 0 ? 0 : meta.page} / {meta.totalPages}
              </p>
            </div>
            <div className="rounded-xl bg-edw-cyan p-3 text-edw-teal">
              <FileText size={24} />
            </div>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-bold text-edw-navy">Daftar Dokumen</h2>
            <p className="mt-1 text-xs text-slate-500">
              Dokumen yang sudah tidak berlaku atau tidak digunakan.
            </p>
          </div>

          <div className="relative w-full sm:max-w-xs">
            <Search
              size={17}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nomor atau judul dokumen..."
              className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-4 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
            />
          </div>
        </div>

        {error && (
          <div className="m-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-600">
            {error}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[1000px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-5 py-4">Dokumen</th>
                <th className="px-5 py-4">Departemen</th>
                <th className="px-5 py-4">Tanggal Obsolete</th>
                <th className="px-5 py-4">Alasan</th>
                <th className="px-5 py-4">Ditetapkan Oleh</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td
                    colSpan={5}
                    className="px-5 py-12 text-center text-slate-400"
                  >
                    Memuat data dokumen...
                  </td>
                </tr>
              ) : documents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-12 text-center">
                    <FileClock
                      size={32}
                      className="mx-auto mb-3 text-slate-300"
                    />
                    <p className="font-semibold text-slate-600">
                      Belum ada dokumen Obsolete
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Dokumen yang ditetapkan Obsolete akan muncul di sini.
                    </p>
                  </td>
                </tr>
              ) : (
                documents.map((item) => (
                  <tr key={item.id} className="transition hover:bg-slate-50/70">
                    <td className="px-5 py-4">
                      <p className="font-semibold text-edw-navy">
                        {item.document.title}
                      </p>

                      <p className="mt-1 text-xs text-slate-500">
                        {item.document.documentNumber}
                      </p>

                      <p className="mt-2 text-sm font-medium text-slate-700">
                        <FileText size={14} className="mr-1 inline" />
                        {item.originalFileName}
                      </p>

                      <span
                        className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
                          item.isOriginal
                            ? "bg-blue-50 text-blue-700"
                            : "bg-purple-50 text-purple-700"
                        }`}
                      >
                        {item.isOriginal
                          ? "Original File"
                          : `Revision ${item.majorVersion}.${item.minorVersion}`}
                      </span>

                      {item.document.documentType?.name && (
                        <p className="mt-2 text-xs text-edw-teal">
                          {item.document.documentType.name}
                        </p>
                      )}
                    </td>

                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2 text-slate-600">
                        <Building2 size={15} className="text-slate-400" />
                        {item.document.department?.name || "-"}
                      </div>
                    </td>

                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2 text-slate-600">
                        <CalendarDays size={15} className="text-slate-400" />
                        {formatDate(item.obsoleteAt)}
                      </div>
                    </td>

                    <td className="max-w-xs px-5 py-4 text-slate-600">
                      <p className="line-clamp-2">
                        {item.obsoleteReason || "-"}
                      </p>
                    </td>

                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2 text-slate-600">
                        <UserRound size={15} className="text-slate-400" />
                        {item.obsoletedBy?.fullName || "-"}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Menampilkan {documents.length} dari {meta.total} dokumen
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={loading || meta.page <= 1}
              onClick={() => fetchDocuments(meta.page - 1)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft size={17} />
            </button>

            <span className="min-w-20 text-center text-xs font-medium text-slate-600">
              Halaman {meta.page} / {meta.totalPages}
            </span>

            <button
              type="button"
              disabled={loading || meta.page >= meta.totalPages}
              onClick={() => fetchDocuments(meta.page + 1)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
