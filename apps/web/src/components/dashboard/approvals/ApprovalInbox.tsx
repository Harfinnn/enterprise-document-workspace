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
  ArrowRight,
  Eye,
} from "lucide-react";

import { apiFetch } from "../../../services/api";
import DocumentPreview from "../document-workspace/DocumentPreview";
import { CustomSelect, type SelectOption } from "../../ui/CustomSelect";
import PageHeader from "../PageHeader";

import { toast } from "sonner";

import BackButton from "../../ui/BackButton";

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
    mimeType?: string;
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
    mimeType?: string;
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

const statusLabel = (status: string) =>
  ({
    APPROVED: "Approved",
    REJECTED: "Rejected",
    RETURNED: "Returned",
    CANCELLED: "Cancelled",
    IN_PROGRESS: "In Progress",
  })[status] || status;

const statusBadgeClass = (status: string) =>
  ({
    APPROVED: "bg-emerald-50 text-emerald-700",
    REJECTED: "bg-rose-50 text-rose-700",
    RETURNED: "bg-amber-50 text-amber-800",
    CANCELLED: "bg-slate-100 text-slate-600",
    IN_PROGRESS: "bg-sky-50 text-sky-700",
  })[status] || "bg-slate-100 text-slate-600";

const actionBadgeClass = (action: string) =>
  ({
    APPROVE:
      "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200",
    REJECT: "bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200",
    RETURN_TO_SUBMITTER:
      "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200",
    ROLLBACK_TO_PREVIOUS:
      "bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-200",
  })[action] || "bg-slate-100 text-slate-700";

const getStepStatusMeta = (status: string) => {
  switch (status) {
    case "APPROVED":
      return {
        label: "Disetujui",
        badgeClass: "bg-emerald-50 text-emerald-700",
        circleClass: "bg-emerald-600 text-white",
      };
    case "REJECTED":
      return {
        label: "Ditolak",
        badgeClass: "bg-rose-50 text-rose-700",
        circleClass: "bg-rose-600 text-white",
      };
    case "RETURNED":
      return {
        label: "Dikembalikan",
        badgeClass: "bg-amber-50 text-amber-800",
        circleClass: "bg-amber-500 text-white",
      };
    case "IN_PROGRESS":
    case "PENDING":
      return {
        label: "Menunggu",
        badgeClass: "bg-sky-50 text-sky-700",
        circleClass: "border-2 border-edw-teal bg-teal-50 text-edw-teal",
      };
    case "WAITING":
      return {
        label: "Antre",
        badgeClass: "bg-slate-100 text-slate-600",
        circleClass: "bg-slate-100 text-slate-500",
      };
    case "CANCELLED":
    case "SKIPPED":
      return {
        label: status === "CANCELLED" ? "Dibatalkan" : "Dilewati",
        badgeClass: "bg-slate-100 text-slate-500",
        circleClass: "bg-slate-200 text-slate-500",
      };
    default:
      return {
        label: statusLabel(status),
        badgeClass: "bg-slate-100 text-slate-600",
        circleClass: "bg-slate-100 text-slate-600",
      };
  }
};

