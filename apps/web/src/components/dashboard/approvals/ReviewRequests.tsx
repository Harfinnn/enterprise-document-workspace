import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileText,
  Search,
} from "lucide-react";
import { apiFetch } from "../../../services/api";
import DocumentPreview from "../document-workspace/DocumentPreview";
import { CustomSelect, type SelectOption } from "../../ui/CustomSelect";

import { toast } from "sonner";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

type ActionLog = {
  id: string;
  action: string;
  comments: string;
  createdAt: string;
  fromStepOrder: number | null;
  targetStepOrder: number | null;
  actor: {
    id: string;
    fullName: string;
    userRoles: { role: { code: string; name: string } }[];
  };
};

type ReviewRequest = {
  id: string;
  status: string;
  submittedAt: string;
  completedAt: string | null;
  documentDate: string | null;
  revisionType: string | null;
  changeNotes: string | null;
  currentStepOrder: number;
  document: {
    id: string;
    documentNumber: string;
    title: string;
    department: { id: string; name: string; code: string } | null;
    documentType: { id: string; name: string; code: string };
    status?: string;
    currentMajorVersion?: number;
    currentMinorVersion?: number;
  };
  submittedBy: { id: string; fullName: string };
  workingCopy?: {
    id: string;
    originalFileName: string;
    mimeType: string;
    status: string;
  } | null;
  canEditReturnedRevision?: boolean;
  workflow: { id: string | null; name: string; version: number };
  steps: {
    id: string;
    stepOrder: number;
    stepName: string;
    status: string;
    actedAt: string | null;
    approverRole: { code: string; name: string } | null;
    actedBy: { id: string; fullName: string } | null;
  }[];
  actionLogs: ActionLog[];
};

function InfoCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-50 p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-semibold text-edw-navy">{value}</p>
    </div>
  );
}

type ListResponse = {
  data: ReviewRequest[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  scope: "OWN_DEPARTMENT" | "ALL_DEPARTMENTS";
  summary: Record<string, number>;
};

const statusText: Record<string, string> = {
  IN_PROGRESS: "Menunggu Review",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  RETURNED: "Dikembalikan",
  CANCELLED: "Dibatalkan",
};

const statusOptions: SelectOption[] = [
  { value: "ALL", label: "Semua status" },
  ...Object.entries(statusText).map(([value, label]) => ({ value, label })),
];

const actionText: Record<string, string> = {
  APPROVE: "APPROVE",
  REJECT: "REJECT",
  RETURN_TO_SUBMITTER: "RETURN",
  ROLLBACK_TO_PREVIOUS: "ROLLBACK",
};

const formatDate = (value: string) =>
  new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));

