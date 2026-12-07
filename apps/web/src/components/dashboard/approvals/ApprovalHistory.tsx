import { useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
  History,
  Search,
  XCircle,
  RotateCcw,
  Workflow,
  UserRound,
} from "lucide-react";
import { apiFetch } from "../../../services/api";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

// ==========================================
// TYPES
// ==========================================

type ApprovalStatus =
  | "IN_PROGRESS"
  | "APPROVED"
  | "REJECTED"
  | "RETURNED"
  | "CANCELLED";

type ApprovalStep = {
  id: string;
  stepOrder: number;
  stepName: string;
  status: string;
  comments: string | null;
  actedAt: string | null;
  approverRole: {
    id: string;
    code: string;
    name: string;
  } | null;
  actedBy: {
    id: string;
    fullName: string;
  } | null;
};

type ApprovalActionLog = {
  id: string;
  action: string;
  comments: string | null;
  fromStepOrder: number | null;
  targetStepOrder: number | null;
  createdAt: string;
  actor: {
    id: string;
    fullName: string;
  };
};

type ApprovalHistoryItem = {
  id: string;
  status: ApprovalStatus;
  submittedAt: string;
  completedAt: string | null;
  workflowName: string;
  workflowVersion: number;
  revisionType: string | null;
  changeNotes: string | null;
  document: {
    id: string;
    documentNumber: string;
    title: string;
    department: {
      id: string;
      code: string;
      name: string;
    } | null;
    documentType: {
      id: string;
      code: string;
      name: string;
    };
  };
  submittedBy: {
    id: string;
    fullName: string;
  };
  steps: {
    id: string;
    stepOrder: number;
    stepName: string;
    status: string;
    actedAt: string | null;
    approverRole: {
      id: string;
      code: string;
      name: string;
    } | null;
    actedBy: {
      id: string;
      fullName: string;
    } | null;
  }[];
  actionLogs: ApprovalActionLog[];
};

type ApprovalHistoryDetail = {
  id: string;
  status: ApprovalStatus;
  submittedAt: string;
  completedAt: string | null;
  workflowName: string;
  workflowVersion: number;
  revisionType: string | null;
  changeNotes: string | null;
  documentDate: string | null;
  expiredAt: string | null;
  document: {
    id: string;
    documentNumber: string;
    title: string;
    department: {
      id: string;
      code: string;
      name: string;
    } | null;
    documentType: {
      id: string;
      code: string;
      name: string;
    };
  };
  submittedBy: {
    id: string;
    fullName: string;
  };
  steps: ApprovalStep[];
  actionLogs: ApprovalActionLog[];
};

type ApprovalHistoryResponse = {
  data: ApprovalHistoryItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  summary: {
    total: number;
    IN_PROGRESS: number;
    APPROVED: number;
    REJECTED: number;
    RETURNED: number;
    [key: string]: number;
  };
};

// ==========================================
// CONSTANTS
// ==========================================

const statusText: Record<string, string> = {
  IN_PROGRESS: "Dalam Proses",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  RETURNED: "Dikembalikan",
  CANCELLED: "Dibatalkan",
};

const actionText: Record<string, string> = {
  APPROVE: "Menyetujui Pengajuan",
  REJECT: "Menolak Pengajuan",
  RETURN_TO_SUBMITTER: "Mengembalikan ke Pengaju",
  ROLLBACK_TO_PREVIOUS: "Rollback ke Tahap Sebelumnya",
};

const stepStatusText: Record<string, string> = {
  PENDING: "Menunggu",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  RETURNED: "Dikembalikan",
  SKIPPED: "Dilewati",
};