function ApprovalHistory({
  logs,
  showHeader = true,
}: {
  logs: ApprovalActionLog[];
  showHeader?: boolean;
}) {
  if (!logs.length) return null;
  return (
    <section
      className={showHeader ? "mt-4 border-t border-slate-100 pt-3" : ""}
      aria-label="Approval History"
    >
      {showHeader && (
        <h4 className="mb-3 text-xs font-bold uppercase tracking-wide text-slate-500">
          Riwayat Approval
        </h4>
      )}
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

type DecisionAction = "approve" | "reject" | "return" | "rollback";

interface ApprovalInboxProps {
  actorName?: string;
  roles?: string[];
  permissions?: string[];
  onOpenHistory?: () => void;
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
  onOpenHistory,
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
  const [historyLoading, setHistoryLoading] = useState(canSeeManagementHistory);
  const [historyError, setHistoryError] = useState("");
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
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
  const [previewingWorkingCopy, setPreviewingWorkingCopy] =
    useState<ApprovalItem | null>(null);

  useEffect(() => {
    if (!canSeeManagementHistory) return;
    let active = true;

    const loadHistory = async () => {
      setHistoryLoading(true);
      setHistoryError("");
      try {
        const response = await apiFetch(
          `${API_URL}/approvals/management-history?page=1&limit=5&action=ALL&status=ALL`,
        );
        const body = await response.json().catch(() => null);
        if (!response.ok) {
          throw new Error(body?.message || "Gagal memuat Keputusan Terbaru.");
        }
        if (active) {
          setHistory(Array.isArray(body?.data) ? body.data : []);
        }
      } catch (cause) {
        if (active) {
          setHistoryError(
            cause instanceof Error
              ? cause.message
              : "Gagal memuat Keputusan Terbaru.",
          );
        }
      } finally {
        if (active) setHistoryLoading(false);
      }
    };

    void loadHistory();
    return () => {
      active = false;
    };
  }, [canSeeManagementHistory, historyReloadKey]);

  const openDetail = (id: string) => {
    const url = new URL(window.location.href);

    url.searchParams.set("approvalRequest", id);

    window.history.pushState({ approvalRequest: id }, "", url);

    setDetail(null);
    setPreviewingWorkingCopy(null);
    setDetailLoading(true);
    setDetailId(id);
  };
  const backFromDetail = () => {
    setPreviewingWorkingCopy(null);
    window.history.back();
  };
  useEffect(() => {
    const sync = () => {
      const nextId = new URLSearchParams(window.location.search).get(
        "approvalRequest",
      );

      setDetail(null);
      setPreviewingWorkingCopy(null);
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

  if (detailId) {
    const detailSteps = detail?.steps || [];
    const detailLogs = detail?.actionLogs || [];
    const approvedStepsCount = detailSteps.filter(
      (step) => step.status === "APPROVED",
    ).length;

    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <nav className="flex items-center gap-2 text-sm text-slate-500">
          <button
            type="button"
            onClick={backFromDetail}
            className="font-semibold text-edw-teal hover:underline"
          >
            Approval Inbox
          </button>
          <span>/</span>
          <span className="text-slate-600">Detail Pengajuan</span>
        </nav>

        {detailLoading ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 shadow-sm">
            <LoaderCircle size={28} className="animate-spin text-edw-teal" />
            <p className="mt-3 text-sm text-slate-500">
              Memuat detail pengajuan...
            </p>
          </div>
        ) : detail ? (
          <>
            {/* RINGKASAN DOKUMEN */}
            <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {detail.document?.documentType?.name && (
                      <span className="rounded-md bg-teal-50 px-2.5 py-1 font-semibold text-edw-teal">
                        {detail.document.documentType.name}
                      </span>
                    )}
                    {detail.document?.department?.name && (
                      <span className="rounded-md bg-slate-100 px-2.5 py-1 font-medium text-slate-600">
                        {detail.document.department.name}
                      </span>
                    )}
                    {detail.document?.documentNumber && (
                      <span className="break-all text-slate-400">
                        {detail.document.documentNumber}
                      </span>
                    )}
                  </div>

                  <h1 className="text-xl font-bold text-edw-navy sm:text-2xl">
                    {detail.document?.title || "Tanpa Judul"}
                  </h1>
                </div>

                <span
                  className={`inline-flex shrink-0 items-center self-start rounded-full px-3 py-1 text-xs font-semibold ${statusBadgeClass(detail.status)}`}
                >
                  {statusLabel(detail.status)}
                </span>
              </div>

              <dl className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="flex items-center gap-1.5 text-xs text-slate-500">
                    <UserRound size={13} />
                    Pengaju
                  </dt>
                  <dd className="mt-1 font-semibold text-edw-navy">
                    {detail.submittedBy?.fullName || "-"}
                  </dd>
                </div>

                <div>
                  <dt className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Clock3 size={13} />
                    Tanggal Diajukan
                  </dt>
                  <dd className="mt-1 font-semibold text-edw-navy">
                    {detail.submittedAt ? formatDate(detail.submittedAt) : "-"}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs text-slate-500">Workflow</dt>
                  <dd className="mt-1 font-semibold text-edw-navy">
                    {detail.workflow?.name || "-"}
                    {detail.workflow?.version ? (
                      <span className="ml-1 text-xs font-normal text-slate-400">
                        v{detail.workflow.version}
                      </span>
                    ) : null}
                  </dd>
                </div>

                <div className="min-w-0">
                  <dt className="flex items-center gap-1.5 text-xs text-slate-500">
                    <FileText size={13} />
                    Working Copy
                  </dt>
                  <dd
                    className="mt-1 truncate font-semibold text-edw-navy"
                    title={detail.workingCopy?.originalFileName || undefined}
                  >
                    {detail.workingCopy?.originalFileName || "-"}
                  </dd>
                </div>
              </dl>

              {detail.changeNotes?.trim() && (
                <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
                  <p className="text-xs font-semibold text-slate-500">
                    Catatan Revisi
                  </p>
                  <p className="mt-1 whitespace-pre-wrap">
                    {detail.changeNotes}
                  </p>
                </div>
              )}
            </header>

            {/* TAHAPAN & RIWAYAT */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-3">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-edw-navy">
                    Tahapan Workflow
                  </h2>
                  {detailSteps.length > 0 && (
                    <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-edw-teal">
                      {approvedStepsCount}/{detailSteps.length} selesai
                    </span>
                  )}
                </div>

                {detailSteps.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    Belum ada tahapan workflow.
                  </p>
                ) : (
                  <ol className="divide-y divide-slate-100">
                    {detailSteps.map((step) => {
                      const stepMeta = getStepStatusMeta(step.status);

                      return (
                        <li
                          key={step.id}
                          className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-start gap-3">
                            <span
                              className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${stepMeta.circleClass}`}
                            >
                              {step.status === "APPROVED" ? (
                                <Check size={14} />
                              ) : (
                                step.stepOrder
                              )}
                            </span>

                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-edw-navy">
                                {step.stepName}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {step.approverRole?.name || "Approver"}
                                {step.actedBy
                                  ? ` · Diproses oleh ${step.actedBy.fullName}`
                                  : ""}
                              </p>
                            </div>
                          </div>

                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${stepMeta.badgeClass}`}
                          >
                            {stepMeta.label}
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>

              <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
                <div className="mb-4 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-edw-navy">
                    Riwayat Approval
                  </h2>
                  {detailLogs.length > 0 && (
                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                      {detailLogs.length} catatan
                    </span>
                  )}
                </div>

                {detailLogs.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    Belum ada keputusan yang tercatat.
                  </p>
                ) : (
                  <ApprovalHistory logs={detailLogs} showHeader={false} />
                )}
              </section>
            </div>
          </>
        ) : (
          <div className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
            <AlertCircle size={19} className="mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">Detail tidak dapat ditampilkan</p>
              <p className="mt-1">
                {notice?.isError
                  ? notice.text
                  : "Pengajuan tidak ditemukan atau tidak tersedia."}
              </p>
            </div>
          </div>
        )}

        <div>
          <BackButton
            onClick={backFromDetail}
            ariaLabel="Kembali ke Approval Inbox"
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* PAGE HEADER */}
      <PageHeader
        icon={Inbox}
        title="Approval Inbox"
        description="Pengajuan revisi yang menunggu keputusan Document Control."
        actions={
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
        }
      />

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
                          disabled={!item.workingCopy?.id}
                          title={
                            item.workingCopy?.id
                              ? `Lihat Working Copy: ${item.workingCopy.originalFileName}`
                              : "Working Copy tidak tersedia untuk pengajuan ini"
                          }
                          onClick={() => setPreviewingWorkingCopy(item)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-teal-200 px-3 py-2 text-xs font-semibold text-edw-teal transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Eye size={14} />
                          View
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
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 className="font-bold text-edw-navy">Keputusan Terbaru</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {canSeeManagementHistory
                  ? "5 tindakan terakhir pada tahap DOCUMENT_CONTROL dan MANAGEMENT."
                  : "5 revisi terakhir yang diproses Document Control."}
              </p>
            </div>

            {onOpenHistory && (
              <button
                type="button"
                onClick={onOpenHistory}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-edw-teal transition hover:text-teal-700"
              >
                Lihat semua
                <ArrowRight size={14} />
              </button>
            )}
          </div>

          {canSeeManagementHistory ? (
            <>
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
                <div className="flex items-center justify-center gap-2 p-8 text-sm text-slate-500">
                  <LoaderCircle size={18} className="animate-spin" />
                  Memuat keputusan terbaru…
                </div>
              ) : history.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  Belum ada tindakan approval terbaru.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {history.map((entry) => (
                    <li
                      key={entry.id}
                      className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-edw-navy">
                          {entry.document.title}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-500">
                          {entry.document.documentNumber} ·{" "}
                          {entry.step.approverRole} ·{" "}
                          {formatDate(entry.actedAt)}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${actionBadgeClass(entry.action)}`}
                        >
                          {actionLabel(entry.action)}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(entry.status)}`}
                        >
                          {statusLabel(entry.status)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <ul className="divide-y divide-slate-100">
              {recentDecisions.slice(0, 5).map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-edw-navy">
                      {entry.document.title}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {entry.document.documentNumber} ·{" "}
                      {entry.decision?.actor.fullName || "Document Control"} ·{" "}
                      {entry.decision
                        ? formatDate(entry.decision.createdAt)
                        : entry.completedAt
                          ? formatDate(entry.completedAt)
                          : "-"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {entry.decision?.action && (
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${actionBadgeClass(entry.decision.action)}`}
                      >
                        {actionLabel(entry.decision.action)}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(entry.status)}`}
                    >
                      {statusLabel(entry.status)}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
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

      {previewingWorkingCopy?.workingCopy?.id && (
        <DocumentPreview
          documentId={previewingWorkingCopy.document.id}
          documentName={previewingWorkingCopy.document.title}
          fileName={previewingWorkingCopy.workingCopy.originalFileName}
          mimeType={
            previewingWorkingCopy.workingCopy.mimeType ||
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          }
          mode="preview"
          previewUrl={`${API_URL}/approvals/requests/${encodeURIComponent(previewingWorkingCopy.id)}/working-copy/file`}
          onClose={() => setPreviewingWorkingCopy(null)}
        />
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
