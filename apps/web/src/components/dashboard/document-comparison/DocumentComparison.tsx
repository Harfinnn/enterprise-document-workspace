import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileSearch,
  FileText,
  GitCompareArrows,
  Info,
  LoaderCircle,
  Search,
  X,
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

function DocumentListSkeleton() {
  return (
    <div
      className="divide-y divide-slate-100"
      aria-busy="true"
      aria-label="Memuat daftar dokumen"
    >
      {Array.from({ length: 5 }).map((_, index) => (
        <div key={index} className="space-y-2.5 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="h-4 w-28 animate-pulse rounded-md bg-slate-200/80" />
            <div className="h-4 w-10 animate-pulse rounded-full bg-slate-100" />
          </div>
          <div className="space-y-1.5">
            <div className="h-4 w-full animate-pulse rounded bg-slate-200/70" />
            <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
          </div>
          <div className="flex items-center justify-between pt-1">
            <div className="h-3 w-36 animate-pulse rounded bg-slate-100" />
            <div className="h-3 w-12 animate-pulse rounded bg-slate-100" />
          </div>
        </div>
      ))}
    </div>
  );
}

function VersionSelectorSkeleton() {
  return (
    <div
      className="mt-5 space-y-5"
      aria-busy="true"
      aria-label="Memuat daftar versi"
    >
      <div className="grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-end">
        <div className="space-y-2">
          <div className="h-3.5 w-24 animate-pulse rounded bg-slate-200/80" />
          <div className="h-11 w-full animate-pulse rounded-xl bg-slate-100" />
        </div>
        <div className="mx-auto h-10 w-10 animate-pulse rounded-xl bg-slate-100" />
        <div className="space-y-2">
          <div className="h-3.5 w-20 animate-pulse rounded bg-slate-200/80" />
          <div className="h-11 w-full animate-pulse rounded-xl bg-slate-100" />
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-slate-100 pt-4">
        <div className="h-3.5 w-64 max-w-[60%] animate-pulse rounded bg-slate-100" />
        <div className="h-11 w-32 animate-pulse rounded-xl bg-slate-200/70" />
      </div>
    </div>
  );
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
  const fixedDocumentId = fixedDocument?.id;

  const [search, setSearch] = useState("");
  const [page, setPage] = useState<ComparisonDocumentPage | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [loadingDocuments, setLoadingDocuments] = useState(false);
  const [documentsError, setDocumentsError] = useState("");
  const [selectedDocument, setSelectedDocument] =
    useState<ComparisonDocument | null>(null);

  const activeDocument = fixedDocument ?? selectedDocument;
  const activeDocId = activeDocument?.id ?? "";

  const [versions, setVersions] = useState<ComparisonVersion[]>([]);
  const [loadedVersionsDocId, setLoadedVersionsDocId] = useState("");
  const [versionsError, setVersionsError] = useState("");
  const [fromVersionId, setFromVersionId] = useState("");
  const [toVersionId, setToVersionId] = useState("");
  const [comparison, setComparison] = useState<ComparisonResult | null>(null);
  const [comparing, setComparing] = useState(false);
  const [comparisonError, setComparisonError] = useState("");

  useEffect(() => {
    if (!authorizedRole || !hasPermission || fixedDocumentId) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setLoadingDocuments(true);
      setDocumentsError("");
      void getComparisonDocuments(search, pageNumber)
        .then((result) => {
          if (active) setPage(result);
        })
        .catch((error: unknown) => {
          if (active) {
            setDocumentsError(
              error instanceof Error ? error.message : "Gagal memuat dokumen.",
            );
          }
        })
        .finally(() => {
          if (active) setLoadingDocuments(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search, pageNumber, authorizedRole, hasPermission, fixedDocumentId]);

  useEffect(() => {
    if (!activeDocId) return;

    let active = true;

    void getComparisonVersions(activeDocId)
      .then((result) => {
        if (active) {
          setVersions(result);
          setVersionsError("");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setVersions([]);
          setVersionsError(
            error instanceof Error ? error.message : "Gagal memuat versi.",
          );
        }
      })
      .finally(() => {
        if (active) setLoadedVersionsDocId(activeDocId);
      });

    return () => {
      active = false;
    };
  }, [activeDocId]);

  const isLoadingVersions =
    Boolean(activeDocId) && loadedVersionsDocId !== activeDocId;

  const effectiveFromVersionId = useMemo(
    () =>
      versions.some((version) => version.id === fromVersionId)
        ? fromVersionId
        : "",
    [versions, fromVersionId],
  );

  const effectiveToVersionId = useMemo(
    () =>
      versions.some((version) => version.id === toVersionId) ? toVersionId : "",
    [versions, toVersionId],
  );

  const fromVersion = useMemo(
    () => versions.find((version) => version.id === effectiveFromVersionId),
    [versions, effectiveFromVersionId],
  );
  const toVersion = useMemo(
    () => versions.find((version) => version.id === effectiveToVersionId),
    [versions, effectiveToVersionId],
  );

  const hasUnsupportedSelection =
    (fromVersion !== undefined && !fromVersion.comparisonSupported) ||
    (toVersion !== undefined && !toVersion.comparisonSupported);

  const selectDocument = (document: ComparisonDocument) => {
    if (selectedDocument?.id === document.id) return;
    setVersions([]);
    setVersionsError("");
    setFromVersionId("");
    setToVersionId("");
    setComparison(null);
    setComparisonError("");
    setSelectedDocument(document);
  };

  const swapVersions = () => {
    if (!effectiveFromVersionId && !effectiveToVersionId) return;
    setFromVersionId(effectiveToVersionId);
    setToVersionId(effectiveFromVersionId);
    setComparison(null);
    setComparisonError("");
  };

  const runComparison = async () => {
    if (!activeDocument || !effectiveFromVersionId || !effectiveToVersionId)
      return;

    if (effectiveFromVersionId === effectiveToVersionId) {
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
        effectiveFromVersionId,
        effectiveToVersionId,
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
      <div className="mx-auto max-w-xl rounded-2xl border border-rose-200/80 bg-white p-8 text-center shadow-[0_1px_2px_rgba(7,27,43,0.04)] sm:p-10">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-inset ring-rose-100">
          <AlertCircle size={26} />
        </div>
        <h1 className="mt-4 text-lg font-bold tracking-tight text-[#071B2B]">
          Akses tidak tersedia
        </h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
          Fitur Document Comparison hanya tersedia untuk Document Control dan
          Department Head yang memiliki permission terkait.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-8">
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
        className={`grid items-start gap-6 ${
          fixedDocument
            ? "grid-cols-1"
            : "xl:grid-cols-[minmax(310px,360px)_minmax(0,1fr)]"
        }`}
      >
        {!fixedDocument && (
          <aside className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(7,27,43,0.04)] xl:sticky xl:top-6">
            <div className="border-b border-slate-100 p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#071B2B] text-[10px] font-bold text-white">
                    1
                  </span>
                  <h2 className="text-sm font-bold tracking-tight text-[#071B2B]">
                    Pilih Master Document
                  </h2>
                </div>
                {page && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-600">
                    {page.meta.total.toLocaleString("id-ID")}
                  </span>
                )}
              </div>

              <div className="relative mt-3.5">
                <Search
                  size={16}
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPageNumber(1);
                    setLoadingDocuments(true);
                    setDocumentsError("");
                  }}
                  placeholder="Cari nomor atau judul dokumen…"
                  aria-label="Cari nomor atau judul dokumen"
                  className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-9 text-sm text-[#071B2B] placeholder:text-slate-400 outline-none transition focus:border-[#167D8D] focus:bg-white focus:ring-4 focus:ring-[#167D8D]/10"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Hapus pencarian"
                    onClick={() => {
                      setSearch("");
                      setPageNumber(1);
                      setLoadingDocuments(true);
                      setDocumentsError("");
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition hover:bg-slate-200/60 hover:text-slate-600"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-[560px] overflow-y-auto overscroll-contain">
              {loadingDocuments ? (
                <DocumentListSkeleton />
              ) : documentsError ? (
                <div className="p-4">
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 rounded-xl border border-rose-200/80 bg-rose-50/80 p-3.5 text-xs leading-relaxed text-rose-700"
                  >
                    <AlertCircle size={16} className="mt-0.5 shrink-0" />
                    <span>{documentsError}</span>
                  </div>
                </div>
              ) : page?.data.length ? (
                <ul className="divide-y divide-slate-100">
                  {page.data.map((document) => {
                    const selected = selectedDocument?.id === document.id;
                    return (
                      <li key={document.id}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => selectDocument(document)}
                          className={`group relative w-full border-l-[3px] px-4 py-3.5 text-left transition-colors ${
                            selected
                              ? "border-l-[#167D8D] bg-[#B9E4E8]/15"
                              : "border-l-transparent hover:bg-slate-50/90"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold transition-colors ${
                                selected
                                  ? "bg-[#167D8D]/15 text-[#0F5D69]"
                                  : "bg-slate-100 text-[#167D8D] group-hover:bg-[#B9E4E8]/35"
                              }`}
                            >
                              {document.documentNumber}
                            </span>

                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="rounded-md bg-slate-100/90 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600">
                                v{document.currentMajorVersion}.
                                {document.currentMinorVersion}
                              </span>
                              {selected && (
                                <CheckCircle2
                                  size={15}
                                  className="text-[#167D8D]"
                                />
                              )}
                            </div>
                          </div>

                          <p className="mt-2 line-clamp-2 text-sm font-semibold leading-snug text-[#071B2B]">
                            {document.title}
                          </p>

                          <div className="mt-2 flex items-center gap-1.5 truncate text-xs text-slate-500">
                            <span className="truncate">
                              {document.documentType.name}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              •
                            </span>
                            <span className="truncate">
                              {document.department?.name || "Tanpa departemen"}
                            </span>
                          </div>

                          <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                            <span>
                              Diperbarui {formatDate(document.updatedAt)}
                            </span>
                            <span className="shrink-0 font-medium tabular-nums text-slate-500">
                              {document._count.versions} versi
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="px-6 py-14 text-center">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                    <FileSearch size={22} />
                  </div>
                  <p className="mt-3.5 text-sm font-semibold text-[#071B2B]">
                    Dokumen tidak ditemukan
                  </p>
                  <p className="mx-auto mt-1 max-w-[220px] text-xs leading-relaxed text-slate-500">
                    Coba kata kunci lain. Daftar dokumen mengikuti hak akses
                    Anda.
                  </p>
                </div>
              )}
            </div>

            {!!page?.meta.totalPages && page.meta.totalPages > 1 && (
              <footer className="flex items-center justify-between border-t border-slate-100 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-500">
                <span className="tabular-nums">
                  Hal.{" "}
                  <strong className="font-semibold text-[#071B2B]">
                    {pageNumber}
                  </strong>{" "}
                  / {page.meta.totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={pageNumber <= 1}
                    onClick={() => {
                      setPageNumber((value) => value - 1);
                      setLoadingDocuments(true);
                    }}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:text-[#071B2B] disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Halaman sebelumnya"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <button
                    type="button"
                    disabled={pageNumber >= page.meta.totalPages}
                    onClick={() => {
                      setPageNumber((value) => value + 1);
                      setLoadingDocuments(true);
                    }}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:text-[#071B2B] disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label="Halaman berikutnya"
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </footer>
            )}
          </aside>
        )}

        <div className="min-w-0 space-y-5">
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(7,27,43,0.04)] sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {!fixedDocument && (
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[#071B2B] text-[10px] font-bold text-white">
                    2
                  </span>
                )}
                <h2 className="text-sm font-bold tracking-tight text-[#071B2B] sm:text-base">
                  Pilih Versi Perbandingan
                </h2>
              </div>

              <span className="inline-flex items-center rounded-full border border-[#B9E4E8] bg-[#B9E4E8]/25 px-2.5 py-0.5 text-[11px] font-semibold text-[#0F5D69]">
                Read-only · DOCX
              </span>
            </div>

            {activeDocument ? (
              <>
                <div className="mt-4 flex items-start gap-3 rounded-xl border border-slate-200/70 bg-slate-50/70 p-3.5 sm:p-4">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#167D8D] ring-1 ring-inset ring-slate-200/80">
                    <FileText size={19} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-[#167D8D]">
                        {activeDocument.documentNumber}
                      </span>
                      <span className="rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-600 ring-1 ring-inset ring-slate-200/80">
                        v{activeDocument.currentMajorVersion}.
                        {activeDocument.currentMinorVersion}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold leading-snug text-[#071B2B]">
                      {activeDocument.title}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {activeDocument.documentType.name} ·{" "}
                      {activeDocument.department?.name || "Tanpa departemen"}
                    </p>
                  </div>
                </div>

                {isLoadingVersions ? (
                  <VersionSelectorSkeleton />
                ) : versionsError ? (
                  <div
                    role="alert"
                    className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200/80 bg-rose-50/80 p-3.5 text-sm text-rose-700"
                  >
                    <AlertCircle size={17} className="mt-0.5 shrink-0" />
                    <span>{versionsError}</span>
                  </div>
                ) : versions.length < 2 ? (
                  <div className="mt-4 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/40 px-6 py-10 text-center">
                    <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                      <GitCompareArrows size={20} />
                    </div>
                    <p className="mt-3 text-sm font-semibold text-[#071B2B]">
                      Belum cukup versi untuk dibandingkan
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-slate-500">
                      Master Document ini membutuhkan minimal dua versi untuk
                      menjalankan perbandingan konten.
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="mt-5 grid gap-3.5 md:grid-cols-[1fr_auto_1fr] md:items-end">
                      <VersionSelector
                        label="Compare From"
                        value={effectiveFromVersionId}
                        versions={versions}
                        disabledVersionId={effectiveToVersionId}
                        onChange={(value) => {
                          setFromVersionId(value);
                          setComparison(null);
                          setComparisonError("");
                        }}
                      />

                      <div className="flex justify-center md:pb-0.5">
                        <button
                          type="button"
                          onClick={swapVersions}
                          disabled={
                            !effectiveFromVersionId && !effectiveToVersionId
                          }
                          title="Tukarkan versi Compare From dan Compare To"
                          aria-label="Tukarkan versi"
                          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-[#167D8D] transition hover:border-[#167D8D]/40 hover:bg-[#B9E4E8]/25 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowLeftRight
                            size={17}
                            className="rotate-90 md:rotate-0"
                          />
                        </button>
                      </div>

                      <VersionSelector
                        label="Compare To"
                        value={effectiveToVersionId}
                        versions={versions}
                        disabledVersionId={effectiveFromVersionId}
                        onChange={(value) => {
                          setToVersionId(value);
                          setComparison(null);
                          setComparisonError("");
                        }}
                      />
                    </div>

                    {hasUnsupportedSelection && (
                      <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-800">
                        <AlertCircle size={15} className="mt-0.5 shrink-0" />
                        <span>
                          Salah satu versi yang dipilih bukan DOCX dan belum
                          mendukung perbandingan konten.
                        </span>
                      </div>
                    )}

                    <div className="mt-5 flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                      <p className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                        <Info size={14} className="shrink-0 text-slate-400" />
                        <span>
                          Perbandingan dilakukan dalam satu dokumen dan tidak
                          mengubah riwayat versi.
                        </span>
                      </p>

                      <button
                        type="button"
                        onClick={() => void runComparison()}
                        disabled={
                          !effectiveFromVersionId ||
                          !effectiveToVersionId ||
                          effectiveFromVersionId === effectiveToVersionId ||
                          comparing
                        }
                        className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#167D8D] px-5 text-sm font-semibold text-white transition hover:bg-[#116b79] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#167D8D]/20 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {comparing ? (
                          <>
                            <LoaderCircle size={16} className="animate-spin" />
                            Membandingkan…
                          </>
                        ) : (
                          <>
                            <GitCompareArrows size={16} />
                            Compare
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </>
            ) : (
              <div className="mt-5 flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/40 px-6 py-10 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white text-slate-400 ring-1 ring-inset ring-slate-200/80">
                  <FileSearch size={24} />
                </div>
                <p className="mt-4 text-sm font-semibold text-[#071B2B]">
                  Pilih dokumen untuk melihat version history
                </p>
                <p className="mx-auto mt-1.5 max-w-sm text-xs leading-relaxed text-slate-500">
                  Pilih Master Document dari panel kiri untuk membandingkan
                  versi mana pun, termasuk Original File dengan revisi terbaru.
                </p>
              </div>
            )}

            {comparisonError && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/80 px-4 py-3 text-sm text-amber-800"
              >
                <AlertCircle size={17} className="mt-0.5 shrink-0" />
                <span>{comparisonError}</span>
              </div>
            )}
          </section>

          {comparing && !comparison && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200/80 bg-white px-6 py-14 text-center shadow-[0_1px_2px_rgba(7,27,43,0.04)]">
              <LoaderCircle size={26} className="animate-spin text-[#167D8D]" />
              <p className="mt-3 text-sm font-semibold text-[#071B2B]">
                Menyusun hasil perbandingan…
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Menganalisis perubahan konten antar kedua versi dokumen.
              </p>
            </div>
          )}

          {comparison && (
            <div className="space-y-5">
              <ComparisonSummary summary={comparison.summary} />
              <ComparisonViewer result={comparison} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
