import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  FileSearch,
  GitCompareArrows,
  LoaderCircle,
  Search,
} from "lucide-react";
import PageHeader from "../PageHeader";
import type { DashboardUser } from "../dashboard.types";
import { normalizeRoleCode } from "../role-code";
import ComparisonSummary from "./components/ComparisonSummary";
import ComparisonViewer from "./components/ComparisonViewer";
import VersionSelector from "./components/VersionSelector";
import {
  compareVersions,
  getComparisonDocuments,
  getComparisonVersions,
} from "./document-comparison.service";
import type {
  ComparisonDocument,
  ComparisonDocumentPage,
  ComparisonResult,
  ComparisonVersion,
} from "./document-comparison.types";

interface DocumentComparisonProps {
  user: DashboardUser;
  fixedDocument?: ComparisonDocument;
  onBack?: () => void;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export default function DocumentComparison({
  user,
  fixedDocument,
  onBack,
}: DocumentComparisonProps) {
  const authorizedRole = user.roles.some(({ code }) =>
    ["SUPERADMIN", "DOCUMENT_CONTROL", "DEPARTMENT_HEAD"].includes(
      normalizeRoleCode(code),
    ),
  );
  const hasPermission = user.permissions.includes("document.version.read");

  const [search, setSearch] = useState("");
  const [page, setPage] = useState<ComparisonDocumentPage | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [loadingDocuments, setLoadingDocuments] = useState(false);
  const [documentsError, setDocumentsError] = useState("");
  const [selectedDocument, setSelectedDocument] =
    useState<ComparisonDocument | null>(null);

  const activeDocument = fixedDocument ?? selectedDocument;
  const [versions, setVersions] = useState<ComparisonVersion[]>([]);
  const [loadingVersions, setLoadingVersions] = useState(false);
  const [versionsError, setVersionsError] = useState("");
  const [fromVersionId, setFromVersionId] = useState("");
  const [toVersionId, setToVersionId] = useState("");
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [comparing, setComparing] = useState(false);
  const [comparisonError, setComparisonError] = useState("");

  useEffect(() => {
    if (!authorizedRole || !hasPermission || fixedDocument) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setLoadingDocuments(true);
      setDocumentsError("");
      void getComparisonDocuments(search, pageNumber)
        .then((result) => {
          if (active) setPage(result);
        })
        .catch((error: unknown) => {
          if (active)
            setDocumentsError(
              error instanceof Error ? error.message : "Gagal memuat dokumen.",
            );
        })
        .finally(() => {
          if (active) setLoadingDocuments(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, pageNumber, authorizedRole, hasPermission, fixedDocument?.id]);

  useEffect(() => {
    if (!activeDocument) return;

    let active = true;

    void getComparisonVersions(activeDocument.id)
      .then((result) => {
        if (active) setVersions(result);
      })
      .catch((error: unknown) => {
        if (active) {
          setVersionsError(
            error instanceof Error ? error.message : "Gagal memuat versi.",
          );
        }
      })
      .finally(() => {
        if (active) setLoadingVersions(false);
      });

    return () => {
      active = false;
    };
  }, [activeDocument?.id]);

  const fromVersion = useMemo(
    () => versions.find((version) => version.id === fromVersionId),
    [versions, fromVersionId],
  );
  const toVersion = useMemo(
    () => versions.find((version) => version.id === toVersionId),
    [versions, toVersionId],
  );

  const selectDocument = (document: ComparisonDocument) => {
    setLoadingVersions(true);
    setVersions([]);
    setVersionsError("");
    setFromVersionId("");
    setToVersionId("");
    setComparison(null);
    setComparisonError("");
    setSelectedDocument(document);
  };

  const runComparison = async () => {
    if (!activeDocument || !fromVersionId || !toVersionId) return;

    if (fromVersionId === toVersionId) {
      setComparisonError("Pilih dua versi dokumen yang berbeda.");
      return;
    }

    if (!fromVersion?.comparisonSupported || !toVersion?.comparisonSupported) {
      setComparisonError(
        "Content comparison saat ini mendukung dokumen DOCX. Format yang dipilih belum didukung.",
      );
      return;
    }

    setComparing(true);
    setComparison(null);
    setComparisonError("");

    try {
      const response = await compareVersions(
        activeDocument.id,
        fromVersionId,
        toVersionId,
      );
      setComparison(response.data);
    } catch (error) {
      setComparisonError(
        error instanceof Error ? error.message : "Gagal membandingkan dokumen.",
      );
    } finally {
      setComparing(false);
    }
  };

  if (!authorizedRole || !hasPermission) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-red-200 bg-white p-8 text-center shadow-sm">
        <AlertCircle className="mx-auto text-red-500" size={30} />
        <h1 className="mt-3 text-xl font-bold text-[#071B2B]">
          Akses tidak tersedia
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Fitur Document Comparison hanya tersedia untuk Document Control dan
          Department Head yang memiliki permission terkait.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <div className="space-y-4">
        {fixedDocument && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#167D8D] hover:text-[#071B2B]"
          >
            <ChevronLeft size={16} />
            Back to Version Management
          </button>
        )}

        <PageHeader
          icon={GitCompareArrows}
          title={
            fixedDocument
              ? `Compare Versions · ${fixedDocument.documentNumber}`
              : "Document Comparison"
          }
          description="Bandingkan konten dua versi dalam satu Master Document. Perbandingan bersifat read-only dan saat ini mendukung file DOCX."
        />
      </div>

      <section
        className={`grid gap-6 ${fixedDocument ? "grid-cols-1" : "xl:grid-cols-[minmax(300px,0.9fr)_minmax(0,1.5fr)]"}`}
      >
        {!fixedDocument && (
          <>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 p-5">
                <h2 className="font-semibold text-[#071B2B]">
                  Pilih Master Document
                </h2>
                <label className="relative mt-4 block">
                  <Search
                    size={17}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    value={search}
                    onChange={(event) => {
                      setSearch(event.target.value);
                      setPageNumber(1);
                      setLoadingDocuments(true);
                      setDocumentsError("");
                    }}
                    placeholder="Cari nomor atau judul dokumen"
                    className="h-11 w-full rounded-xl border border-slate-300 pl-10 pr-3 text-sm outline-none focus:border-[#167D8D]"
                  />
                </label>
              </div>
              <div className="max-h-[620px] overflow-y-auto">
                {loadingDocuments ? (
                  <div className="flex items-center justify-center gap-2 p-10 text-sm text-slate-500">
                    <LoaderCircle
                      size={18}
                      className="animate-spin text-[#167D8D]"
                    />{" "}
                    Memuat daftar dokumen…
                  </div>
                ) : documentsError ? (
                  <div className="p-6 text-sm text-red-700">
                    <AlertCircle size={18} className="mb-2" />
                    {documentsError}
                  </div>
                ) : page?.data.length ? (
                  <ul className="divide-y divide-slate-100">
                    {page.data.map((document) => {
                      const selected = selectedDocument?.id === document.id;
                      return (
                        <li key={document.id}>
                          <button
                            type="button"
                            onClick={() => selectDocument(document)}
                            className={`w-full p-4 text-left transition hover:bg-[#B9E4E8]/20 ${selected ? "bg-[#B9E4E8]/30 ring-1 ring-inset ring-[#167D8D]/30" : ""}`}
                          >
                            <div className="flex items-start justify-between gap-3">
                              <span className="text-xs font-semibold text-[#167D8D]">
                                {document.documentNumber}
                              </span>
                              <span className="shrink-0 text-[11px] text-slate-500">
                                v{document.currentMajorVersion}.
                                {document.currentMinorVersion}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-2 text-sm font-semibold text-[#071B2B]">
                              {document.title}
                            </p>
                            <p className="mt-2 text-xs text-slate-500">
                              {document.documentType.name} ·{" "}
                              {document.department?.name || "Tanpa departemen"}
                            </p>
                            <p className="mt-1 text-[11px] text-slate-400">
                              Diperbarui {formatDate(document.updatedAt)} ·{" "}
                              {document._count.versions} versi
                            </p>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="px-6 py-12 text-center">
                    <FileSearch className="mx-auto text-slate-300" size={30} />
                    <p className="mt-3 text-sm font-medium text-[#071B2B]">
                      Dokumen tidak ditemukan
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Dokumen yang tampil mengikuti akses Anda.
                    </p>
                  </div>
                )}
              </div>
              {!!page?.meta.totalPages && page.meta.totalPages > 1 && (
                <footer className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
                  <span>
                    {page.meta.total.toLocaleString("id-ID")} dokumen · halaman{" "}
                    {pageNumber}/{page.meta.totalPages}
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={pageNumber <= 1}
                      onClick={() => {
                        setPageNumber((value) => value - 1);
                        setLoadingDocuments(true);
                      }}
                      className="rounded-lg p-2 hover:bg-slate-100 disabled:opacity-40"
                      aria-label="Halaman sebelumnya"
                    >
                      <ChevronLeft size={17} />
                    </button>
                    <button
                      type="button"
                      disabled={pageNumber >= page.meta.totalPages}
                      onClick={() => {
                        setPageNumber((value) => value + 1);
                        setLoadingDocuments(true);
                      }}
                      className="rounded-lg p-2 hover:bg-slate-100 disabled:opacity-40"
                      aria-label="Halaman berikutnya"
                    >
                      <ChevronRight size={17} />
                    </button>
                  </div>
                </footer>
              )}
            </div>
          </>
        )}

        <div className="space-y-5">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="font-semibold text-[#071B2B]">Pilih Versi</h2>
            {selectedDocument ? (
              <>
                <div className="mt-3 rounded-xl bg-slate-50 px-4 py-3">
                  <p className="text-xs font-semibold text-[#167D8D]">
                    {selectedDocument.documentNumber}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-[#071B2B]">
                    {selectedDocument.title}
                  </p>
                </div>
                {loadingVersions ? (
                  <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
                    <LoaderCircle
                      size={17}
                      className="animate-spin text-[#167D8D]"
                    />{" "}
                    Memuat version history…
                  </div>
                ) : versionsError ? (
                  <p className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">
                    {versionsError}
                  </p>
                ) : versions.length < 2 ? (
                  <div className="mt-4 rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                    Master Document ini belum memiliki dua versi untuk
                    dibandingkan.
                  </div>
                ) : (
                  <>
                    <div className="mt-5 grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-end">
                      <VersionSelector
                        label="Compare From"
                        value={fromVersionId}
                        versions={versions}
                        disabledVersionId={toVersionId}
                        onChange={(value) => {
                          setFromVersionId(value);
                          setComparison(null);
                          setComparisonError("");
                        }}
                      />
                      <span className="hidden h-11 items-center justify-center text-[#167D8D] md:flex">
                        <ArrowLeftRight size={19} />
                      </span>
                      <VersionSelector
                        label="Compare To"
                        value={toVersionId}
                        versions={versions}
                        disabledVersionId={fromVersionId}
                        onChange={(value) => {
                          setToVersionId(value);
                          setComparison(null);
                          setComparisonError("");
                        }}
                      />
                    </div>
                    <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-xs text-slate-500">
                        Perbandingan dilakukan dalam dokumen yang sama dan tidak
                        mengubah riwayat versi.
                      </p>
                      <button
                        type="button"
                        onClick={() => void runComparison()}
                        disabled={
                          !fromVersionId ||
                          !toVersionId ||
                          fromVersionId === toVersionId ||
                          comparing
                        }
                        className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#167D8D] px-5 text-sm font-semibold text-white transition hover:bg-[#116b79] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {comparing ? (
                          <>
                            <LoaderCircle size={16} className="animate-spin" />{" "}
                            Membandingkan…
                          </>
                        ) : (
                          <>
                            <GitCompareArrows size={16} /> Compare
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="mt-4 flex min-h-48 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 p-6 text-center">
                <FileSearch className="text-slate-300" size={30} />
                <p className="mt-3 text-sm font-medium text-[#071B2B]">
                  Pilih dokumen untuk melihat version history
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Anda dapat membandingkan versi mana pun, termasuk Original
                  File dengan revisi terbaru.
                </p>
              </div>
            )}
            {comparisonError && (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
              >
                {comparisonError}
              </p>
            )}
          </section>

          {comparison && (
            <>
              <ComparisonSummary summary={comparison.summary} />
              <ComparisonViewer result={comparison} />
            </>
          )}
        </div>
      </section>
    </div>
  );
}
