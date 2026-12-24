import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Inbox,
  Search,
  RefreshCw,
  FileText,
  Clock3,
  UserRound,
  Building2,
  LoaderCircle,
  AlertCircle,
  CheckCircle2,
  Check,
  XCircle,
  CornerUpLeft,
} from "lucide-react";

import { apiFetch } from "../../../services/api";
import DocumentPreview from "../document-workspace/DocumentPreview";
import { CustomSelect, type SelectOption } from "../../ui/CustomSelect";

import { toast } from "sonner";

import BackButton from "../../ui/BackButton";

const HISTORY_ACTION_OPTIONS: SelectOption[] = [
  { value: "ALL", label: "Semua tindakan" },
  { value: "APPROVE", label: "Approve" },
  { value: "REJECT", label: "Reject" },
  { value: "RETURN_TO_SUBMITTER", label: "Return" },
  { value: "ROLLBACK_TO_PREVIOUS", label: "Rollback" },
];

const HISTORY_STATUS_OPTIONS: SelectOption[] = [
  { value: "ALL", label: "Semua status" },
  { value: "IN_PROGRESS", label: "Dalam proses" },
  { value: "APPROVED", label: "Disetujui" },
  { value: "REJECTED", label: "Ditolak" },
  { value: "RETURNED", label: "Dikembalikan" },
  { value: "CANCELLED", label: "Dibatalkan" },
];

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

interface ApprovalStep {
  id: string;
  stepOrder: number;
  stepName: string;
  actionType: string;
  status: string;
  approverRole?: {
    id: string;
    code: string;
    name: string;
  } | null;
  assignedUser?: {
    id: string;
    fullName: string;
  } | null;
  actedBy?: {
    id: string;
    fullName: string;
  } | null;
}

interface ApprovalActionLog {
  id: string;
  action: string;
  comments: string;
  createdAt: string;
  actor: {
    id: string;
    fullName: string;
    userRoles?: { role: { code: string; name: string } }[];
  };
}

interface ApprovalItem {
  id: string;
  status: string;
  submittedAt: string;
  documentDate: string | null;
  expiredAt: string | null;
  revisionType: string | null;
  changeNotes: string | null;
  currentStepOrder: number;

  document: {
    id: string;
    documentNumber: string;
    title: string;
    workspaceType: string;
    department: {
      id: string;
      name: string;
    } | null;
    documentType: {
      id: string;
      name: string;
      code: string;
    };
  };

  submittedBy: {
    id: string;
    fullName: string;
    email: string;
  };

  workflow: {
    id: string | null;
    name: string;
    version: number;
  };

  workingCopy: {
    id: string;
    originalFileName: string;
    status: string;
  } | null;

  currentStep: ApprovalStep | null;
  steps: ApprovalStep[];
  actionLogs?: ApprovalActionLog[];
  totalSteps: number;
  completedSteps: number;
}

interface ApprovalDetail {
  id: string;
  status: string;
  submittedAt: string;
  changeNotes?: string | null;

  document: {
    id: string;
    documentNumber: string;
    title: string;
    department?: {
      id: string;
      name: string;
    } | null;
    documentType?: {
      id: string;
      name: string;
    } | null;
  };

  submittedBy?: {
    id: string;
    fullName: string;
  };

  workflow?: {
    id: string | null;
    name: string;
    version: number;
  };

  workingCopy?: {
    id: string;
    originalFileName: string;
    status: string;
  } | null;

  steps: ApprovalStep[];
  actionLogs?: ApprovalActionLog[];
}

interface ApprovalInboxResponse {
  data: ApprovalItem[];
  total: number;
  recentDecisions?: RecentDecision[];
  returnedRequests?: ReturnedRevisionRequest[];
}

interface ReturnedRevisionRequest {
  id: string;
  status: string;
  submittedAt: string;
  completedAt: string | null;
  documentDate: string | null;
  expiredAt: string | null;
  revisionType: string | null;
  changeNotes: string | null;
  document: {
    id: string;
    documentNumber: string;
    title: string;
  };
  workingCopy: {
    id: string;
    originalFileName: string;
    mimeType: string;
    status: string;
  };
  actionLogs: {
    comments: string;
    createdAt: string;
    actor: { fullName: string };
  }[];
}

interface RecentDecision {
  id: string;
  status: string;
  revisionType: string | null;
  completedAt: string | null;
  document: { documentNumber: string; title: string };
  decision: {
    action: string;
    comments: string;
    createdAt: string;
    actor: { id: string; fullName: string };
  } | null;
  actionLogs: ApprovalActionLog[];
}

const formatDate = (value: string) => {
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
};

const formatDateOnly = (value: string | null) => {
  if (!value) return "-";

  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
};

const actionLabel = (action: string) =>
  ({
    APPROVE: "APPROVE",
    REJECT: "REJECT",
    RETURN_TO_SUBMITTER: "RETURN",
    ROLLBACK_TO_PREVIOUS: "ROLLBACK",
  })[action] || action;

