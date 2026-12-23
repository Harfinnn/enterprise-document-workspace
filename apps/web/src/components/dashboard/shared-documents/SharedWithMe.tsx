import { useEffect, useState } from "react";
import {
  FileText,
  Share2,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Loader2,
} from "lucide-react";

import { apiFetch } from "../../../services/api";
import type { DashboardUser } from "../dashboard.types";
import VersionManagement from "../version-management/VersionManagement";

type SharedDocument = {
  id: string;
  documentNumber: string;
  title: string;
  classification: string;
  status: string;
  workspaceType: string;
};

type SharedDocumentVersion = {
  id: string;
  majorVersion: number;
  minorVersion: number;
  createdAt: string;
};

type SharedItem = {
  id: string;
  createdAt: string;
  document: SharedDocument;
  documentVersion: SharedDocumentVersion | null;
  sharedBy: {
    id: string;
    fullName: string;
  };
};

type SharedApiResponse = {
  data: SharedItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

interface SharedWithMeProps {
  user: DashboardUser;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

export default function SharedWithMe({ user }: SharedWithMeProps) {
  const [items, setItems] = useState<SharedItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(0);

  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(
    null,
  );

  const pageSize = 10;

  useEffect(() => {
    let isMounted = true;

    const fetchSharedDocuments = async () => {
      try {
        setIsLoading(true);
        setError(null);

        const API_URL =
          import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

        const response = await apiFetch(
          `${API_URL}/documents/shared-with-me?page=${currentPage}&limit=${pageSize}`,
        );

        if (!response.ok) {
          throw new Error(
            `Gagal mengambil dokumen yang dibagikan (${response.status}).`,
          );
        }

        const result: SharedApiResponse = await response.json();

        if (!isMounted) return;

        setItems(result.data ?? []);
        setTotalItems(result.meta?.total ?? 0);
        setTotalPages(result.meta?.totalPages ?? 0);
      } catch (err) {
        if (!isMounted) return;

        setError(
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat mengambil dokumen.",
        );
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };

    void fetchSharedDocuments();

    return () => {
      isMounted = false;
    };
  }, [currentPage]);

  const handleOpenDocument = (documentId: string) => {
    setSelectedDocumentId(documentId);
  };

  const handleBack = () => {
    setSelectedDocumentId(null);
  };

  if (selectedDocumentId) {
    return (
      <VersionManagement
        documentId={selectedDocumentId}
        user={user}
        onBack={handleBack}
      />
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header>
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-edw-cyan/20 text-edw-teal">
            <Share2 size={22} />
          </div>

          <div>
            <h1 className="text-2xl font-bold text-edw-navy">Shared With Me</h1>
            <p className="mt-1 text-sm text-slate-500">
              Dokumen yang dibagikan kepada akun Anda.
            </p>
          </div>
        </div>
      </header>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="font-semibold text-edw-navy">Dokumen Dibagikan</h2>
            <p className="mt-1 text-xs text-slate-500">
              {totalItems} dokumen tersedia
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCurrentPage((page) => page)}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>

        {isLoading ? (
          <div className="flex flex-col items-center justify-center gap-3 p-12 text-sm text-slate-500">
            <Loader2 className="animate-spin text-edw-teal" size={24} />
            Memuat dokumen...
          </div>
        ) : error ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-red-600">{error}</p>
            <button
              type="button"
              onClick={() => setCurrentPage(1)}
              className="mt-4 rounded-lg bg-edw-navy px-4 py-2 text-xs font-semibold text-white"
            >
              Coba lagi
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center p-12 text-center">
            <FileText size={34} className="text-slate-300" />
            <h3 className="mt-3 font-semibold text-edw-navy">
              Belum ada dokumen dibagikan
            </h3>
            <p className="mt-1 text-sm text-slate-500">
              Dokumen yang dibagikan kepada Anda akan muncul di sini.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3 font-semibold">Dokumen</th>
                  <th className="px-5 py-3 font-semibold">Dibagikan Oleh</th>
                  <th className="px-5 py-3 font-semibold">Versi</th>
                  <th className="px-5 py-3 font-semibold">Tanggal Dibagikan</th>
                  <th className="px-5 py-3 text-right font-semibold">Aksi</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="transition-colors hover:bg-slate-50"
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 rounded-lg bg-blue-50 p-2 text-blue-600">
                          <FileText size={18} />
                        </div>

                        <div>
                          <p className="font-semibold text-edw-navy">
                            {item.document.title}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {item.document.documentNumber ||
                              "Tanpa nomor dokumen"}
                          </p>
                        </div>
                      </div>
                    </td>

                    <td className="px-5 py-4 text-sm text-slate-600">
                      {item.sharedBy?.fullName || "Unknown User"}
                    </td>

                    <td className="px-5 py-4 text-sm text-slate-600">
                      {item.documentVersion
                        ? `v${item.documentVersion.majorVersion}.${item.documentVersion.minorVersion}`
                        : "Versi terbaru"}
                    </td>

                    <td className="px-5 py-4 text-sm text-slate-600">
                      {formatDate(item.createdAt)}
                    </td>

                    <td className="px-5 py-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleOpenDocument(item.document.id)}
                        className="rounded-lg bg-edw-navy px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-edw-teal"
                      >
                        Buka Dokumen
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!isLoading && !error && totalPages > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-4">
            <p className="text-xs text-slate-500">
              Halaman {currentPage} dari {totalPages}
            </p>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((page) => page - 1)}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft size={16} />
              </button>

              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((page) => page + 1)}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