const formatDate = (value?: string | null) => {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

const formatShortDate = (value?: string | null) => {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
};

function getStatusStyle(status: string) {
  switch (status) {
    case "APPROVED":
      return "bg-emerald-50 text-emerald-700 border-emerald-100";
    case "REJECTED":
      return "bg-rose-50 text-rose-700 border-rose-100";
    case "RETURNED":
      return "bg-amber-50 text-amber-700 border-amber-100";
    case "CANCELLED":
      return "bg-slate-100 text-slate-600 border-slate-200";
    default:
      return "bg-blue-50 text-blue-700 border-blue-100";
  }
}

function getStepStatusStyle(status: string) {
  switch (status) {
    case "APPROVED":
      return "bg-emerald-50 text-emerald-700";
    case "REJECTED":
      return "bg-rose-50 text-rose-700";
    case "RETURNED":
      return "bg-amber-50 text-amber-700";
    default:
      return "bg-slate-100 text-slate-600";
  }
}

// ==========================================
// REUSABLE COMPONENTS
// ==========================================

function SummaryCard({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number | undefined;
  icon: typeof FileText;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <div className={`rounded-lg p-2 ${accent}`}>
          <Icon size={17} />
        </div>
      </div>
      <p className="mt-3 text-2xl font-bold text-edw-navy">{value ?? 0}</p>
    </div>
  );
}

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 break-words text-sm font-semibold text-edw-navy">
        {value || "—"}
      </p>
    </div>
  );
}

// ==========================================
// MAIN COMPONENT
// ==========================================