function ApprovalHistory({ logs }: { logs: ApprovalActionLog[] }) {
  if (!logs.length) return null;
  return (
    <section
      className="mt-4 border-t border-slate-100 pt-3"
      aria-label="Approval History"
    >
      <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
        Riwayat Approval
      </h4>
      <ol className="space-y-3">
        {logs.map((log) => {
          const roles =
            log.actor.userRoles
              ?.map(({ role }) => role.name || role.code)
              .filter(Boolean) || [];
          return (
            <li key={log.id} className="border-l-2 border-edw-cyan pl-3">
              <p className="text-xs font-semibold text-edw-navy">
                {roles.join(", ") || "Approver"} — {actionLabel(log.action)}
                <span className="ml-2 font-normal text-slate-500">
                  {formatDate(log.createdAt)}
                </span>
              </p>
              <p className="mt-1 text-xs text-slate-600">
                {log.actor.fullName}
              </p>
              {log.comments?.trim() && (
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
                  <span className="font-semibold">Catatan:</span> {log.comments}
                </p>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function ManagementHistoryTimeline({
  entries,
  onOpenDetail,
  loadingDetailId,
}: {
  entries: ManagementHistoryEntry[];
  onOpenDetail: (id: string) => void;
  loadingDetailId: string | null;
}) {
  return (
    <section
      className="mt-4 border-t border-slate-100 pt-3"
      aria-label="Approval History"
    >
      <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
        Riwayat Approval
      </h4>
      <ol className="space-y-3">
        {entries.map((entry) => (
          <li key={entry.id} className="border-l-2 border-edw-cyan pl-3">
            <p className="text-xs font-semibold text-edw-navy">
              {entry.step.approverRole} — {actionLabel(entry.action)}
              <span className="ml-2 font-normal text-slate-500">
                {formatDate(entry.actedAt)}
              </span>
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Tahap {entry.step.order}: {entry.step.name}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Status request: {entry.status}
            </p>
            <button
              type="button"
              onClick={() => onOpenDetail(entry.id)}
              className="mt-1 text-xs font-semibold text-edw-teal underline"
            >
              {loadingDetailId === entry.id ? "Memuat…" : "Detail tindakan"}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

type DecisionAction = "approve" | "reject" | "return" | "rollback";

interface ApprovalInboxProps {
  actorName?: string;
  roles?: string[];
  permissions?: string[];
}

interface ManagementHistoryEntry {
  id: string;
  approvalRequestId: string;
  status: string;
  completedAt: string | null;
  workflow: { id: string | null; name: string; version: number };
  action: string;
  actedAt: string;
  step: { order: number; name: string; status: string; approverRole: string };
  document: { id: string; documentNumber: string; title: string };
}

const initialApprovalRequestId = new URLSearchParams(
  window.location.search,
).get("approvalRequest");

export default function ApprovalInbox({
  actorName = "Document Control",
  roles = [],
  permissions = [],
}: ApprovalInboxProps) {
  const canSeeManagementHistory =
    roles.includes("MANAGEMENT") &&
    permissions.includes("workflow.history.read");

  console.log("[Approval History Debug]", {
    roles,
    permissions,
    canSeeManagementHistory,
  });

  const [history, setHistory] = useState<ManagementHistoryEntry[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historySearch, setHistorySearch] = useState("");
  const [historySearchQuery, setHistorySearchQuery] = useState("");
  const [historyAction, setHistoryAction] = useState("ALL");
  const [historyStatus, setHistoryStatus] = useState("ALL");
  const [historyLoading, setHistoryLoading] = useState(canSeeManagementHistory);
  const [historyError, setHistoryError] = useState("");
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
  const [historyDetailId, setHistoryDetailId] = useState<string | null>(null);
  const [historyDetail, setHistoryDetail] =
    useState<ManagementHistoryEntry | null>(null);
  const [historyDetailLoading, setHistoryDetailLoading] = useState(false);
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [returnedRequests, setReturnedRequests] = useState<
    ReturnedRevisionRequest[]
  >([]);
  const [editingReturned, setEditingReturned] =
    useState<ReturnedRevisionRequest | null>(null);
  const [recentDecisions, setRecentDecisions] = useState<RecentDecision[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [stepFilter, setStepFilter] = useState("ALL");
  const [decision, setDecision] = useState<{
    item: ApprovalItem;
    action: DecisionAction;
  } | null>(null);
  const [decisionComments, setDecisionComments] = useState("");
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const [detail, setDetail] = useState<ApprovalDetail | null>(null);

  const [detailLoading, setDetailLoading] = useState(
    Boolean(initialApprovalRequestId),
  );

  const [detailId, setDetailId] = useState<string | null>(
    initialApprovalRequestId,
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setHistoryPage(1);
      setHistorySearchQuery(historySearch.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [historySearch]);

  useEffect(() => {
    if (!canSeeManagementHistory) return;
    let active = true;
    const loadHistory = async () => {
      setHistoryLoading(true);
      setHistoryError("");
      try {
        const query = new URLSearchParams({
          page: String(historyPage),
          limit: "10",
          action: historyAction,
          status: historyStatus,
        });
        if (historySearchQuery) query.set("search", historySearchQuery);
        const response = await apiFetch(
          `${API_URL}/approvals/management-history?${query.toString()}`,
        );
        const body = await response.json().catch(() => null);
        if (!response.ok)
          throw new Error(body?.message || "Gagal memuat Riwayat Persetujuan.");
        if (active) {
          setHistory(Array.isArray(body?.data) ? body.data : []);
          setHistoryTotal(Number(body?.total) || 0);
        }
      } catch (cause) {
        if (active)
          setHistoryError(
            cause instanceof Error
              ? cause.message
              : "Gagal memuat Riwayat Persetujuan.",
          );
      } finally {
        if (active) setHistoryLoading(false);
      }
    };
    void loadHistory();
    return () => {
      active = false;
    };
  }, [
    canSeeManagementHistory,
    historyAction,
    historyPage,
    historySearchQuery,
    historyStatus,
    historyReloadKey,
  ]);

  const openHistoryDetail = async (actionLogId: string) => {
    setHistoryDetailId(actionLogId);
    setHistoryDetailLoading(true);
    setHistoryError("");
    try {
      const response = await apiFetch(
        `${API_URL}/approvals/management-history/${actionLogId}`,
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(body?.message || "Detail riwayat tidak dapat diakses.");
      setHistoryDetail(body as ManagementHistoryEntry);
    } catch (cause) {
      setHistoryError(
        cause instanceof Error
          ? cause.message
          : "Detail riwayat tidak dapat diakses.",
      );
    } finally {
      setHistoryDetailLoading(false);
    }
  };

  const openDetail = (id: string) => {
    const url = new URL(window.location.href);

    url.searchParams.set("approvalRequest", id);

    window.history.pushState({ approvalRequest: id }, "", url);

    setDetail(null);
    setDetailLoading(true);
    setDetailId(id);
  };
  const backFromDetail = () => window.history.back();
  useEffect(() => {
    const sync = () => {
      const nextId = new URLSearchParams(window.location.search).get(
        "approvalRequest",
      );

      setDetail(null);
      setDetailLoading(Boolean(nextId));
      setDetailId(nextId);
    };

    window.addEventListener("popstate", sync);

    return () => {
      window.removeEventListener("popstate", sync);
    };
  }, []);

  useEffect(() => {
    if (!detailId) return;

    let active = true;

    const loadDetail = async () => {
      try {
        const response = await apiFetch(
          `${API_URL}/approvals/requests/${detailId}/detail`,
        );

        const body = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(body?.message || "Pengajuan tidak tersedia.");
        }

        if (active) {
          setDetail(body as ApprovalDetail);
        }
      } catch (cause) {
        if (active) {
          setNotice({
            text:
              cause instanceof Error ? cause.message : "Gagal memuat detail.",
            isError: true,
          });
        }
      } finally {
        if (active) {
          setDetailLoading(false);
        }
      }
    };

    void loadDetail();

    return () => {
      active = false;
    };
  }, [detailId]);

  const fetchInbox = useCallback(async (isRefresh = false, silent = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else if (!silent) {
      setLoading(true);
    }

    try {
      const response = await apiFetch(`${API_URL}/approvals/inbox`);

      if (!response.ok) {
        const result = await response.json().catch(() => null);

        throw new Error(
          result?.message || "Gagal mengambil data Approval Inbox.",
        );
      }

      const result: ApprovalInboxResponse = await response.json();

      setError("");

      setItems(Array.isArray(result.data) ? result.data : []);
      setReturnedRequests(
        Array.isArray(result.returnedRequests) ? result.returnedRequests : [],
      );
      setRecentDecisions(
        Array.isArray(result.recentDecisions) ? result.recentDecisions : [],
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat mengambil data.",
      );
    } finally {
      if (!silent) setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => void fetchInbox(false, true), 12000);
    return () => window.clearInterval(timer);
  }, [fetchInbox]);

  const submitDecision = async () => {
    if (!decision) return;
    const comment = decisionComments.trim();
    if (decision.action !== "approve" && !comment) {
      setNotice({
        text: "Catatan wajib diisi untuk Reject, Rollback, atau Return.",
        isError: true,
      });
      return;
    }

    const rollbackTarget =
      decision.action === "rollback"
        ? [...decision.item.steps]
            .filter(
              (step) =>
                step.stepOrder < decision.item.currentStepOrder &&
                step.status === "APPROVED",
            )
            .sort((left, right) => right.stepOrder - left.stepOrder)[0]
        : null;
    if (decision.action === "rollback" && !rollbackTarget) {
      setNotice({
        text: "Tidak ada tahap sebelumnya yang dapat menjadi tujuan rollback.",
        isError: true,
      });
      return;
    }

    setDecisionBusy(true);
    setNotice(null);
    try {
      const response = await apiFetch(
        `${API_URL}/approvals/requests/${decision.item.id}/${decision.action}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            comments: comment,
            ...(rollbackTarget
              ? { targetStepOrder: rollbackTarget.stepOrder }
              : {}),
          }),
        },
      );
      const result = await response.json().catch(() => null);
      const message = Array.isArray(result?.message)
        ? result.message.join(", ")
        : result?.message || "Keputusan approval gagal disimpan.";
      if (!response.ok) {
        if (response.status === 409) {
          setNotice({ text: message, isError: true });
          setDecision(null);
          await fetchInbox(true);
          if (canSeeManagementHistory)
            setHistoryReloadKey((value) => value + 1);
          return;
        }
        throw new Error(message);
      }

      const processedBy = result?.data?.actedBy?.fullName || actorName;
      const actionName =
        decision.action === "approve"
          ? "Approve"
          : decision.action === "reject"
            ? "Reject"
            : decision.action === "rollback"
              ? "Rollback"
              : "Return";
      toast.success(`${actionName} berhasil disimpan.`, {
        description: `Diproses oleh ${processedBy}.`,
      });
      setDecision(null);
      setDecisionComments("");
      await fetchInbox(true);
      if (canSeeManagementHistory) setHistoryReloadKey((value) => value + 1);
    } catch (err) {
      setNotice({
        text:
          err instanceof Error
            ? err.message
            : "Keputusan approval gagal disimpan.",
        isError: true,
      });
    } finally {
      setDecisionBusy(false);
    }
  };

  useEffect(() => {
    let isMounted = true;

    const loadInbox = async () => {
      try {
        const response = await apiFetch(`${API_URL}/approvals/inbox`);

        if (!response.ok) {
          const result = await response.json().catch(() => null);
          throw new Error(
            result?.message || "Gagal mengambil data Approval Inbox.",
          );
        }

        const result: ApprovalInboxResponse = await response.json();

        if (!isMounted) return;

        setError("");
        setItems(Array.isArray(result.data) ? result.data : []);
        setReturnedRequests(
          Array.isArray(result.returnedRequests) ? result.returnedRequests : [],
        );
        setRecentDecisions(
          Array.isArray(result.recentDecisions) ? result.recentDecisions : [],
        );
      } catch (err) {
        if (!isMounted) return;

        setError(
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat mengambil data.",
        );
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    void loadInbox();

    return () => {
      isMounted = false;
    };
  }, []);

  const stepOptions = useMemo(() => {
    const options = new Map<string, string>();

    items.forEach((item) => {
      if (item.currentStep) {
        options.set(item.currentStep.stepName, item.currentStep.stepName);
      }
    });

    return Array.from(options.values());
  }, [items]);

  const stepFilterOptions = useMemo<SelectOption[]>(
    () => [
      { value: "ALL", label: "Semua Tahapan" },
      ...stepOptions.map((step) => ({ value: step, label: step })),
    ],
    [stepOptions],
  );

  const filteredItems = useMemo(() => {
    const keyword = search.trim().toLowerCase();

    return items.filter((item) => {
      const matchesSearch =
        !keyword ||
        item.document.documentNumber.toLowerCase().includes(keyword) ||
        item.document.title.toLowerCase().includes(keyword) ||
        item.document.documentType.name.toLowerCase().includes(keyword) ||
        item.submittedBy.fullName.toLowerCase().includes(keyword) ||
        (item.document.department?.name || "").toLowerCase().includes(keyword);

      const matchesStep =
        stepFilter === "ALL" || item.currentStep?.stepName === stepFilter;

      return matchesSearch && matchesStep;
    });
  }, [items, search, stepFilter]);

  const managementHistoryGroups = useMemo(() => {
    const groups = new Map<string, ManagementHistoryEntry[]>();
    history.forEach((entry) => {
      const entries = groups.get(entry.document.id) || [];
      entries.push(entry);
      groups.set(entry.document.id, entries);
    });
    return Array.from(groups.values());
  }, [history]);

  if (detailId)
    return (
      <div className="mx-auto max-w-6xl space-y-5">
        <nav className="text-sm text-slate-500">
          <button
            type="button"
            onClick={backFromDetail}
            className="font-semibold text-edw-teal"
          >
            Approval Inbox
          </button>{" "}
          / Detail Pengajuan
        </nav>
        {detailLoading ? (
          <div className="rounded-xl bg-white p-10 text-center">
            Memuat detail…
          </div>
        ) : detail ? (
          <>
            <header className="rounded-2xl bg-edw-navy p-6 text-white">
              <p className="text-xs text-edw-cyan">
                {detail.document?.documentNumber} ·{" "}
                {detail.document?.department?.name || ""}
              </p>
              <h1 className="mt-1 text-2xl font-bold">
                {detail.document?.title}
              </h1>
              <p className="mt-2 text-sm text-slate-300">
                {detail.document?.documentType?.name} · {detail.status}
              </p>
            </header>
            <section className="grid gap-3 rounded-2xl bg-white p-5 sm:grid-cols-2">
              <p>
                Pengaju: <b>{detail.submittedBy?.fullName}</b>
              </p>
              <p>
                Workflow: <b>{detail.workflow?.name}</b>
              </p>
              <p>
                Diajukan:{" "}
                <b>
                  {detail.submittedAt ? formatDate(detail.submittedAt) : "—"}
                </b>
              </p>
              <p>
                Working Copy:{" "}
                <b>{detail.workingCopy?.originalFileName || "—"}</b>
              </p>
              {detail.changeNotes && (
                <p className="sm:col-span-2">
                  Catatan revisi: {detail.changeNotes}
                </p>
              )}
            </section>
            <section className="rounded-2xl bg-white p-5">
              <h2 className="font-bold">Approval History</h2>
              <ApprovalHistory logs={detail.actionLogs || []} />
            </section>
            <section className="rounded-2xl bg-white p-5">
              <h2 className="font-bold">Tahapan Workflow</h2>
              <ol className="mt-3 space-y-2">
                {detail.steps.map((step) => (
                  <li
                    key={step.id}
                    className="rounded-lg bg-slate-50 p-3 text-sm"
                  >
                    {step.stepOrder}. {step.stepName} ·{" "}
                    {step.approverRole?.name || "Approver"} · {step.status}
                    {step.actedBy ? ` · ${step.actedBy.fullName}` : ""}
                  </li>
                ))}
              </ol>
            </section>
            <BackButton
              onClick={backFromDetail}
              ariaLabel="Kembali ke Approval Inbox"
            />
          </>
        ) : (
          <BackButton
            onClick={backFromDetail}
            ariaLabel="Kembali ke Approval Inbox"
          />
        )}
      </div>
    );

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* PAGE HEADER */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-edw-teal">
            <Inbox size={17} />
            Document Governance
          </div>

          <h1 className="mt-2 text-2xl font-bold text-edw-navy">
            Approval Inbox
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            Pengajuan revisi yang menunggu keputusan Document Control.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            void fetchInbox(true);
            if (canSeeManagementHistory)
              setHistoryReloadKey((value) => value + 1);
          }}
          disabled={loading || refreshing}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 shadow-sm transition hover:border-edw-teal hover:text-edw-teal disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {/* SUMMARY */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Menunggu Persetujuan</p>
              <p className="mt-2 text-3xl font-bold text-edw-navy">
                {loading ? "-" : items.length}
              </p>
            </div>

            <div className="rounded-xl bg-teal-50 p-3 text-edw-teal">
              <Inbox size={23} />
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Tahapan Approval</p>
              <p className="mt-2 text-3xl font-bold text-edw-navy">
                {loading ? "-" : stepOptions.length}
              </p>
            </div>

            <div className="rounded-xl bg-blue-50 p-3 text-blue-600">
              <FileText size={23} />
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Hasil Pencarian</p>
              <p className="mt-2 text-3xl font-bold text-edw-navy">
                {loading ? "-" : filteredItems.length}
              </p>
            </div>

            <div className="rounded-xl bg-amber-50 p-3 text-amber-600">
              <Clock3 size={23} />
            </div>
          </div>
        </div>
      </div>

      {/* FILTERS */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-col gap-3 lg:flex-row">
          <div className="relative flex-1">
            <Search
              size={18}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />

            <input
              type="text"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Cari nomor, judul dokumen, pengaju..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-3 pl-10 pr-4 text-sm outline-none transition focus:border-edw-teal focus:bg-white focus:ring-2 focus:ring-teal-100"
            />
          </div>

          <CustomSelect
            ariaLabel="Filter tahapan approval"
            placeholder="Semua Tahapan"
            options={stepFilterOptions}
            value={stepFilter}
            onChange={(nextValue) => setStepFilter(nextValue)}
            className="lg:w-56"
            triggerClassName="py-3"
          />
        </div>
      </div>

      {/* ERROR */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-rose-700">
          <AlertCircle size={19} className="mt-0.5 shrink-0" />

          <div>
            <p className="text-sm font-semibold">Gagal memuat Approval Inbox</p>
            <p className="mt-1 text-sm">{error}</p>

            <button
              type="button"
              onClick={() => void fetchInbox()}
              className="mt-2 text-sm font-semibold underline"
            >
              Coba lagi
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${notice.isError ? "border-rose-200 bg-rose-50 text-rose-800" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}
          role="status"
        >
          {notice.isError ? (
            <AlertCircle size={18} className="mt-0.5 shrink-0" />
          ) : (
            <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
          )}
          <p className="flex-1">{notice.text}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Tutup notifikasi"
          >
            ×
          </button>
        </div>
      )}

      {returnedRequests.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm">
          <div className="border-b border-amber-100 bg-amber-50/70 px-5 py-4">
            <h2 className="font-bold text-edw-navy">Revisi Dikembalikan</h2>
            <p className="mt-1 text-xs text-slate-600">
              Dokumen yang dikembalikan kepada Anda untuk diperbaiki.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {returnedRequests.map((request) => {
              const returnLog = request.actionLogs[0];
              const canEditReturnedCopy =
                request.status === "RETURNED" &&
                request.workingCopy.status === "DRAFT";

              return (
                <article key={request.id} className="p-5">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-edw-teal">
                        {request.document.documentNumber} · Revisi{" "}
                        {request.revisionType}
                      </p>
                      <h3 className="mt-1 font-semibold text-edw-navy">
                        {request.document.title}
                      </h3>
                      <p className="mt-2 text-sm text-slate-600">
                        Working Copy:{" "}
                        <b>{request.workingCopy.originalFileName}</b>
                        <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                          {request.workingCopy.status}
                        </span>
                      </p>
                      {request.changeNotes && (
                        <p className="mt-2 text-sm text-slate-600">
                          Catatan revisi: {request.changeNotes}
                        </p>
                      )}
                      <div className="mt-3 rounded-lg border border-amber-100 bg-amber-50/60 p-3">
                        <p className="text-xs font-semibold text-amber-900">
                          Catatan pengembalian
                          {returnLog ? ` · ${returnLog.actor.fullName}` : ""}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-amber-950">
                          {returnLog?.comments ||
                            "Tidak ada komentar pengembalian."}
                        </p>
                        {returnLog && (
                          <p className="mt-1 text-xs text-amber-800">
                            {formatDate(returnLog.createdAt)}
                          </p>
                        )}
                      </div>
                    </div>
                    {canEditReturnedCopy && (
                      <button
                        type="button"
                        onClick={() => setEditingReturned(request)}
                        className="inline-flex shrink-0 items-center justify-center rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700"
                      >
                        Edit Revision
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* APPROVAL LIST */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-bold text-edw-navy">Daftar Pengajuan</h2>
            <p className="mt-1 text-xs text-slate-500">
              Dokumen yang sedang menunggu tindakan approval.
            </p>
          </div>

          <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-edw-teal">
            {filteredItems.length} Pengajuan
          </span>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <LoaderCircle size={32} className="animate-spin text-edw-teal" />
            <p className="mt-3 text-sm text-slate-500">
              Memuat data approval...
            </p>
          </div>
        ) : !error && filteredItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-5 py-20 text-center">
            <div className="rounded-2xl bg-slate-100 p-5 text-slate-400">
              <CheckCircle2 size={34} />
            </div>

            <h3 className="mt-4 font-semibold text-edw-navy">
              {items.length === 0
                ? "Tidak Ada Pengajuan Approval"
                : "Dokumen Tidak Ditemukan"}
            </h3>

            <p className="mt-2 max-w-md text-sm text-slate-500">
              {items.length === 0
                ? "Saat ini belum ada dokumen yang menunggu persetujuan Anda."
                : "Coba ubah kata kunci pencarian atau filter tahapan."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredItems.map((item) => (
              <div
                key={item.id}
                className="p-5 transition hover:bg-slate-50/70"
              >
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(360px,420px)] lg:gap-8">
                  {/* DOCUMENT INFO */}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.revisionType && (
                        <span className="rounded-md bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                          Revisi · {item.revisionType}
                        </span>
                      )}

                      <span className="rounded-md bg-teal-50 px-2.5 py-1 text-xs font-semibold text-edw-teal">
                        {item.document.documentType.name}
                      </span>

                      <span className="break-all text-xs text-slate-400">
                        {item.document.documentNumber}
                      </span>
                    </div>

                    <h3 className="mt-2 text-base font-bold text-edw-navy">
                      {item.document.title}
                    </h3>

                    {item.changeNotes && (
                      <p className="mt-1 line-clamp-2 text-sm text-slate-500">
                        {item.changeNotes}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1.5">
                        <UserRound size={14} />
                        {item.submittedBy.fullName}
                      </span>

                      <span className="inline-flex items-center gap-1.5">
                        <Building2 size={14} />
                        {item.document.department?.name || "Tanpa Departemen"}
                      </span>

                      <span className="inline-flex items-center gap-1.5">
                        <Clock3 size={14} />
                        {formatDate(item.submittedAt)}
                      </span>
                    </div>
                  </div>

                  {/* APPROVAL ACTION AREA */}
                  <div className="min-w-0 space-y-4 lg:border-l lg:border-slate-100 lg:pl-6">
                    {/* PROGRESS */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-semibold text-slate-500">
                          Tahapan Saat Ini
                        </span>

                        <span className="shrink-0 text-xs font-semibold text-edw-teal">
                          {item.completedSteps}/{item.totalSteps} selesai
                        </span>
                      </div>

                      <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-edw-teal transition-all"
                          style={{
                            width: `${
                              item.totalSteps > 0
                                ? (item.completedSteps / item.totalSteps) * 100
                                : 0
                            }%`,
                          }}
                        />
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-edw-navy">
                            {item.currentStep?.stepName ||
                              "Tahapan tidak tersedia"}
                          </p>

                          <p className="text-xs text-slate-500">
                            {item.currentStep?.approverRole?.name || "-"}
                          </p>
                        </div>

                        <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                          Menunggu
                        </span>
                      </div>
                    </div>

                    {/* ACTION BUTTONS */}
                    <div className="border-t border-slate-100 pt-3">
                      <div className="mb-3 text-right text-xs text-slate-400">
                        {formatDateOnly(item.documentDate)}
                      </div>

                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        <button
                          type="button"
                          onClick={() => openDetail(item.id)}
                          className="inline-flex items-center justify-center rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-edw-navy transition hover:bg-slate-50"
                        >
                          Detail
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setDecision({ item, action: "approve" });
                            setDecisionComments("");
                          }}
                          className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700"
                        >
                          <Check size={14} />
                          Approve
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setDecision({ item, action: "reject" });
                            setDecisionComments("");
                          }}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
                        >
                          <XCircle size={14} />
                          Reject
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setDecision({ item, action: "return" });
                            setDecisionComments("");
                          }}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-50"
                        >
                          <CornerUpLeft size={14} />
                          Return
                        </button>

                        {item.steps.some(
                          (step) =>
                            step.stepOrder < item.currentStepOrder &&
                            step.status === "APPROVED",
                        ) && (
                          <button
                            type="button"
                            onClick={() => {
                              setDecision({ item, action: "rollback" });
                              setDecisionComments("");
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded-lg border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50"
                          >
                            <CornerUpLeft size={14} />
                            Rollback
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <ApprovalHistory logs={item.actionLogs || []} />
              </div>
            ))}
          </div>
        )}
      </div>

      {(canSeeManagementHistory || recentDecisions.length > 0) && (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="font-bold text-edw-navy">Keputusan Terbaru</h2>
            <p className="mt-1 text-xs text-slate-500">
              {canSeeManagementHistory
                ? "Riwayat tindakan pada tahap approval DOCUMENT_CONTROL dan MANAGEMENT."
                : "Riwayat revisi yang diproses oleh Document Control."}
            </p>
          </div>
          {canSeeManagementHistory ? (
            <>
              <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row">
                <input
                  aria-label="Cari keputusan terbaru"
                  value={historySearch}
                  onChange={(event) => setHistorySearch(event.target.value)}
                  placeholder="Cari nomor atau judul dokumen"
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
                <CustomSelect
                  ariaLabel="Filter tindakan keputusan terbaru"
                  placeholder="Semua tindakan"
                  options={HISTORY_ACTION_OPTIONS}
                  value={historyAction}
                  onChange={(nextValue) => {
                    setHistoryAction(nextValue);
                    setHistoryPage(1);
                  }}
                  size="sm"
                  className="sm:w-44"
                />
                <CustomSelect
                  ariaLabel="Filter status keputusan terbaru"
                  placeholder="Semua status"
                  options={HISTORY_STATUS_OPTIONS}
                  value={historyStatus}
                  onChange={(nextValue) => {
                    setHistoryStatus(nextValue);
                    setHistoryPage(1);
                  }}
                  size="sm"
                  className="sm:w-44"
                />
              </div>
              {historyError && (
                <div
                  role="alert"
                  className="border-b border-rose-100 bg-rose-50 px-5 py-3 text-sm text-rose-700"
                >
                  {historyError}
                  <button
                    type="button"
                    onClick={() => setHistoryReloadKey((value) => value + 1)}
                    className="ml-3 font-semibold underline"
                  >
                    Coba lagi
                  </button>
                </div>
              )}
              {historyLoading ? (
                <div className="flex items-center justify-center gap-2 p-10 text-sm text-slate-500">
                  <LoaderCircle size={20} className="animate-spin" /> Memuat
                  keputusan terbaru…
                </div>
              ) : history.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-500">
                  Belum ada tindakan approval DOCUMENT_CONTROL atau MANAGEMENT
                  yang cocok dengan filter.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {managementHistoryGroups.map((entries) => {
                    const entry = entries[0];
                    return (
                      <div key={entry.document.id} className="px-5 py-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-edw-navy">
                              {entry.document.documentNumber} ·{" "}
                              {entry.document.title}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              Workflow: {entry.workflow.name} · v
                              {entry.workflow.version}
                            </p>
                            <p className="mt-1 text-xs text-slate-500">
                              {entry.step.approverRole} ·{" "}
                              {formatDate(entry.actedAt)}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${entry.status === "APPROVED" ? "bg-emerald-50 text-emerald-700" : entry.status === "REJECTED" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}
                          >
                            {entry.status === "APPROVED"
                              ? "Approved"
                              : entry.status === "REJECTED"
                                ? "Rejected"
                                : entry.status === "CANCELLED"
                                  ? "Cancelled"
                                  : entry.status === "RETURNED"
                                    ? "Returned"
                                    : "In Progress"}
                          </span>
                        </div>
                        <ManagementHistoryTimeline
                          entries={entries}
                          onOpenDetail={(id) => void openHistoryDetail(id)}
                          loadingDetailId={
                            historyDetailLoading ? historyDetailId : null
                          }
                        />
                        {historyDetail &&
                          historyDetail.document.id === entry.document.id && (
                            <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                              <p>
                                <b>Tahap {historyDetail.step.order}:</b>{" "}
                                {historyDetail.step.name} ·{" "}
                                {historyDetail.step.status}
                              </p>
                              <p>
                                <b>Status request:</b> {historyDetail.status}
                              </p>
                              <p>
                                <b>Tindakan:</b>{" "}
                                {actionLabel(historyDetail.action)} ·{" "}
                                {formatDate(historyDetail.actedAt)}
                              </p>
                            </div>
                          )}
                      </div>
                    );
                  })}
                </div>
              )}
              <footer className="flex items-center justify-between border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
                <span>
                  {historyTotal} tindakan · Halaman {historyPage} dari{" "}
                  {Math.max(1, Math.ceil(historyTotal / 10))}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={historyPage <= 1 || historyLoading}
                    onClick={() =>
                      setHistoryPage((value) => Math.max(1, value - 1))
                    }
                    className="rounded border px-3 py-1 disabled:opacity-40"
                  >
                    Sebelumnya
                  </button>
                  <button
                    type="button"
                    disabled={
                      historyPage >=
                        Math.max(1, Math.ceil(historyTotal / 10)) ||
                      historyLoading
                    }
                    onClick={() => setHistoryPage((value) => value + 1)}
                    className="rounded border px-3 py-1 disabled:opacity-40"
                  >
                    Berikutnya
                  </button>
                </div>
              </footer>
            </>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentDecisions.map((entry) => (
                <div key={entry.id} className="px-5 py-4">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-edw-navy">
                      {entry.document.documentNumber} · {entry.document.title}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {entry.decision?.actor.fullName || "Document Control"} ·{" "}
                      {entry.decision
                        ? formatDate(entry.decision.createdAt)
                        : entry.completedAt
                          ? formatDate(entry.completedAt)
                          : "-"}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-semibold ${entry.status === "APPROVED" ? "bg-emerald-50 text-emerald-700" : entry.status === "REJECTED" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}
                  >
                    {entry.status === "APPROVED"
                      ? "Approved"
                      : entry.status === "REJECTED"
                        ? "Rejected"
                        : "Returned"}
                  </span>
                  <ApprovalHistory logs={entry.actionLogs || []} />
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <p className="text-xs text-slate-400">
        Inbox diperbarui otomatis setiap 12 detik. Pengajuan revisi yang telah
        diproses akan hilang dari daftar pending seluruh Document Control.
      </p>

      {decision && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-edw-navy">
              {decision.action === "approve"
                ? "Approve revisi"
                : decision.action === "reject"
                  ? "Reject revisi"
                  : decision.action === "rollback"
                    ? "Rollback approval"
                    : "Return revisi"}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {decision.item.document.documentNumber} ·{" "}
              {decision.item.document.title}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Keputusan akan tercatat atas nama {actorName}. Hanya satu Document
              Control yang dapat menyelesaikan pengajuan ini.
            </p>
            <label className="mt-4 block text-sm font-semibold text-slate-700">
              {decision.action === "approve"
                ? "Catatan/Keterangan Persetujuan (opsional)"
                : decision.action === "reject"
                  ? "Alasan Penolakan"
                  : decision.action === "rollback"
                    ? "Alasan Rollback"
                    : "Alasan Pengembalian"}
              <textarea
                value={decisionComments}
                onChange={(event) => setDecisionComments(event.target.value)}
                maxLength={2000}
                rows={4}
                className="mt-2 w-full resize-y rounded-xl border border-slate-200 p-3 text-sm font-normal outline-none focus:border-edw-teal"
                placeholder={
                  decision.action === "approve"
                    ? "Catatan persetujuan (opsional)"
                    : decision.action === "reject"
                      ? "Jelaskan alasan penolakan"
                      : decision.action === "rollback"
                        ? "Jelaskan alasan dikembalikan ke tahap sebelumnya"
                        : "Jelaskan alasan pengembalian"
                }
              />
            </label>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                disabled={decisionBusy}
                onClick={() => setDecision(null)}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={
                  decisionBusy ||
                  (decision.action !== "approve" && !decisionComments.trim())
                }
                onClick={() => void submitDecision()}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${decision.action === "approve" ? "bg-emerald-600 hover:bg-emerald-700" : decision.action === "reject" ? "bg-rose-600 hover:bg-rose-700" : decision.action === "rollback" ? "bg-indigo-600 hover:bg-indigo-700" : "bg-amber-600 hover:bg-amber-700"}`}
              >
                {decisionBusy ? "Menyimpan…" : "Konfirmasi"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editingReturned && (
        <DocumentPreview
          documentId={editingReturned.document.id}
          documentName={editingReturned.document.title}
          workingCopyId={editingReturned.workingCopy.id}
          fileName={editingReturned.workingCopy.originalFileName}
          mimeType={editingReturned.workingCopy.mimeType}
          mode="edit"
          canEditWorkingCopy
          canSubmitRevision={false}
          allowApprovalSubmit={false}
          returnedRevision={{
            documentDate: editingReturned.documentDate,
            expiredAt: editingReturned.expiredAt,
            revisionType: editingReturned.revisionType,
            changeNotes: editingReturned.changeNotes,
          }}
          onResubmitted={(approvalRequestId) => {
            setEditingReturned(null);

            toast.success("Revisi berhasil dikirim kembali.", {
              description: `Nomor pengajuan baru: ${approvalRequestId}`,
            });

            void fetchInbox(true);
          }}
          onClose={() => setEditingReturned(null)}
        />
      )}
    </div>
  );
}