export default function ReviewRequests() {
  const [response, setResponse] = useState<ListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const initialQuery = new URLSearchParams(window.location.search);
  const [searchInput, setSearchInput] = useState(
    initialQuery.get("reviewSearch") || "",
  );
  const [search, setSearch] = useState(initialQuery.get("reviewSearch") || "");
  const [status, setStatus] = useState(
    initialQuery.get("reviewStatus") || "ALL",
  );
  const [page, setPage] = useState(
    Math.max(1, Number(initialQuery.get("reviewPage")) || 1),
  );
  const [selected, setSelected] = useState<ReviewRequest | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("reviewRequest"),
  );
  const [detailError, setDetailError] = useState("");
  const [editingRevision, setEditingRevision] = useState(false);
  const detailHistoryEntry = useRef(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      setSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;

    const loadRequests = async () => {
      try {
        setLoading(true);
        setError("");

        const query = new URLSearchParams({
          page: String(page),
          limit: "10",
          status,
        });

        if (search) query.set("search", search);

        const result = await apiFetch(
          `${API_URL}/approvals/review-requests?${query.toString()}`,
        );

        const body = await result.json().catch(() => null);

        if (!result.ok) {
          throw new Error(body?.message || "Gagal memuat Review Requests.");
        }

        if (active) {
          setResponse(body as ListResponse);
        }
      } catch (cause) {
        if (active) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Gagal memuat Review Requests.",
          );
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };

    void loadRequests();

    return () => {
      active = false;
    };
  }, [page, search, status]);

  useEffect(() => {
    if (!detailId) return;

    let active = true;

    const fetchDetail = async () => {
      try {
        const result = await apiFetch(
          `${API_URL}/approvals/review-requests/${detailId}`,
        );

        const body = await result.json().catch(() => null);

        if (!result.ok) {
          throw new Error(
            body?.message ||
              "Pengajuan tidak ditemukan atau tidak dapat diakses.",
          );
        }

        if (active) {
          setSelected(body as ReviewRequest);
          setDetailError("");
        }
      } catch (cause) {
        if (active) {
          setDetailError(
            cause instanceof Error
              ? cause.message
              : "Pengajuan tidak ditemukan atau tidak dapat diakses.",
          );
        }
      } finally {
        if (active) {
          setDetailLoading(false);
        }
      }
    };

    void fetchDetail();

    return () => {
      active = false;
    };
  }, [detailId]);

  useEffect(() => {
    const syncDetailUrl = () => {
      const id = new URLSearchParams(window.location.search).get(
        "reviewRequest",
      );
      detailHistoryEntry.current = Boolean(id);
      setDetailId(id);
    };
    window.addEventListener("popstate", syncDetailUrl);
    return () => window.removeEventListener("popstate", syncDetailUrl);
  }, []);

  const openDetail = (id: string) => {
    const url = new URL(window.location.href);
    if (search) url.searchParams.set("reviewSearch", search);
    if (status !== "ALL") url.searchParams.set("reviewStatus", status);
    if (page > 1) url.searchParams.set("reviewPage", String(page));
    url.searchParams.set("reviewRequest", id);
    window.history.pushState({ reviewRequest: id }, "", url);
    detailHistoryEntry.current = true;
    setDetailId(id);
  };

  const backFromDetail = () => {
    if (detailHistoryEntry.current) {
      detailHistoryEntry.current = false;
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("reviewRequest");
    window.history.replaceState({}, "", url);
    setDetailId(null);
  };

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
            Review Requests
          </button>
          <span>/</span>
          <span className="truncate text-edw-navy">Detail Pengajuan</span>
        </nav>
        {detailLoading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
            Memuat detail pengajuan…
          </div>
        ) : detailError || !selected ? (
          <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center">
            <p className="text-sm text-rose-700">
              {detailError || "Pengajuan tidak ditemukan."}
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
            <header className="flex flex-col gap-4 rounded-2xl bg-edw-navy p-6 text-white sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-edw-cyan">
                  {selected.document.documentNumber} ·{" "}
                  {selected.document.department?.name || "Department"}
                </p>
                <h1 className="mt-1 text-2xl font-bold">
                  {selected.document.title}
                </h1>
                <p className="mt-2 text-sm text-slate-300">
                  {selected.document.documentType.name} · Revisi{" "}
                  {selected.revisionType || "—"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="w-fit rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold">
                  {statusText[selected.status] || selected.status}
                </span>

                {selected.canEditReturnedRevision && selected.workingCopy && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRevision(true);
                    }}
                    className="rounded-lg bg-edw-cyan px-4 py-2 text-sm font-bold text-edw-navy transition hover:bg-white"
                  >
                    Edit Revision
                  </button>
                )}
              </div>
            </header>

            {editingRevision && selected.workingCopy && (
              <DocumentPreview
                documentId={selected.document.id}
                documentName={selected.document.title}
                workingCopyId={selected.workingCopy.id}
                fileName={selected.workingCopy.originalFileName}
                mimeType={selected.workingCopy.mimeType}
                mode="edit"
                canEditWorkingCopy
                canSubmitRevision={false}
                allowApprovalSubmit={false}
                returnedRevision={{
                  documentDate: selected.documentDate,
                  expiredAt: null,
                  revisionType: selected.revisionType,
                  changeNotes: selected.changeNotes,
                }}
                onResubmitted={(approvalRequestId) => {
                  setEditingRevision(false);

                  toast.success("Revisi berhasil dikirim kembali.", {
                    description: `Nomor pengajuan baru: ${approvalRequestId}`,
                  });

                  void (async () => {
                    setDetailLoading(true);

                    try {
                      const result = await apiFetch(
                        `${API_URL}/approvals/review-requests/${selected.id}`,
                      );

                      const body = await result.json().catch(() => null);

                      if (!result.ok) {
                        throw new Error(
                          body?.message ||
                            "Gagal memperbarui detail pengajuan.",
                        );
                      }

                      setSelected(body as ReviewRequest);
                    } catch (cause) {
                      setDetailError(
                        cause instanceof Error
                          ? cause.message
                          : "Gagal memperbarui detail pengajuan.",
                      );
                    } finally {
                      setDetailLoading(false);
                    }
                  })();
                }}
                onClose={() => setEditingRevision(false)}
              />
            )}
            <section className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 xl:grid-cols-3">
              <InfoCell
                label="Pengajuan"
                value={selected.submittedBy.fullName}
              />
              <InfoCell label="Workflow" value={selected.workflow.name} />
              <InfoCell
                label="Diajukan"
                value={formatDate(selected.submittedAt)}
              />
              <InfoCell
                label="Tanggal Dokumen"
                value={
                  selected.documentDate
                    ? formatDate(selected.documentDate)
                    : "—"
                }
              />
              <InfoCell
                label="Versi Saat Ini"
                value={`v${selected.document.currentMajorVersion ?? "—"}.${selected.document.currentMinorVersion ?? "—"}`}
              />
              <InfoCell
                label="Status Dokumen"
                value={selected.document.status || "—"}
              />
            </section>
            {selected.changeNotes && (
              <section className="rounded-2xl border border-slate-200 bg-white p-5">
                <h2 className="font-bold text-edw-navy">Catatan Revisi</h2>
                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">
                  {selected.changeNotes}
                </p>
              </section>
            )}
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="font-bold text-edw-navy">Approval History</h2>
              {selected.actionLogs.length ? (
                <ol className="mt-4 space-y-4">
                  {selected.actionLogs.map((log) => (
                    <li
                      key={log.id}
                      className="border-l-2 border-edw-cyan pl-4"
                    >
                      <p className="text-sm font-semibold text-edw-navy">
                        {log.actor.userRoles
                          .map(({ role }) => role.name || role.code)
                          .join(", ") || "Approver"}{" "}
                        — {actionText[log.action] || log.action}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {log.actor.fullName} · {formatDate(log.createdAt)}
                      </p>
                      {log.comments?.trim() && (
                        <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                          <strong>Catatan:</strong> {log.comments}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-3 text-sm text-slate-500">
                  Belum ada tindakan approval.
                </p>
              )}
            </section>
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <h2 className="font-bold text-edw-navy">Tahapan Workflow</h2>
              <ol className="mt-3 space-y-2">
                {selected.steps.map((step) => (
                  <li
                    key={step.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3"
                  >
                    <span className="text-sm text-slate-700">
                      {step.stepOrder}. {step.stepName} ·{" "}
                      {step.approverRole?.name || "Approver"}
                    </span>
                    <span className="text-xs text-slate-500">
                      {step.status}
                      {step.actedBy ? ` · ${step.actedBy.fullName}` : ""}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            <button
              type="button"
              onClick={backFromDetail}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Kembali ke Review Requests
            </button>
          </>
        )}
      </div>
    );
  }

  const summary = response?.summary;
  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header>
        <p className="text-sm font-semibold text-edw-teal">Department Review</p>
        <h1 className="mt-1 text-2xl font-bold text-edw-navy">
          Review Requests
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          Daftar pengajuan revisi yang terlihat berdasarkan akses departemen
          Anda.
        </p>
      </header>

      <section
        className="grid grid-cols-2 gap-3 md:grid-cols-5"
        aria-label="Ringkasan pengajuan"
      >
        {[
          ["Total", "total"],
          ["Menunggu", "IN_PROGRESS"],
          ["Disetujui", "APPROVED"],
          ["Ditolak", "REJECTED"],
          ["Dikembalikan", "RETURNED"],
        ].map(([label, key]) => (
          <div
            key={key}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className="mt-2 text-2xl font-bold text-edw-navy">
              {summary?.[key] ?? "—"}
            </p>
          </div>
        ))}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-md">
            <Search
              size={17}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Cari nomor atau nama dokumen"
              className="w-full rounded-lg border border-slate-200 py-2.5 pl-10 pr-3 text-sm outline-none focus:border-edw-teal"
            />
          </div>
          <CustomSelect
            ariaLabel="Filter status permintaan review"
            placeholder="Semua status"
            options={statusOptions}
            value={status}
            onChange={(nextValue) => {
              setPage(1);
              setStatus(nextValue);
            }}
            className="sm:w-48"
            triggerClassName="rounded-lg"
          />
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
          <p className="p-10 text-center text-sm text-slate-500">
            Memuat pengajuan…
          </p>
        ) : !response?.data.length ? (
          <div className="p-12 text-center">
            <FileText size={30} className="mx-auto text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-edw-navy">
              Tidak ada Review Request
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Tidak ada pengajuan yang cocok dengan pencarian dan filter.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {response.data.map((request) => (
              <article
                key={request.id}
                className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-teal-50 px-2 py-1 text-xs font-semibold text-edw-teal">
                      {request.document.documentType.name}
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${request.status === "APPROVED" ? "bg-emerald-50 text-emerald-700" : request.status === "REJECTED" ? "bg-rose-50 text-rose-700" : request.status === "RETURNED" ? "bg-amber-50 text-amber-700" : "bg-blue-50 text-blue-700"}`}
                    >
                      {statusText[request.status] || request.status}
                    </span>
                    {response.scope === "ALL_DEPARTMENTS" &&
                      request.document.department && (
                        <span className="text-xs text-slate-500">
                          {request.document.department.name}
                        </span>
                      )}
                  </div>
                  <h2 className="mt-2 truncate text-base font-bold text-edw-navy">
                    {request.document.title}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {request.document.documentNumber} · Revisi{" "}
                    {request.revisionType || "—"} · Diajukan oleh{" "}
                    {request.submittedBy.fullName}
                  </p>
                  <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-slate-500">
                    <Clock3 size={14} />
                    {formatDate(request.submittedAt)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={detailLoading}
                  onClick={() => void openDetail(request.id)}
                  className="shrink-0 rounded-lg bg-edw-navy px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal disabled:opacity-50"
                >
                  Lihat detail &amp; history
                </button>
              </article>
            ))}
          </div>
        )}

        <footer className="flex items-center justify-between border-t border-slate-100 px-4 py-3">
          <p className="text-xs text-slate-500">
            {response ? `${response.total} pengajuan` : ""}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Halaman sebelumnya"
              disabled={page <= 1 || loading}
              onClick={() => setPage((value) => value - 1)}
              className="rounded-lg border border-slate-200 p-2 disabled:opacity-40"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="text-xs text-slate-500">
              {page} / {Math.max(response?.totalPages || 1, 1)}
            </span>
            <button
              type="button"
              aria-label="Halaman berikutnya"
              disabled={loading || page >= (response?.totalPages || 1)}
              onClick={() => setPage((value) => value + 1)}
              className="rounded-lg border border-slate-200 p-2 disabled:opacity-40"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