export default function ApprovalHistory() {
  const initialQuery = new URLSearchParams(window.location.search);

  const [response, setResponse] = useState<ApprovalHistoryResponse | null>(
    null,
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [workflow, setWorkflow] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);

  const [detailId, setDetailId] = useState<string | null>(
    initialQuery.get("approvalHistory"),
  );
  const [selected, setSelected] = useState<ApprovalHistoryDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(
    Boolean(initialQuery.get("approvalHistory")),
  );
  const [detailError, setDetailError] = useState("");

  // ==========================================
  // SEARCH DEBOUNCE
  // ==========================================

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 300);

    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // ==========================================
  // FETCH APPROVAL HISTORY
  // ==========================================

  useEffect(() => {
    let active = true;

    const loadHistory = async () => {
      try {
        setLoading(true);
        setError("");

        const query = new URLSearchParams({
          page: String(page),
          limit: "10",
          status,
        });

        if (search) query.set("search", search);
        if (workflow.trim()) query.set("workflow", workflow.trim());
        if (fromDate) query.set("fromDate", fromDate);
        if (toDate) query.set("toDate", toDate);

        const result = await apiFetch(
          `${API_URL}/approvals/history?${query.toString()}`,
        );

        const body = await result.json().catch(() => null);

        if (!result.ok) {
          throw new Error(body?.message || "Gagal memuat Approval History.");
        }

        if (active) {
          setResponse(body as ApprovalHistoryResponse);
        }
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Gagal memuat Approval History.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadHistory();

    return () => {
      active = false;
    };
  }, [page, search, status, workflow, fromDate, toDate]);

  // ==========================================
  // FETCH DETAIL
  // ==========================================

  useEffect(() => {
    if (!detailId) return;

    let active = true;

    const loadDetail = async () => {
      try {
        setDetailLoading(true);
        setDetailError("");

        const result = await apiFetch(
          `${API_URL}/approvals/history/${detailId}`,
        );

        const body = await result.json().catch(() => null);

        if (!result.ok) {
          throw new Error(
            body?.message ||
              "Detail approval tidak ditemukan atau tidak dapat diakses.",
          );
        }

        if (active) {
          setSelected(body as ApprovalHistoryDetail);
        }
      } catch (cause) {
        if (active) {
          setDetailError(
            cause instanceof Error
              ? cause.message
              : "Gagal memuat detail approval.",
          );
        }
      } finally {
        if (active) setDetailLoading(false);
      }
    };

    void loadDetail();

    return () => {
      active = false;
    };
  }, [detailId]);

  // ==========================================
  // BROWSER HISTORY
  // ==========================================

  useEffect(() => {
    const syncDetailUrl = () => {
      const id = new URLSearchParams(window.location.search).get(
        "approvalHistory",
      );

      setDetailId(id);
    };

    window.addEventListener("popstate", syncDetailUrl);

    return () => {
      window.removeEventListener("popstate", syncDetailUrl);
    };
  }, []);

  const openDetail = (id: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("approvalHistory", id);

    window.history.pushState({ approvalHistory: id }, "", url);

    setDetailLoading(true);
    setDetailId(id);
  };

  const backFromDetail = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("approvalHistory");

    window.history.pushState({}, "", url);
    setDetailId(null);
    setSelected(null);
  };

  // ==========================================
  // RESET FILTERS
  // ==========================================

  const resetFilters = () => {
    setSearchInput("");
    setSearch("");
    setStatus("ALL");
    setWorkflow("");
    setFromDate("");
    setToDate("");
    setPage(1);
  };

  const hasActiveFilters =
    searchInput.trim() !== "" ||
    status !== "ALL" ||
    workflow.trim() !== "" ||
    fromDate !== "" ||
    toDate !== "";

  // ==========================================
  // DETAIL VIEW
  // ==========================================

  if (detailId) {
    return (
      <div className="mx-auto max-w-6xl space-y-6">
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-2 text-sm text-slate-500"
        >
          <button
            type="button"
            onClick={backFromDetail}
            className="font-semibold text-edw-teal hover:underline"
          >
            Approval History
          </button>
          <span>/</span>
          <span className="text-edw-navy">Detail Approval</span>
        </nav>

        {detailLoading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Memuat detail approval...
          </div>
        ) : detailError || !selected ? (
          <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
            <AlertCircle size={32} className="mx-auto text-rose-500" />
            <p className="mt-3 text-sm text-rose-700">
              {detailError || "Detail approval tidak ditemukan."}
            </p>
            <button
              type="button"
              onClick={backFromDetail}
              className="mt-4 rounded-lg bg-edw-navy px-4 py-2 text-sm font-semibold text-white"
            >
              Kembali
            </button>
          </div>
        ) : (
          <>
            {/* DOCUMENT HEADER */}

            <header className="flex flex-col gap-4 rounded-2xl bg-edw-navy p-6 text-white sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-edw-cyan">
                  {selected.document.documentNumber}
                  {" · "}
                  {selected.document.department?.name || "Department"}
                </p>

                <h1 className="mt-2 text-2xl font-bold">
                  {selected.document.title}
                </h1>

                <p className="mt-2 text-sm text-slate-300">
                  {selected.document.documentType.name}
                  {" · "}
                  {selected.revisionType
                    ? `Revisi ${selected.revisionType}`
                    : "Approval Dokumen"}
                </p>
              </div>

              <span
                className={`w-fit shrink-0 rounded-full border px-3 py-1.5 text-sm font-semibold ${getStatusStyle(
                  selected.status,
                )}`}
              >
                {statusText[selected.status] || selected.status}
              </span>
            </header>

            {/* DOCUMENT INFORMATION */}

            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="mb-4 flex items-center gap-2">
                <FileText size={18} className="text-edw-teal" />
                <h2 className="font-bold text-edw-navy">Informasi Pengajuan</h2>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <InfoCell
                  label="Nomor Dokumen"
                  value={selected.document.documentNumber}
                />
                <InfoCell
                  label="Departemen"
                  value={selected.document.department?.name || "—"}
                />
                <InfoCell
                  label="Jenis Dokumen"
                  value={selected.document.documentType.name}
                />
                <InfoCell
                  label="Diajukan Oleh"
                  value={selected.submittedBy.fullName}
                />
                <InfoCell
                  label="Tanggal Pengajuan"
                  value={formatDate(selected.submittedAt)}
                />
                <InfoCell
                  label="Tanggal Selesai"
                  value={formatDate(selected.completedAt)}
                />
                <InfoCell
                  label="Tanggal Dokumen"
                  value={formatShortDate(selected.documentDate)}
                />
                <InfoCell
                  label="Masa Berlaku Sampai"
                  value={formatShortDate(selected.expiredAt)}
                />
              </div>
            </section>

            {/* WORKFLOW INFORMATION */}

            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="mb-4 flex items-center gap-2">
                <Workflow size={18} className="text-edw-teal" />
                <h2 className="font-bold text-edw-navy">Workflow Approval</h2>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <InfoCell label="Nama Workflow" value={selected.workflowName} />
                <InfoCell
                  label="Versi Workflow"
                  value={`Version ${selected.workflowVersion}`}
                />
              </div>

              <p className="mt-3 text-xs text-slate-500">
                Informasi workflow menggunakan snapshot saat pengajuan dibuat.
              </p>
            </section>

            {/* CHANGE NOTES */}

            {selected.changeNotes && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5">
                <h2 className="font-bold text-edw-navy">Catatan Perubahan</h2>
                <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-600">
                  {selected.changeNotes}
                </p>
              </section>
            )}

            {/* APPROVAL TIMELINE */}

            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="mb-5 flex items-center gap-2">
                <History size={18} className="text-edw-teal" />
                <h2 className="font-bold text-edw-navy">
                  Timeline Aktivitas Approval
                </h2>
              </div>

              {selected.actionLogs.length > 0 ? (
                <ol className="space-y-5">
                  {selected.actionLogs.map((log, index) => (
                    <li key={log.id} className="relative flex gap-4">
                      <div className="flex flex-col items-center">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-edw-teal">
                          {log.action === "APPROVE" ? (
                            <CheckCircle2 size={18} />
                          ) : log.action === "REJECT" ? (
                            <XCircle size={18} />
                          ) : log.action === "RETURN_TO_SUBMITTER" ? (
                            <RotateCcw size={18} />
                          ) : (
                            <History size={18} />
                          )}
                        </div>

                        {index !== selected.actionLogs.length - 1 && (
                          <div className="mt-2 min-h-8 w-px flex-1 bg-slate-200" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 pb-2">
                        <p className="text-sm font-bold text-edw-navy">
                          {actionText[log.action] || log.action}
                        </p>

                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <UserRound size={13} />
                            {log.actor.fullName}
                          </span>

                          <span className="inline-flex items-center gap-1">
                            <Clock3 size={13} />
                            {formatDate(log.createdAt)}
                          </span>
                        </div>

                        {(log.fromStepOrder !== null ||
                          log.targetStepOrder !== null) && (
                          <p className="mt-2 text-xs text-slate-500">
                            {log.fromStepOrder !== null
                              ? `Dari tahap ${log.fromStepOrder}`
                              : ""}
                            {log.fromStepOrder !== null &&
                            log.targetStepOrder !== null
                              ? " → "
                              : ""}
                            {log.targetStepOrder !== null
                              ? `Ke tahap ${log.targetStepOrder}`
                              : ""}
                          </p>
                        )}

                        {log.comments?.trim() && (
                          <div className="mt-3 rounded-lg border border-slate-100 bg-slate-50 p-3">
                            <p className="text-xs font-semibold text-slate-500">
                              Catatan
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
                              {log.comments}
                            </p>
                          </div>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="rounded-xl bg-slate-50 p-6 text-center">
                  <Clock3 size={24} className="mx-auto text-slate-300" />
                  <p className="mt-2 text-sm text-slate-500">
                    Belum ada aktivitas approval.
                  </p>
                </div>
              )}
            </section>

            {/* WORKFLOW STEPS */}

            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="mb-4 flex items-center gap-2">
                <Workflow size={18} className="text-edw-teal" />
                <h2 className="font-bold text-edw-navy">Tahapan Workflow</h2>
              </div>

              <div className="space-y-3">
                {selected.steps.map((step) => (
                  <div
                    key={step.id}
                    className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-sm font-bold text-edw-teal shadow-sm">
                        {step.stepOrder}
                      </div>

                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-edw-navy">
                          {step.stepName}
                        </p>

                        <p className="mt-1 text-xs text-slate-500">
                          {step.approverRole?.name || "Approver"}
                        </p>

                        {step.actedBy && (
                          <p className="mt-1 text-xs text-slate-500">
                            Diproses oleh {step.actedBy.fullName}
                          </p>
                        )}

                        {step.actedAt && (
                          <p className="mt-1 text-xs text-slate-400">
                            {formatDate(step.actedAt)}
                          </p>
                        )}

                        {step.comments?.trim() && (
                          <p className="mt-2 whitespace-pre-wrap text-xs text-slate-600">
                            Catatan: {step.comments}
                          </p>
                        )}
                      </div>
                    </div>

                    <span
                      className={`w-fit shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${getStepStatusStyle(
                        step.status,
                      )}`}
                    >
                      {stepStatusText[step.status] || step.status}
                    </span>
                  </div>
                ))}

                {selected.steps.length === 0 && (
                  <p className="py-6 text-center text-sm text-slate-500">
                    Tidak ada informasi tahapan workflow.
                  </p>
                )}
              </div>
            </section>

            <button
              type="button"
              onClick={backFromDetail}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft size={16} />
              Kembali ke Approval History
            </button>
          </>
        )}
      </div>
    );
  }

  // ==========================================
  // LIST VIEW
  // ==========================================

  const summary = response?.summary;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* PAGE HEADER */}

      <header>
        <p className="text-sm font-semibold text-edw-teal">
          Document Governance
        </p>

        <h1 className="mt-1 text-2xl font-bold text-edw-navy">
          Approval History
        </h1>

        <p className="mt-2 text-sm text-slate-500">
          Rekap seluruh pengajuan dan riwayat proses persetujuan dokumen.
        </p>
      </header>

      {/* SUMMARY CARDS */}

      <section
        className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5"
        aria-label="Ringkasan approval"
      >
        <SummaryCard
          label="Total Pengajuan"
          value={summary?.total}
          icon={FileText}
          accent="bg-slate-100 text-slate-600"
        />

        <SummaryCard
          label="Dalam Proses"
          value={summary?.IN_PROGRESS}
          icon={Clock3}
          accent="bg-blue-50 text-blue-600"
        />

        <SummaryCard
          label="Disetujui"
          value={summary?.APPROVED}
          icon={CheckCircle2}
          accent="bg-emerald-50 text-emerald-600"
        />

        <SummaryCard
          label="Ditolak"
          value={summary?.REJECTED}
          icon={XCircle}
          accent="bg-rose-50 text-rose-600"
        />

        <SummaryCard
          label="Dikembalikan"
          value={summary?.RETURNED}
          icon={RotateCcw}
          accent="bg-amber-50 text-amber-600"
        />
      </section>

      {/* FILTERS */}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-bold text-edw-navy">Filter Approval</h2>
            <p className="mt-1 text-xs text-slate-500">
              Gunakan filter untuk menemukan pengajuan tertentu.
            </p>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-edw-teal hover:underline"
            >
              <RotateCcw size={14} />
              Reset Filter
            </button>
          )}
        </div>

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {/* SEARCH */}

          <div className="relative xl:col-span-2">
            <Search
              size={17}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />

            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Cari nomor dokumen, judul, atau pengaju..."
              className="w-full rounded-lg border border-slate-200 py-2.5 pl-10 pr-3 text-sm outline-none transition focus:border-edw-teal"
            />
          </div>

          {/* STATUS */}

          <select
            value={status}
            onChange={(event) => {
              setPage(1);
              setStatus(event.target.value);
            }}
            className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
          >
            <option value="ALL">Semua Status</option>
            {Object.entries(statusText).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>

          {/* WORKFLOW */}

          <input
            value={workflow}
            onChange={(event) => {
              setPage(1);
              setWorkflow(event.target.value);
            }}
            placeholder="Nama workflow..."
            className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
          />

          {/* FROM DATE */}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">
              Dari Tanggal Pengajuan
            </label>
            <input
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(event) => {
                setPage(1);
                setFromDate(event.target.value);
              }}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
            />
          </div>

          {/* TO DATE */}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">
              Sampai Tanggal Pengajuan
            </label>
            <input
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(event) => {
                setPage(1);
                setToDate(event.target.value);
              }}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-edw-teal"
            />
          </div>
        </div>
      </section>

      {/* HISTORY TABLE */}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-2 border-b border-slate-100 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-bold text-edw-navy">Daftar Riwayat Approval</h2>
            <p className="mt-1 text-xs text-slate-500">
              Setiap baris mewakili satu pengajuan approval.
            </p>
          </div>

          <span className="text-xs text-slate-500">
            {response?.total ?? 0} pengajuan ditemukan
          </span>
        </div>

        {error && (
          <div
            role="alert"
            className="m-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700"
          >
            <AlertCircle size={17} />
            {error}
          </div>
        )}

        {loading ? (
          <div className="p-12 text-center">
            <div className="mx-auto h-7 w-7 animate-spin rounded-full border-2 border-slate-200 border-t-edw-teal" />
            <p className="mt-3 text-sm text-slate-500">
              Memuat Approval History...
            </p>
          </div>
        ) : !response?.data.length ? (
          <div className="p-12 text-center">
            <FileText size={34} className="mx-auto text-slate-300" />

            <p className="mt-3 text-sm font-semibold text-edw-navy">
              Tidak Ada Riwayat Approval
            </p>

            <p className="mt-1 text-xs text-slate-500">
              Belum ada pengajuan yang sesuai dengan pencarian dan filter.
            </p>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 text-xs font-semibold text-edw-teal hover:underline"
              >
                Hapus semua filter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* TABLE */}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left">
                <thead className="bg-slate-50">
                  <tr className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="px-5 py-4">Dokumen</th>
                    <th className="px-5 py-4">Workflow</th>
                    <th className="px-5 py-4">Pengaju</th>
                    <th className="px-5 py-4">Tanggal Pengajuan</th>
                    <th className="px-5 py-4">Status</th>
                    <th className="px-5 py-4 text-right">Detail</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {response.data.map((request) => (
                    <tr
                      key={request.id}
                      className="transition hover:bg-slate-50/70"
                    >
                      {/* DOCUMENT */}

                      <td className="max-w-[300px] px-5 py-4">
                        <div className="flex items-start gap-3">
                          <div className="mt-0.5 rounded-lg bg-teal-50 p-2 text-edw-teal">
                            <FileText size={17} />
                          </div>

                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-edw-navy">
                              {request.document.title}
                            </p>

                            <p className="mt-1 text-xs text-slate-500">
                              {request.document.documentNumber}
                            </p>

                            <p className="mt-1 text-xs text-slate-400">
                              {request.document.documentType.name}
                              {request.document.department
                                ? ` · ${request.document.department.name}`
                                : ""}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* WORKFLOW */}

                      <td className="px-5 py-4">
                        <p className="text-sm font-medium text-slate-700">
                          {request.workflowName}
                        </p>
                        <p className="mt-1 text-xs text-slate-400">
                          Version {request.workflowVersion}
                        </p>
                      </td>

                      {/* SUBMITTER */}

                      <td className="px-5 py-4">
                        <p className="inline-flex items-center gap-1.5 text-sm text-slate-700">
                          <UserRound size={14} className="text-slate-400" />
                          {request.submittedBy.fullName}
                        </p>
                      </td>

                      {/* SUBMITTED DATE */}

                      <td className="px-5 py-4">
                        <p className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-slate-600">
                          <CalendarDays size={14} className="text-slate-400" />
                          {formatShortDate(request.submittedAt)}
                        </p>
                      </td>

                      {/* STATUS */}

                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold ${getStatusStyle(
                            request.status,
                          )}`}
                        >
                          {statusText[request.status] || request.status}
                        </span>
                      </td>

                      {/* DETAIL */}

                      <td className="px-5 py-4 text-right">
                        <button
                          type="button"
                          onClick={() => openDetail(request.id)}
                          className="rounded-lg bg-edw-navy px-3 py-2 text-xs font-semibold text-white transition hover:bg-edw-teal"
                        >
                          Lihat Detail
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* PAGINATION */}

            <footer className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs text-slate-500">
                Menampilkan{" "}
                {response.total === 0 ? 0 : (page - 1) * response.limit + 1}
                {" - "}
                {Math.min(page * response.limit, response.total)}
                {" dari "}
                {response.total} pengajuan
              </p>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  aria-label="Halaman sebelumnya"
                  disabled={loading || page <= 1}
                  onClick={() => setPage((value) => Math.max(1, value - 1))}
                  className="rounded-lg border border-slate-200 p-2 transition hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft size={16} />
                </button>

                <span className="text-xs font-medium text-slate-600">
                  Halaman {page} dari {Math.max(response.totalPages || 1, 1)}
                </span>

                <button
                  type="button"
                  aria-label="Halaman berikutnya"
                  disabled={loading || page >= (response.totalPages || 1)}
                  onClick={() => setPage((value) => value + 1)}
                  className="rounded-lg border border-slate-200 p-2 transition hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
