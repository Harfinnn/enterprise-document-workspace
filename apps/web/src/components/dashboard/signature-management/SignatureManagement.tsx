import { useEffect, useState, useMemo, useCallback } from "react";
import {
  ArrowDown,
  ArrowUp,
  Inbox,
  PenLine,
  History,
  UserRoundPen,
  RefreshCw,
  FileText,
  Send,
} from "lucide-react";

import { API_URL, apiFetch } from "../../../services/api";

import type { DashboardUser } from "../dashboard.types";
import DocumentPreview from "../document-workspace/DocumentPreview";
import {
  SignatureRequestService,
  type SignatoryCandidate,
} from "../../../services/signature/signature.service";
import SignatureProfileManagement from "./SignatureProfile";
import SignatureHistory from "./SignatureHistory";
import SignatureHistoryDetail from "./SignatureHistoryDetail";
import { useFeedback } from "../../feedback/FeedbackProvider";
import { CustomSelect } from "../../ui/CustomSelect";
import { toast } from "sonner";
import BackButton from "../../ui/BackButton";
import PageHeader from "../PageHeader";

import type {
  IncomingSignatureRequest,
  ManagementReviewTask,
  MySignatureTask,
  SignatureManagementTab,
  SignaturePaginatedResponse,
  SignatureRequestDetail,
} from "./signature.types";

interface SignatureDocumentCandidate {
  id: string;
  documentNumber: string;
  title: string;
  status: string;
  currentMajorVersion: number;
  currentMinorVersion: number;
  updatedAt: string;
}

interface SignatureDocumentVersionCandidate {
  id: string;
  majorVersion: number;
  minorVersion: number;
  originalFileName: string;
  isObsolete: boolean;
}

interface SignatureDocumentDetailCandidate extends SignatureDocumentCandidate {
  versions: SignatureDocumentVersionCandidate[];
}

interface SignatureManagementProps {
  user: DashboardUser;
}

const tabs = [
  {
    key: "submit",
    label: "Submit Request",
    icon: Send,
    permission: "signature.submit",
  },
  {
    key: "incoming",
    label: "Incoming Requests",
    icon: Inbox,
    permission: "signature.review",
  },
  {
    key: "tasks",
    label: "My Tasks",
    icon: PenLine,
    permission: "signature.execute",
  },
  {
    key: "history",
    label: "Signature History",
    icon: History,
    permission: "signature.history.read",
  },
  {
    key: "profile",
    label: "Signature Profile",
    icon: UserRoundPen,
    permission: "signature.profile.manage",
  },
] as const;

export default function SignatureManagement({
  user,
}: SignatureManagementProps) {
  const { confirm } = useFeedback();
  const availableTabs = useMemo(
    () => tabs.filter((tab) => user.permissions.includes(tab.permission)),
    [user.permissions],
  );

  const defaultTab = availableTabs.some((tab) => tab.key === "tasks")
    ? "tasks"
    : (availableTabs[0]?.key ?? "incoming");

  const [activeTab, setActiveTab] =
    useState<SignatureManagementTab>(() => {
      const requestedTab = new URLSearchParams(window.location.search).get(
        "signatureTab",
      );
      if (
        requestedTab &&
        availableTabs.some((tab) => tab.key === requestedTab)
      ) {
        return requestedTab as SignatureManagementTab;
      }
      return defaultTab;
    });

  useEffect(() => {
    const handleSignatureNavigation = (event: Event) => {
      const detail = (
        event as CustomEvent<{ tab?: SignatureManagementTab; requestId?: string }>
      ).detail;
      if (
        detail?.tab &&
        availableTabs.some((tab) => tab.key === detail.tab)
      ) {
        setActiveTab(detail.tab);
      }
    };

    window.addEventListener(
      "edw:signature-navigation",
      handleSignatureNavigation,
    );
    return () => {
      window.removeEventListener(
        "edw:signature-navigation",
        handleSignatureNavigation,
      );
    };
  }, [availableTabs]);

  const currentTab = availableTabs.some((tab) => tab.key === activeTab)
    ? activeTab
    : defaultTab;

  const [incoming, setIncoming] = useState<IncomingSignatureRequest[]>([]);
  const [tasks, setTasks] = useState<MySignatureTask[]>([]);

  const [managementReviewTasks, setManagementReviewTasks] = useState<
    ManagementReviewTask[]
  >([]);

  const [selectedManagementTask, setSelectedManagementTask] =
    useState<ManagementReviewTask | null>(null);

  const [managementReviewNote, setManagementReviewNote] = useState("");
  const [managementRejectReason, setManagementRejectReason] = useState("");

  const [managementActionError, setManagementActionError] = useState("");
  const [processingManagementAction, setProcessingManagementAction] =
    useState(false);

  const [managementPreviewOpen, setManagementPreviewOpen] = useState(false);

  const [selectedTask, setSelectedTask] = useState<MySignatureTask | null>(
    null,
  );

  const [taskPreviewOpen, setTaskPreviewOpen] = useState(false);

  const [taskRejectReason, setTaskRejectReason] = useState("");
  const [taskActionError, setTaskActionError] = useState("");
  const [processingTask, setProcessingTask] = useState(false);

  type TaskWorkspaceStatus = {
    data: {
      workspaceId: string;
      currentRevision: number;
      status: string;
      activeSigner: {
        signerId: string;
        signerUserId: string;
        status: string;
      } | null;
      canEdit: boolean;
      qrPlacements: Array<{
        signerId: string;
        state: "PENDING" | "PLACED" | "LOCKED";
        placedAtRevision: number | null;
        placedAtChecksum: string | null;
      }>;
    };
  };

  const [taskWorkspace, setTaskWorkspace] = useState<
    TaskWorkspaceStatus["data"] | null
  >(null);
  const [loadingTaskWorkspace, setLoadingTaskWorkspace] = useState(false);

  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(
    null,
  );

  const [selectedIncomingId, setSelectedIncomingId] = useState<string | null>(
    null,
  );

  const [incomingDetail, setIncomingDetail] =
    useState<SignatureRequestDetail | null>(null);

  const [loadingIncomingDetail, setLoadingIncomingDetail] = useState(false);
  const [processingReview, setProcessingReview] = useState(false);

  const [incomingPreviewOpen, setIncomingPreviewOpen] = useState(false);

  const [reviewNote, setReviewNote] = useState("");
  const [returnReason, setReturnReason] = useState("");
  const [reviewError, setReviewError] = useState("");
  const [selectedFinalSignerIds, setSelectedFinalSignerIds] = useState<
    string[]
  >([]);
  const [showCancelRequestModal, setShowCancelRequestModal] = useState(false);
  const [cancelRequestReason, setCancelRequestReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Submit Request
  const [documents, setDocuments] = useState<SignatureDocumentCandidate[]>([]);

  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const [selectedDocument, setSelectedDocument] =
    useState<SignatureDocumentDetailCandidate | null>(null);

  const [selectedVersionId, setSelectedVersionId] = useState("");
  const [requestNote, setRequestNote] = useState("");

  const [signatoryCandidates, setSignatoryCandidates] = useState<
    SignatoryCandidate[]
  >([]);

  const [selectedSignerIds, setSelectedSignerIds] = useState<string[]>([]);
  const [loadingCandidates, setLoadingCandidates] = useState(false);

  const [loadingDocuments, setLoadingDocuments] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [submitError, setSubmitError] = useState("");

  const loadPublishedDocuments = useCallback(async () => {
    setLoadingDocuments(true);
    setSubmitError("");

    try {
      const response = await apiFetch(
        `${API_URL}/documents?page=1&limit=100&workspaceType=ALL`,
      );

      if (!response.ok) {
        throw new Error(
          response.status === 403
            ? "Anda tidak memiliki izin untuk membaca daftar dokumen. Periksa permission document.read."
            : "Gagal mengambil daftar dokumen.",
        );
      }

      const result = await response.json();

      const publishedDocuments: SignatureDocumentCandidate[] = (
        result.data ?? []
      ).filter(
        (document: SignatureDocumentCandidate) =>
          document.status === "PUBLISHED",
      );

      setDocuments(publishedDocuments);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Gagal mengambil dokumen Published.",
      );
    } finally {
      setLoadingDocuments(false);
    }
  }, []);

  const loadDocumentDetail = useCallback(async (documentId: string) => {
    setLoadingDetail(true);
    setSelectedDocument(null);
    setSelectedVersionId("");
    setSubmitError("");

    try {
      const response = await apiFetch(
        `${API_URL}/documents/${encodeURIComponent(documentId)}`,
      );

      if (!response.ok) {
        throw new Error("Gagal mengambil detail dokumen.");
      }

      const result = await response.json();

      const detail: SignatureDocumentDetailCandidate = result.data ?? result;

      if (detail.status !== "PUBLISHED") {
        throw new Error("Dokumen tidak lagi berstatus Published.");
      }

      setSelectedDocument(detail);

      const activeVersion = detail.versions?.find(
        (version) =>
          version.majorVersion === detail.currentMajorVersion &&
          version.minorVersion === detail.currentMinorVersion &&
          !version.isObsolete,
      );

      if (activeVersion) {
        setSelectedVersionId(activeVersion.id);
      } else {
        setSubmitError(
          "Versi aktif dokumen tidak ditemukan atau sudah obsolete.",
        );
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Gagal mengambil detail dokumen.",
      );
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const loadSignatoryCandidates = useCallback(async () => {
    setLoadingCandidates(true);

    try {
      const response = await SignatureRequestService.getSignatoryCandidates();

      setSignatoryCandidates(response.data ?? []);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Gagal mengambil daftar calon penanda tangan.",
      );
    } finally {
      setLoadingCandidates(false);
    }
  }, []);

  const loadData = useCallback(async () => {
    try {
      if (currentTab === "incoming") {
        const response = (await SignatureRequestService.getIncomingRequests({
          page: 1,
          limit: 100,
        })) as SignaturePaginatedResponse<IncomingSignatureRequest>;

        setIncoming(response.data ?? []);
      } else if (currentTab === "tasks") {
        const [signatureResponse, managementResponse] = await Promise.all([
          SignatureRequestService.getMyTasks({ page: 1, limit: 50 }) as Promise<
            SignaturePaginatedResponse<MySignatureTask>
          >,
          SignatureRequestService.getManagementReviewTasks({
            page: 1,
            limit: 50,
          }) as Promise<SignaturePaginatedResponse<ManagementReviewTask>>,
        ]);

        setTasks(signatureResponse.data ?? []);
        setManagementReviewTasks(managementResponse.data ?? []);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memuat data Signature Management.",
      );
    } finally {
      setLoading(false);
    }
  }, [currentTab]);

  const handleOpenIncomingDetail = async (requestId: string) => {
    setSelectedIncomingId(requestId);
    setIncomingDetail(null);
    setReviewNote("");
    setReturnReason("");
    setReviewError("");
    setSelectedFinalSignerIds([]);
    setIncomingPreviewOpen(false);
    setLoadingIncomingDetail(true);

    try {
      const [response, candidatesResponse] = await Promise.all([
        SignatureRequestService.getDetail(requestId),
        SignatureRequestService.getSignatoryCandidates(),
      ]);

      setIncomingDetail(response.data);
      const candidates = candidatesResponse.data ?? [];
      setSignatoryCandidates(candidates);
      const eligibleCandidateIds = new Set(
        candidates.map((candidate) => candidate.id),
      );
      const completedSignerIds = new Set(
        response.data.signers
          .filter((signer) => signer.status === "APPROVED")
          .map((signer) => signer.user.id),
      );
      setSelectedFinalSignerIds(
        response.data.proposedSigners
          .map((item) => item.signer.id)
          .filter(
            (id) => eligibleCandidateIds.has(id) && !completedSignerIds.has(id),
          )
          .slice(0, 10),
      );
      setReviewNote(response.data.reviewNote ?? "");
    } catch (err) {
      setReviewError(
        err instanceof Error
          ? err.message
          : "Gagal mengambil detail pengajuan.",
      );
    } finally {
      setLoadingIncomingDetail(false);
    }
  };

  const handleCloseIncomingDetail = () => {
    setSelectedIncomingId(null);
    setIncomingDetail(null);
    setReviewNote("");
    setReturnReason("");
    setReviewError("");

    setIncomingPreviewOpen(false);
    setSelectedFinalSignerIds([]);
    setCancelRequestReason("");
    setShowCancelRequestModal(false);

    if (currentTab === "incoming") {
      void loadData();
    }
  };

  const moveFinalSigner = (index: number, offset: -1 | 1) => {
    setSelectedFinalSignerIds((current) => {
      const targetIndex = index + offset;
      if (targetIndex < 0 || targetIndex >= current.length) return current;
      const reordered = [...current];
      [reordered[index], reordered[targetIndex]] = [
        reordered[targetIndex],
        reordered[index],
      ];
      return reordered;
    });
  };

  const handleTakeRequest = async () => {
    if (!selectedIncomingId) return;

    setProcessingReview(true);
    setReviewError("");

    try {
      await SignatureRequestService.takeRequest(selectedIncomingId);

      const response =
        await SignatureRequestService.getDetail(selectedIncomingId);

      setIncomingDetail(response.data);
      toast.success("Pengajuan berhasil diambil untuk ditinjau.");

      await loadData();
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : "Gagal mengambil pengajuan.",
      );
    } finally {
      setProcessingReview(false);
    }
  };

  const handleForwardRequest = async () => {
    if (!selectedIncomingId) return;

    if (
      selectedFinalSignerIds.length === 0 ||
      selectedFinalSignerIds.length > 10
    ) {
      setReviewError("Pilih minimal satu dan maksimal 10 signatory final.");
      return;
    }

    setProcessingReview(true);
    setReviewError("");

    try {
      await SignatureRequestService.forwardRequest(
        selectedIncomingId,
        reviewNote.trim() || undefined,
        selectedFinalSignerIds,
      );

      toast.success(
        "Pengajuan diteruskan ke signer Management pada urutan pertama.",
      );

      const response =
        await SignatureRequestService.getDetail(selectedIncomingId);

      setIncomingDetail(response.data);
      setReviewNote("");
      setSelectedFinalSignerIds([]);

      await loadData();
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : "Gagal meneruskan pengajuan.",
      );
    } finally {
      setProcessingReview(false);
    }
  };

  const handleReturnForCorrection = async () => {
    if (!selectedIncomingId) return;

    if (!returnReason.trim()) {
      setReviewError("Alasan pengembalian wajib diisi.");
      return;
    }

    setProcessingReview(true);
    setReviewError("");

    try {
      await SignatureRequestService.returnForCorrection(
        selectedIncomingId,
        returnReason.trim(),
      );

      toast.success("Pengajuan berhasil dikembalikan untuk diperbaiki.");

      const response =
        await SignatureRequestService.getDetail(selectedIncomingId);

      setIncomingDetail(response.data);
      setReturnReason("");

      await loadData();
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : "Gagal mengembalikan pengajuan.",
      );
    } finally {
      setProcessingReview(false);
    }
  };

  const handleCancelEntireRequest = async () => {
    if (!selectedIncomingId) return;

    if (cancelRequestReason.trim().length < 10) {
      setReviewError("Alasan pembatalan minimal 10 karakter.");
      return;
    }

    setProcessingReview(true);
    setReviewError("");

    try {
      await SignatureRequestService.cancelRequest(
        selectedIncomingId,
        cancelRequestReason.trim(),
      );

      setShowCancelRequestModal(false);
      setCancelRequestReason("");
      handleCloseIncomingDetail();
    } catch (err) {
      setReviewError(
        err instanceof Error
          ? err.message
          : "Gagal membatalkan seluruh pengajuan.",
      );
    } finally {
      setProcessingReview(false);
    }
  };

  const handleSubmitRequest = async () => {
    if (!selectedDocumentId || !selectedVersionId) {
      setSubmitError("Pilih dokumen dan versi aktif terlebih dahulu.");
      return;
    }

    if (selectedDocument?.status !== "PUBLISHED") {
      setSubmitError("Hanya dokumen Published yang dapat diajukan.");
      return;
    }

    if (selectedSignerIds.length > 10) {
      setSubmitError("Maksimal 10 calon penanda tangan.");
      return;
    }

    setSubmitting(true);
    setSubmitError("");

    try {
      await SignatureRequestService.submitRequest(
        selectedDocumentId,
        selectedVersionId,
        requestNote.trim() || undefined,
        selectedSignerIds,
      );

      toast.success("Pengajuan tanda tangan berhasil dibuat.");

      setSelectedDocumentId("");
      setSelectedDocument(null);
      setSelectedVersionId("");
      setRequestNote("");
      setSelectedSignerIds([]);

      await loadPublishedDocuments();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Gagal mengajukan tanda tangan.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveManagementReview = async () => {
    if (!selectedManagementTask) return;

    const confirmation = await confirm({
      title: "Setujui pengajuan?",
      description:
        "Apakah Anda yakin ingin menyetujui pengajuan ini dan meneruskannya ke tahap persiapan tanda tangan?",
      variant: "default",
      confirmLabel: "Setujui",
    });

    if (!confirmation.confirmed) return;

    setProcessingManagementAction(true);
    setManagementActionError("");

    try {
      await SignatureRequestService.approveManagementReview(
        selectedManagementTask.id,
        managementReviewNote.trim() || undefined,
      );

      toast.success(
        "Pengajuan berhasil disetujui Management dan diteruskan ke tahap berikutnya.",
      );

      setSelectedManagementTask(null);
      setManagementReviewNote("");
      setManagementRejectReason("");

      await loadData();
    } catch (err) {
      setManagementActionError(
        err instanceof Error ? err.message : "Gagal menyetujui pengajuan.",
      );
    } finally {
      setProcessingManagementAction(false);
    }
  };

  const handleRejectManagementReview = async () => {
    if (!selectedManagementTask) return;

    if (!managementRejectReason.trim()) {
      setManagementActionError("Alasan penolakan wajib diisi.");
      return;
    }

    const confirmation = await confirm({
      title: "Tolak pengajuan?",
      description:
        "Apakah Anda yakin ingin menolak pengajuan tanda tangan ini?",
      variant: "danger",
      confirmLabel: "Tolak pengajuan",
    });

    if (!confirmation.confirmed) return;

    setProcessingManagementAction(true);
    setManagementActionError("");

    try {
      await SignatureRequestService.rejectManagementReview(
        selectedManagementTask.id,
        managementRejectReason.trim(),
      );

      toast.success("Pengajuan berhasil ditolak Management.");

      setSelectedManagementTask(null);
      setManagementReviewNote("");
      setManagementRejectReason("");

      await loadData();
    } catch (err) {
      setManagementActionError(
        err instanceof Error ? err.message : "Gagal menolak pengajuan.",
      );
    } finally {
      setProcessingManagementAction(false);
    }
  };

  const handleRequestManagementCorrection = async () => {
    if (!selectedManagementTask) return;
    if (!managementRejectReason.trim()) {
      setManagementActionError("Alasan perbaikan wajib diisi.");
      return;
    }
    const confirmation = await confirm({
      title: "Minta perbaikan?",
      description: "Kembalikan pengajuan ini kepada pemohon untuk diperbaiki?",
      variant: "warning",
      confirmLabel: "Kembalikan",
    });

    if (!confirmation.confirmed) return;

    setProcessingManagementAction(true);
    setManagementActionError("");
    try {
      await SignatureRequestService.requestManagementCorrection(
        selectedManagementTask.id,
        managementRejectReason.trim(),
      );
      toast.success("Pengajuan dikembalikan kepada pemohon untuk diperbaiki.");
      setSelectedManagementTask(null);
      setManagementReviewNote("");
      setManagementRejectReason("");
      await loadData();
    } catch (err) {
      setManagementActionError(
        err instanceof Error
          ? err.message
          : "Gagal mengembalikan pengajuan untuk diperbaiki.",
      );
    } finally {
      setProcessingManagementAction(false);
    }
  };

  const handleOpenTask = (task: MySignatureTask) => {
    setSelectedManagementTask(null);
    setSelectedTask(task);
    setTaskPreviewOpen(false);
    setTaskRejectReason("");
    setTaskActionError("");

    setTaskWorkspace(null);
    void loadTaskWorkspace(task.signatureRequest.id);
  };

  const handleSignTask = async () => {
    if (!selectedTask) return;

    const confirmation = await confirm({
      title: "Setujui dan tandatangani?",
      description:
        "Apakah Anda yakin ingin menyetujui dan menandatangani dokumen ini?",
      variant: "default",
      confirmLabel: "Tandatangani",
    });

    if (!confirmation.confirmed) return;

    setProcessingTask(true);
    setTaskActionError("");

    try {
      await SignatureRequestService.signRequest(
        selectedTask.signatureRequest.id,
      );

      toast.success("Dokumen berhasil ditandatangani.");

      await loadData();

      setTaskPreviewOpen(false);
      setSelectedTask(null);
    } catch (err) {
      setTaskActionError(
        err instanceof Error ? err.message : "Gagal menandatangani dokumen.",
      );
    } finally {
      setProcessingTask(false);
    }
  };

  const handleRejectTask = async () => {
    if (!selectedTask) return;

    if (!taskRejectReason.trim()) {
      setTaskActionError("Alasan penolakan wajib diisi.");
      return;
    }

    const confirmation = await confirm({
      title: "Tolak penandatanganan?",
      description:
        "Apakah Anda yakin ingin menolak penandatanganan dokumen ini?",
      variant: "danger",
      confirmLabel: "Tolak",
    });

    if (!confirmation.confirmed) return;

    setProcessingTask(true);
    setTaskActionError("");

    try {
      await SignatureRequestService.rejectRequest(
        selectedTask.signatureRequest.id,
        taskRejectReason.trim(),
      );

      toast.success("Dokumen berhasil ditolak.");

      await loadData();

      setTaskPreviewOpen(false);
      setSelectedTask(null);
    } catch (err) {
      setTaskActionError(
        err instanceof Error ? err.message : "Gagal menolak dokumen.",
      );
    } finally {
      setProcessingTask(false);
    }
  };

  const handleCloseTaskDetail = () => {
    setTaskPreviewOpen(false);
    setSelectedTask(null);
    setTaskRejectReason("");
    setTaskActionError("");
  };

  const loadTaskWorkspace = async (requestId: string) => {
    setLoadingTaskWorkspace(true);

    try {
      const response = (await SignatureRequestService.getWorkspaceStatus(
        requestId,
      )) as TaskWorkspaceStatus;

      setTaskWorkspace(response.data);
    } catch {
      setTaskWorkspace(null);
    } finally {
      setLoadingTaskWorkspace(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadData]);

  useEffect(() => {
    if (currentTab !== "submit") return;

    let cancelled = false;

    const fetchDocuments = async () => {
      try {
        setLoadingDocuments(true);
        setSubmitError("");

        const response = await apiFetch(
          `${API_URL}/documents?page=1&limit=100&workspaceType=ALL`,
        );

        if (!response.ok) {
          throw new Error(
            response.status === 403
              ? "Anda tidak memiliki izin document.read."
              : "Gagal mengambil daftar dokumen.",
          );
        }

        const result = await response.json();

        if (cancelled) return;

        const publishedDocuments: SignatureDocumentCandidate[] = (
          result.data ?? []
        ).filter(
          (document: SignatureDocumentCandidate) =>
            document.status === "PUBLISHED",
        );

        setDocuments(publishedDocuments);
      } catch (err) {
        if (!cancelled) {
          setSubmitError(
            err instanceof Error
              ? err.message
              : "Gagal mengambil dokumen Published.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingDocuments(false);
        }
      }
    };

    void fetchDocuments();
    Promise.resolve().then(() => {
      if (!cancelled) {
        void loadSignatoryCandidates();
      }
    });

    return () => {
      cancelled = true;
    };
  }, [currentTab, loadSignatoryCandidates]);

  const submittedIncoming = incoming.filter(
    (item) => item.status === "SUBMITTED",
  );
  const reviewingIncoming = incoming.filter(
    (item) => item.status === "UNDER_REVIEW",
  );

  const renderIncomingRequest = (item: IncomingSignatureRequest) => (
    <button
      key={item.id}
      type="button"
      onClick={() => void handleOpenIncomingDetail(item.id)}
      className="w-full rounded-xl border border-slate-200 p-4 text-left transition hover:border-edw-teal hover:bg-slate-50"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-400">
            {item.requestNumber}
          </p>
          <h3 className="mt-1 font-semibold text-edw-navy">
            {item.document.title}
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            {item.document.documentNumber} · Versi {item.documentMajorVersion}.
            {item.documentMinorVersion}
          </p>
        </div>
        <StatusBadge status={item.status} />
      </div>
      <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
        <span className="text-xs text-slate-400">Buka detail pengajuan</span>
        <span className="text-sm font-semibold text-edw-teal">
          Lihat Detail →
        </span>
      </div>
    </button>
  );

  const pageTitle =
    tabs.find((tab) => tab.key === currentTab)?.label ?? "Signature Management";

  const activeTaskQrPlacement = taskWorkspace?.qrPlacements.find(
    (placement) => placement.signerId === taskWorkspace.activeSigner?.signerId,
  );

  const canApproveTask =
    !loadingTaskWorkspace &&
    taskWorkspace?.canEdit === true &&
    taskWorkspace.activeSigner?.signerUserId === user.id &&
    taskWorkspace.activeSigner?.status === "PENDING" &&
    activeTaskQrPlacement?.state === "PLACED";

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <PageHeader
        icon={PenLine}
        title="Signature Management"
        description="Kelola pengajuan, tugas, dan riwayat tanda tangan dokumen."
        actions={
          (currentTab === "incoming" ||
            currentTab === "tasks" ||
            currentTab === "management-review") && (
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 shadow-sm transition hover:border-edw-teal hover:text-edw-teal disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          )
        }
      />

      {availableTabs.length === 0 ? (
        <EmptyState message="Anda belum memiliki akses ke fitur Signature Management." />
      ) : (
        <>
          {/* Navigation Tabs */}
          <section className="flex flex-wrap gap-2 border-b border-slate-200">
            {availableTabs.map((tab) => {
              const Icon = tab.icon;
              const active = currentTab === tab.key;

              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setError("");
                    setIncomingPreviewOpen(false);
                    setActiveTab(tab.key);
                  }}
                  className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition ${
                    active
                      ? "border-edw-teal text-edw-teal"
                      : "border-transparent text-slate-500 hover:text-edw-navy"
                  }`}
                >
                  <Icon size={17} />
                  {tab.label}
                </button>
              );
            })}
          </section>

          {/* Main Content */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-5">
              <h2 className="text-lg font-bold text-edw-navy">
                {selectedHistoryId && currentTab === "history"
                  ? "Detail Signature History"
                  : pageTitle}
              </h2>

              <p className="mt-1 text-sm text-slate-500">
                {currentTab === "submit" &&
                  "Ajukan dokumen Published untuk memulai proses tanda tangan."}
                {currentTab === "incoming" &&
                  "Daftar pengajuan tanda tangan yang perlu ditinjau."}

                {currentTab === "tasks" &&
                  "Daftar dokumen yang menunggu tanda tangan Anda."}

                {currentTab === "history" &&
                  (selectedHistoryId
                    ? "Informasi lengkap proses dan aktivitas tanda tangan dokumen."
                    : "Daftar riwayat pengajuan dan aktivitas tanda tangan dokumen.")}

                {currentTab === "profile" &&
                  "Kelola profil tanda tangan pribadi Anda."}
              </p>
            </div>

            {/* Submit Request */}
            {currentTab === "submit" && (
              <div className="max-w-3xl space-y-5">
                {/* Document Selection */}
                <div>
                  <label className="mb-2 block text-sm font-semibold text-edw-navy">
                    Pilih Dokumen
                  </label>

                  <div className="flex gap-2">
                    <CustomSelect
                      value={selectedDocumentId}
                      onChange={(documentId) => {
                        setSelectedDocumentId(documentId);
                        setSelectedDocument(null);
                        setSelectedVersionId("");
                        setSubmitError("");

                        if (documentId) {
                          void loadDocumentDetail(documentId);
                        }
                      }}
                      disabled={loadingDocuments || submitting}
                      loading={loadingDocuments}
                      loadingText="Memuat dokumen..."
                      placeholder="Pilih dokumen Published"
                      searchable
                      searchPlaceholder="Cari nomor atau nama dokumen..."
                      emptyText="Dokumen Published tidak ditemukan"
                      options={documents.map((document) => ({
                        value: document.id,
                        label: `${document.documentNumber} - ${document.title}`,
                      }))}
                    />

                    <button
                      type="button"
                      onClick={() => void loadPublishedDocuments()}
                      disabled={loadingDocuments || submitting}
                      title="Refresh daftar dokumen"
                      className="rounded-xl border border-slate-200 px-3 text-slate-500 transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      <RefreshCw
                        size={17}
                        className={loadingDocuments ? "animate-spin" : ""}
                      />
                    </button>
                  </div>

                  {!loadingDocuments && documents.length === 0 && (
                    <p className="mt-2 text-xs text-slate-500">
                      Belum ada dokumen Published yang tersedia.
                    </p>
                  )}
                </div>

                {/* Document Detail */}
                {loadingDetail && (
                  <div className="rounded-xl border border-slate-200 p-4 text-sm text-slate-500">
                    Memuat detail dan versi dokumen...
                  </div>
                )}

                {selectedDocument && !loadingDetail && (
                  <div className="space-y-5">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div className="flex items-start gap-3">
                        <FileText
                          className="mt-1 shrink-0 text-edw-teal"
                          size={22}
                        />

                        <div className="min-w-0">
                          <h3 className="font-semibold text-edw-navy">
                            {selectedDocument.title}
                          </h3>

                          <p className="mt-1 text-xs text-slate-500">
                            {selectedDocument.documentNumber}
                          </p>

                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                              PUBLISHED
                            </span>

                            <span className="text-xs font-medium text-edw-teal">
                              Versi aktif: v
                              {selectedDocument.currentMajorVersion}.
                              {selectedDocument.currentMinorVersion}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Active Version */}
                    <div>
                      <label className="mb-2 block text-sm font-semibold text-edw-navy">
                        Versi Dokumen
                      </label>

                      <CustomSelect
                        value={selectedVersionId}
                        onChange={setSelectedVersionId}
                        disabled={!selectedVersionId || submitting}
                        placeholder="Pilih versi dokumen"
                        emptyText="Versi dokumen tidak tersedia"
                        options={selectedDocument.versions
                          .filter(
                            (version) =>
                              !version.isObsolete &&
                              version.majorVersion ===
                                selectedDocument.currentMajorVersion &&
                              version.minorVersion ===
                                selectedDocument.currentMinorVersion,
                          )
                          .map((version) => ({
                            value: version.id,
                            label: `v${version.majorVersion}.${version.minorVersion} - ${version.originalFileName}`,
                          }))}
                      />
                    </div>
                  </div>
                )}

                {/* Proposed Signatories */}
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <label className="block text-sm font-semibold text-edw-navy">
                      Rekomendasi Calon Penanda Tangan (Opsional)
                    </label>

                    <span className="text-xs text-slate-400">
                      {selectedSignerIds.length}/10 dipilih
                    </span>
                  </div>

                  <p className="mb-3 text-xs text-slate-500">
                    Anda dapat memberikan rekomendasi calon penanda tangan jika
                    sudah mengetahui pihak yang sesuai. Jika belum mengetahui
                    calon penanda tangan, bagian ini boleh dikosongkan. Document
                    Control akan meninjau rekomendasi ini. Penetapan final
                    dilakukan pada Signature Placement Workspace.
                  </p>

                  {loadingCandidates ? (
                    <div className="rounded-xl border border-slate-200 p-4 text-sm text-slate-500">
                      Memuat calon penanda tangan...
                    </div>
                  ) : signatoryCandidates.length === 0 ? (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-700">
                      Belum ada pengguna yang memenuhi persyaratan sebagai
                      penanda tangan.
                    </div>
                  ) : (
                    <div className="max-h-72 space-y-2 overflow-y-auto rounded-xl border border-slate-200 p-3">
                      {signatoryCandidates.map((candidate) => {
                        const checked = selectedSignerIds.includes(
                          candidate.id,
                        );

                        return (
                          <label
                            key={candidate.id}
                            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition ${
                              checked
                                ? "border-edw-teal bg-teal-50/50"
                                : "border-slate-100 hover:border-slate-300"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={
                                submitting ||
                                (!checked && selectedSignerIds.length >= 10)
                              }
                              onChange={(event) => {
                                setSelectedSignerIds((previous) =>
                                  event.target.checked
                                    ? [...previous, candidate.id]
                                    : previous.filter(
                                        (id) => id !== candidate.id,
                                      ),
                                );
                              }}
                              className="mt-1 h-4 w-4 accent-edw-teal"
                            />

                            <div className="min-w-0 flex-1">
                              <p className="text-sm font-semibold text-edw-navy">
                                {candidate.fullName}
                              </p>

                              <p className="mt-0.5 text-xs text-slate-500">
                                {candidate.employeeNo ||
                                  "Nomor pegawai tidak tersedia"}
                              </p>

                              <p className="mt-1 text-xs text-slate-400">
                                {candidate.department?.name ||
                                  "Tanpa departemen"}
                              </p>
                            </div>

                            {checked && (
                              <span className="rounded-full bg-teal-100 px-2 py-1 text-xs font-semibold text-teal-700">
                                Dipilih
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Request Note */}
                <div>
                  <label className="mb-2 block text-sm font-semibold text-edw-navy">
                    Catatan Pengajuan
                    <span className="ml-1 font-normal text-slate-400">
                      (Opsional)
                    </span>
                  </label>

                  <textarea
                    value={requestNote}
                    onChange={(event) => setRequestNote(event.target.value)}
                    maxLength={2000}
                    rows={4}
                    disabled={submitting}
                    placeholder="Tuliskan catatan atau keterangan pengajuan tanda tangan..."
                    className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-50"
                  />

                  <p className="mt-1 text-right text-xs text-slate-400">
                    {requestNote.length}/2000
                  </p>
                </div>

                {/* Feedback */}
                {submitError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                    {submitError}
                  </div>
                )}

                {/* Submit Button */}
                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <button
                    type="button"
                    onClick={() => void handleSubmitRequest()}
                    disabled={
                      submitting ||
                      loadingDetail ||
                      !selectedDocument ||
                      !selectedVersionId
                    }
                    className="inline-flex items-center gap-2 rounded-xl bg-edw-teal px-5 py-3 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Send size={16} />

                    {submitting ? "Mengajukan..." : "Submit Request"}
                  </button>
                </div>
              </div>
            )}

            {/* Loading */}
            {loading && (
              <div className="py-12 text-center text-sm text-slate-500">
                Memuat data...
              </div>
            )}

            {/* Error */}
            {!loading && error && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                {error}
              </div>
            )}

            {/* Incoming Requests */}

            {/* Incoming Requests */}
            {!loading && !error && currentTab === "incoming" && (
              <div className="space-y-4">
                {selectedIncomingId ? (
                  <div className="space-y-5">
                    {/* Detail Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <BackButton
                          onClick={handleCloseIncomingDetail}
                          ariaLabel="Kembali ke daftar pengajuan"
                          className="mb-2"
                        />

                        <h3 className="text-lg font-bold text-edw-navy">
                          Detail Pengajuan Tanda Tangan
                        </h3>
                      </div>

                      {incomingDetail && (
                        <StatusBadge status={incomingDetail.status} />
                      )}
                    </div>

                    {/* Detail Loading */}
                    {loadingIncomingDetail && (
                      <div className="rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
                        Memuat detail pengajuan...
                      </div>
                    )}

                    {/* Detail Content */}
                    {!loadingIncomingDetail && incomingDetail && (
                      <>
                        {/* Document Information */}
                        <div className="rounded-xl border border-slate-200 p-5">
                          <div className="flex items-start gap-3">
                            <FileText
                              className="mt-1 shrink-0 text-edw-teal"
                              size={24}
                            />

                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-medium text-slate-400">
                                {incomingDetail.requestNumber}
                              </p>

                              <h4 className="mt-1 text-lg font-bold text-edw-navy">
                                {incomingDetail.document.title}
                              </h4>

                              <p className="mt-1 text-sm text-slate-500">
                                {incomingDetail.document.documentNumber}
                              </p>

                              <p className="mt-2 text-xs text-slate-500">
                                Versi dokumen:{" "}
                                {incomingDetail.documentMajorVersion}.
                                {incomingDetail.documentMinorVersion}
                              </p>
                            </div>
                          </div>
                        </div>

                        {/* Document Preview */}
                        <div className="space-y-4 rounded-xl border border-slate-200 p-5">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <h4 className="font-semibold text-edw-navy">
                                Preview Dokumen
                              </h4>
                              <p className="mt-1 text-xs text-slate-500">
                                Periksa isi dokumen sebelum meneruskan
                                pengajuan.
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => setIncomingPreviewOpen(true)}
                              disabled={!incomingDetail.documentVersion}
                              className="rounded-lg bg-edw-teal px-4 py-2 text-sm font-semibold text-white hover:bg-edw-teal/90 disabled:opacity-50"
                            >
                              Buka di OpenDoc
                            </button>
                          </div>

                          {!incomingDetail.documentVersion && (
                            <p className="text-sm text-red-600">
                              Versi dokumen yang terikat pada request tidak
                              tersedia untuk preview.
                            </p>
                          )}
                        </div>

                        {/* QR Placement Status */}
                        <div className="rounded-xl border border-slate-200 p-5">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <h4 className="font-semibold text-edw-navy">
                                Status QR Tanda Tangan
                              </h4>
                              <p className="mt-1 text-xs text-slate-500">
                                Status penyimpanan QR pada Working Copy dokumen.
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                if (!selectedTask) return;
                                void loadTaskWorkspace(
                                  selectedTask.signatureRequest.id,
                                );
                              }}
                              disabled={loadingTaskWorkspace}
                              className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                            >
                              {loadingTaskWorkspace
                                ? "Memuat..."
                                : "Refresh Status"}
                            </button>
                          </div>

                          {loadingTaskWorkspace ? (
                            <p className="mt-3 text-sm text-slate-500">
                              Memeriksa status QR...
                            </p>
                          ) : !taskWorkspace ? (
                            <p className="mt-3 text-sm text-amber-700">
                              Status Working Copy belum tersedia.
                            </p>
                          ) : (
                            (() => {
                              const activePlacement =
                                taskWorkspace.qrPlacements.find(
                                  (placement) =>
                                    placement.signerId ===
                                    taskWorkspace.activeSigner?.signerId,
                                );

                              return (
                                <div className="mt-3">
                                  {activePlacement?.state === "PLACED" ||
                                  activePlacement?.state === "LOCKED" ? (
                                    <span className="inline-flex rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
                                      QR TERSIMPAN
                                    </span>
                                  ) : (
                                    <span className="inline-flex rounded-full bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-700">
                                      QR BELUM DITEMPATKAN
                                    </span>
                                  )}

                                  <p className="mt-2 text-xs text-slate-500">
                                    Revision Working Copy:{" "}
                                    {taskWorkspace.currentRevision}
                                  </p>
                                </div>
                              );
                            })()
                          )}
                        </div>

                        {/* Requester Information */}
                        <div className="rounded-xl border border-slate-200 p-5">
                          <h4 className="mb-4 font-semibold text-edw-navy">
                            Informasi Pemohon
                          </h4>

                          <div className="grid gap-4 sm:grid-cols-2">
                            <div>
                              <p className="text-xs text-slate-400">
                                Nama Pemohon
                              </p>
                              <p className="mt-1 text-sm font-medium text-slate-700">
                                {incomingDetail.requester.fullName}
                              </p>
                            </div>

                            <div>
                              <p className="text-xs text-slate-400">
                                Nomor Pegawai
                              </p>
                              <p className="mt-1 text-sm font-medium text-slate-700">
                                {incomingDetail.requester.employeeNo || "-"}
                              </p>
                            </div>

                            <div>
                              <p className="text-xs text-slate-400">
                                Departemen
                              </p>
                              <p className="mt-1 text-sm font-medium text-slate-700">
                                {incomingDetail.requester.department?.name ||
                                  "-"}
                              </p>
                            </div>

                            <div>
                              <p className="text-xs text-slate-400">
                                Tanggal Pengajuan
                              </p>
                              <p className="mt-1 text-sm font-medium text-slate-700">
                                {new Date(
                                  incomingDetail.submittedAt,
                                ).toLocaleString("id-ID", {
                                  dateStyle: "long",
                                  timeStyle: "short",
                                })}
                              </p>
                            </div>
                          </div>

                          {incomingDetail.requestNote && (
                            <div className="mt-5 border-t border-slate-100 pt-4">
                              <p className="text-xs text-slate-400">
                                Catatan Pengajuan
                              </p>

                              <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">
                                {incomingDetail.requestNote}
                              </p>
                            </div>
                          )}
                        </div>

                        {/* Proposed Signatories */}
                        <div className="rounded-xl border border-slate-200 p-5">
                          <div className="mb-4">
                            <h4 className="font-semibold text-edw-navy">
                              Calon Penanda Tangan
                            </h4>

                            <p className="mt-1 text-xs text-slate-500">
                              Daftar kandidat yang diajukan oleh pemohon.
                            </p>
                          </div>

                          {incomingDetail.proposedSigners.length === 0 ? (
                            <EmptyState message="Tidak ada calon penanda tangan." />
                          ) : (
                            <div className="space-y-2">
                              {incomingDetail.proposedSigners.map((item) => (
                                <div
                                  key={item.id}
                                  className="flex items-center gap-3 rounded-lg border border-slate-100 p-3"
                                >
                                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-edw-teal">
                                    {item.stepOrder}
                                  </div>

                                  <div className="min-w-0 flex-1">
                                    <p className="text-sm font-semibold text-edw-navy">
                                      {item.signer.fullName}
                                    </p>

                                    <p className="mt-1 text-xs text-slate-500">
                                      {item.signer.employeeNo ||
                                        "Nomor pegawai -"}
                                      {" · "}
                                      {item.signer.department?.name ||
                                        "Tanpa departemen"}
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Review Information */}
                        {incomingDetail.reviewNote && (
                          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                            <p className="text-sm font-semibold text-amber-800">
                              Catatan Review
                            </p>

                            <p className="mt-2 whitespace-pre-wrap text-sm text-amber-700">
                              {incomingDetail.reviewNote}
                            </p>
                          </div>
                        )}

                        {incomingDetail.status === "UNDER_REVIEW" &&
                          incomingDetail.reviewedById === user.id && (
                            <div className="space-y-4 rounded-xl border border-teal-200 bg-teal-50/30 p-5">
                              <div>
                                <h4 className="font-semibold text-edw-navy">
                                  Penetapan Signatory Final
                                </h4>
                                <p className="mt-1 text-xs text-slate-500">
                                  Rekomendasi pemohon sudah dipilih sebagai
                                  awal. Pilih signer final dan atur stepOrder.
                                  Signer pertama menjalankan Management Review,
                                  lalu tetap melakukan Signature Approval.
                                </p>
                              </div>

                              {loadingCandidates ? (
                                <p className="text-sm text-slate-500">
                                  Memuat daftar kandidat...
                                </p>
                              ) : signatoryCandidates.length === 0 ? (
                                <EmptyState message="Tidak ada kandidat penanda tangan yang memenuhi persyaratan." />
                              ) : (
                                <div className="max-h-72 space-y-2 overflow-y-auto">
                                  {signatoryCandidates.map((candidate) => {
                                    const approved =
                                      incomingDetail.signers.some(
                                        (signer) =>
                                          signer.user.id === candidate.id &&
                                          signer.status === "APPROVED",
                                      );
                                    const checked =
                                      selectedFinalSignerIds.includes(
                                        candidate.id,
                                      );
                                    const reachedLimit =
                                      selectedFinalSignerIds.length >= 10;

                                    return (
                                      <label
                                        key={candidate.id}
                                        className={`flex items-center gap-3 rounded-lg border p-3 transition ${
                                          checked
                                            ? "border-edw-teal bg-teal-50"
                                            : "border-slate-200 bg-white"
                                        } ${
                                          approved || (!checked && reachedLimit)
                                            ? "cursor-not-allowed opacity-50"
                                            : "cursor-pointer hover:border-edw-teal"
                                        }`}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          disabled={
                                            processingReview ||
                                            approved ||
                                            (!checked && reachedLimit)
                                          }
                                          onChange={(event) => {
                                            setSelectedFinalSignerIds(
                                              (previous) =>
                                                event.target.checked
                                                  ? [...previous, candidate.id]
                                                  : previous.filter(
                                                      (id) =>
                                                        id !== candidate.id,
                                                    ),
                                            );
                                          }}
                                          className="h-4 w-4 accent-edw-teal"
                                        />
                                        <div className="min-w-0 flex-1">
                                          <p className="text-sm font-semibold text-edw-navy">
                                            {candidate.fullName}
                                          </p>
                                          <p className="mt-1 text-xs text-slate-500">
                                            {candidate.employeeNo ||
                                              "Nomor pegawai -"}
                                            {" · "}
                                            {candidate.department?.name ||
                                              "Tanpa departemen"}
                                          </p>
                                        </div>
                                        {approved && (
                                          <span className="text-xs font-medium text-slate-500">
                                            Sudah menyetujui
                                          </span>
                                        )}
                                      </label>
                                    );
                                  })}
                                </div>
                              )}

                              {selectedFinalSignerIds.length > 0 && (
                                <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
                                  <p className="text-sm font-semibold text-edw-navy">
                                    Urutan Signer (stepOrder)
                                  </p>
                                  <p className="text-xs text-slate-500">
                                    Signer pertama juga menjalankan Management
                                    Review.
                                  </p>
                                  {selectedFinalSignerIds.map(
                                    (signerId, index) => {
                                      const signer = signatoryCandidates.find(
                                        (candidate) =>
                                          candidate.id === signerId,
                                      );
                                      if (!signer) return null;
                                      return (
                                        <div
                                          key={signerId}
                                          className="flex items-center gap-3 rounded-md bg-slate-50 px-3 py-2"
                                        >
                                          <span className="w-6 text-sm font-semibold text-slate-500">
                                            {index + 1}.
                                          </span>
                                          <span className="min-w-0 flex-1 truncate text-sm font-medium text-edw-navy">
                                            {signer.fullName}
                                          </span>
                                          <button
                                            type="button"
                                            aria-label={`Naikkan ${signer.fullName}`}
                                            disabled={
                                              processingReview || index === 0
                                            }
                                            onClick={() =>
                                              moveFinalSigner(index, -1)
                                            }
                                            className="rounded p-1 text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                                          >
                                            <ArrowUp size={16} />
                                          </button>
                                          <button
                                            type="button"
                                            aria-label={`Turunkan ${signer.fullName}`}
                                            disabled={
                                              processingReview ||
                                              index ===
                                                selectedFinalSignerIds.length -
                                                  1
                                            }
                                            onClick={() =>
                                              moveFinalSigner(index, 1)
                                            }
                                            className="rounded p-1 text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                                          >
                                            <ArrowDown size={16} />
                                          </button>
                                        </div>
                                      );
                                    },
                                  )}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-teal-100 pt-4">
                                <p className="text-xs text-slate-500">
                                  {selectedFinalSignerIds.length}/10 signatory
                                  final dipilih
                                </p>
                                {selectedFinalSignerIds.length === 0 && (
                                  <p className="text-xs font-medium text-red-600">
                                    Minimal satu signatory final harus dipilih.
                                  </p>
                                )}
                              </div>
                            </div>
                          )}

                        {/* Review Feedback */}
                        {reviewError && (
                          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                            {reviewError}
                          </div>
                        )}

                        {/* Review Actions */}
                        {(incomingDetail.status === "SUBMITTED" ||
                          (incomingDetail.status === "UNDER_REVIEW" &&
                            incomingDetail.reviewedById === user.id)) && (
                          <div className="space-y-4 rounded-xl border border-slate-200 p-5">
                            <div>
                              <h4 className="font-semibold text-edw-navy">
                                Tindakan Review
                              </h4>

                              <p className="mt-1 text-xs text-slate-500">
                                Proses pengajuan berdasarkan hasil pemeriksaan
                                dokumen dan calon penanda tangan.
                              </p>
                            </div>

                            {incomingDetail.status === "SUBMITTED" && (
                              <button
                                type="button"
                                onClick={() => void handleTakeRequest()}
                                disabled={processingReview}
                                className="inline-flex items-center justify-center gap-2 rounded-lg bg-edw-teal px-5 py-3 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {processingReview
                                  ? "Memproses..."
                                  : "Ambil Pengajuan untuk Review"}
                              </button>
                            )}

                            {incomingDetail.status === "UNDER_REVIEW" && (
                              <>
                                <div>
                                  <label className="mb-2 block text-sm font-medium text-edw-navy">
                                    Catatan Review
                                    <span className="ml-1 font-normal text-slate-400">
                                      (Opsional)
                                    </span>
                                  </label>

                                  <textarea
                                    value={reviewNote}
                                    onChange={(event) =>
                                      setReviewNote(event.target.value)
                                    }
                                    rows={3}
                                    maxLength={2000}
                                    disabled={processingReview}
                                    placeholder="Tuliskan catatan hasil pemeriksaan..."
                                    className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-50"
                                  />
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleForwardRequest()}
                                  disabled={
                                    processingReview ||
                                    loadingCandidates ||
                                    selectedFinalSignerIds.length === 0 ||
                                    selectedFinalSignerIds.length > 10
                                  }
                                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-edw-teal px-5 py-3 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {processingReview
                                    ? "Memproses..."
                                    : "Teruskan Pengajuan"}
                                </button>

                                <div className="border-t border-slate-100 pt-4">
                                  <label className="mb-2 block text-sm font-medium text-edw-navy">
                                    Alasan Pengembalian
                                  </label>

                                  <textarea
                                    value={returnReason}
                                    onChange={(event) =>
                                      setReturnReason(event.target.value)
                                    }
                                    rows={3}
                                    maxLength={2000}
                                    disabled={processingReview}
                                    placeholder="Jelaskan hal yang perlu diperbaiki oleh pemohon..."
                                    className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-50"
                                  />

                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleReturnForCorrection()
                                    }
                                    disabled={
                                      processingReview || !returnReason.trim()
                                    }
                                    className="mt-3 inline-flex items-center justify-center rounded-lg border border-orange-200 bg-orange-50 px-5 py-3 text-sm font-semibold text-orange-700 transition hover:bg-orange-100 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    {processingReview
                                      ? "Memproses..."
                                      : "Kembalikan untuk Perbaikan"}
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setReviewError("");
                                    setCancelRequestReason("");
                                    setShowCancelRequestModal(true);
                                  }}
                                  disabled={processingReview}
                                  className="inline-flex items-center justify-center rounded-lg border border-red-200 bg-red-50 px-5 py-3 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  Batalkan Seluruh Pengajuan
                                </button>
                              </>
                            )}
                          </div>
                        )}

                        {incomingDetail.status === "UNDER_REVIEW" &&
                          incomingDetail.reviewedById !== user.id && (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                              Request ini sedang ditangani reviewer lain. Detail
                              ditampilkan tanpa tindakan yang dapat diedit.
                            </div>
                          )}
                      </>
                    )}

                    {!loadingIncomingDetail &&
                      !incomingDetail &&
                      reviewError && (
                        <button
                          type="button"
                          onClick={() =>
                            selectedIncomingId &&
                            void handleOpenIncomingDetail(selectedIncomingId)
                          }
                          className="text-sm font-semibold text-edw-teal hover:underline"
                        >
                          Coba muat ulang detail
                        </button>
                      )}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {incoming.length === 0 ? (
                      <EmptyState message="Belum ada pengajuan yang menunggu atau sedang Anda review." />
                    ) : (
                      <>
                        {submittedIncoming.length > 0 && (
                          <section className="space-y-3">
                            <h3 className="text-sm font-semibold text-slate-600">
                              Menunggu Review
                            </h3>
                            {submittedIncoming.map(renderIncomingRequest)}
                          </section>
                        )}
                        {reviewingIncoming.length > 0 && (
                          <section className="space-y-3">
                            <h3 className="text-sm font-semibold text-slate-600">
                              Sedang Direview oleh Anda
                            </h3>
                            {reviewingIncoming.map(renderIncomingRequest)}
                          </section>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Management Review */}
            {!loading &&
              !error &&
              currentTab === "tasks" &&
              selectedManagementTask && (
                <div className="space-y-5">
                  {managementActionError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                      {managementActionError}
                    </div>
                  )}

                  {selectedManagementTask ? (
                    <div className="space-y-5">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <BackButton
                            onClick={() => {
                              setSelectedManagementTask(null);
                              setManagementReviewNote("");
                              setManagementRejectReason("");
                              setManagementActionError("");
                              setManagementPreviewOpen(false);
                            }}
                            ariaLabel="Kembali ke daftar review"
                            className="mb-2"
                          />

                          <h3 className="text-lg font-bold text-edw-navy">
                            Detail Management Review
                          </h3>

                          <p className="mt-1 text-xs text-slate-500">
                            {selectedManagementTask.requestNumber}
                          </p>
                        </div>

                        <StatusBadge status={selectedManagementTask.status} />
                      </div>

                      {/* Document Information */}
                      <div className="rounded-xl border border-slate-200 p-5">
                        <div className="flex items-start gap-3">
                          <FileText
                            className="mt-1 shrink-0 text-edw-teal"
                            size={24}
                          />

                          <div className="min-w-0">
                            <h4 className="font-semibold text-edw-navy">
                              {selectedManagementTask.document.title}
                            </h4>

                            <p className="mt-1 text-sm text-slate-500">
                              {selectedManagementTask.document.documentNumber}
                            </p>

                            <p className="mt-2 text-xs text-slate-500">
                              Versi dokumen:{" "}
                              {selectedManagementTask.documentMajorVersion}.
                              {selectedManagementTask.documentMinorVersion}
                            </p>

                            <p className="mt-1 break-all text-xs text-slate-400">
                              {selectedManagementTask.snapshotFileName}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Requester Information */}
                      <div className="rounded-xl border border-slate-200 p-5">
                        <h4 className="mb-4 font-semibold text-edw-navy">
                          Informasi Pemohon
                        </h4>

                        <div className="grid gap-4 sm:grid-cols-2">
                          <div>
                            <p className="text-xs text-slate-400">
                              Nama Pemohon
                            </p>
                            <p className="mt-1 text-sm font-medium text-slate-700">
                              {selectedManagementTask.requester.fullName}
                            </p>
                          </div>

                          <div>
                            <p className="text-xs text-slate-400">
                              Nomor Pegawai
                            </p>
                            <p className="mt-1 text-sm font-medium text-slate-700">
                              {selectedManagementTask.requester.employeeNo ||
                                "-"}
                            </p>
                          </div>

                          <div>
                            <p className="text-xs text-slate-400">
                              Tanggal Diteruskan
                            </p>
                            <p className="mt-1 text-sm font-medium text-slate-700">
                              {selectedManagementTask.forwardedAt
                                ? new Date(
                                    selectedManagementTask.forwardedAt,
                                  ).toLocaleString("id-ID", {
                                    dateStyle: "long",
                                    timeStyle: "short",
                                  })
                                : "-"}
                            </p>
                          </div>
                        </div>

                        {selectedManagementTask.requestNote && (
                          <div className="mt-5 border-t border-slate-100 pt-4">
                            <p className="text-xs text-slate-400">
                              Catatan Pengajuan
                            </p>
                            <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">
                              {selectedManagementTask.requestNote}
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Signer Information */}
                      <div className="rounded-xl border border-slate-200 p-5">
                        <h4 className="mb-4 font-semibold text-edw-navy">
                          Daftar Penanda Tangan
                        </h4>

                        <div className="space-y-3">
                          {selectedManagementTask.signers.map((signer) => (
                            <div
                              key={signer.id}
                              className="flex items-center gap-3 rounded-lg border border-slate-100 p-3"
                            >
                              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-edw-teal">
                                {signer.stepOrder}
                              </div>

                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-edw-navy">
                                  {signer.signer.fullName}
                                </p>
                                <p className="mt-1 text-xs text-slate-500">
                                  {signer.signer.employeeNo || "-"}
                                </p>
                              </div>

                              <StatusBadge status={signer.status} />
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* Document Preview */}
                      <div className="rounded-xl border border-slate-200 p-5">
                        <h4 className="font-semibold text-edw-navy">
                          Pemeriksaan Dokumen
                        </h4>

                        <p className="mt-1 text-xs text-slate-500">
                          Periksa isi dokumen sebelum memberikan keputusan
                          Management.
                        </p>

                        <button
                          type="button"
                          onClick={() => setManagementPreviewOpen(true)}
                          className="mt-4 rounded-lg bg-edw-teal px-4 py-2 text-sm font-semibold text-white hover:bg-edw-teal/90"
                        >
                          Buka di OpenDoc
                        </button>
                      </div>

                      {/* Decision */}
                      <div className="space-y-4 rounded-xl border border-slate-200 p-5">
                        <h4 className="font-semibold text-edw-navy">
                          Keputusan Management
                        </h4>

                        <div>
                          <label className="mb-2 block text-sm font-medium text-edw-navy">
                            Catatan Persetujuan (Opsional)
                          </label>

                          <textarea
                            value={managementReviewNote}
                            onChange={(event) =>
                              setManagementReviewNote(event.target.value)
                            }
                            rows={3}
                            maxLength={2000}
                            disabled={processingManagementAction}
                            placeholder="Catatan atau arahan Management..."
                            className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-50"
                          />
                        </div>

                        <div>
                          <label className="mb-2 block text-sm font-medium text-edw-navy">
                            Alasan Penolakan atau Perbaikan
                          </label>

                          <textarea
                            value={managementRejectReason}
                            onChange={(event) =>
                              setManagementRejectReason(event.target.value)
                            }
                            rows={3}
                            maxLength={2000}
                            disabled={processingManagementAction}
                            placeholder="Wajib diisi apabila ditolak atau dikembalikan untuk perbaikan..."
                            className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-50"
                          />
                        </div>

                        <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4">
                          <button
                            type="button"
                            onClick={() =>
                              void handleRequestManagementCorrection()
                            }
                            disabled={
                              processingManagementAction ||
                              !managementRejectReason.trim()
                            }
                            className="rounded-lg border border-amber-200 bg-amber-50 px-5 py-3 text-sm font-semibold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {processingManagementAction
                              ? "Memproses..."
                              : "Minta Perbaikan"}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRejectManagementReview()}
                            disabled={
                              processingManagementAction ||
                              !managementRejectReason.trim()
                            }
                            className="rounded-lg border border-red-200 bg-red-50 px-5 py-3 text-sm font-semibold text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {processingManagementAction
                              ? "Memproses..."
                              : "Tolak Pengajuan"}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleApproveManagementReview()}
                            disabled={processingManagementAction}
                            className="rounded-lg bg-edw-teal px-5 py-3 text-sm font-semibold text-white hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {processingManagementAction
                              ? "Memproses..."
                              : "Setujui Pengajuan"}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {managementReviewTasks.length === 0 ? (
                        <EmptyState message="Belum ada pengajuan yang menunggu persetujuan Management." />
                      ) : (
                        managementReviewTasks.map((task) => (
                          <button
                            key={task.id}
                            type="button"
                            onClick={() => {
                              setSelectedTask(null);
                              setSelectedManagementTask(task);
                              setManagementReviewNote("");
                              setManagementRejectReason("");
                              setManagementActionError("");
                            }}
                            className="w-full rounded-xl border border-slate-200 p-4 text-left transition hover:border-edw-teal hover:bg-slate-50"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-xs font-medium text-slate-400">
                                  {task.requestNumber}
                                </p>

                                <h3 className="mt-1 font-semibold text-edw-navy">
                                  {task.document.title}
                                </h3>

                                <p className="mt-1 text-xs text-slate-500">
                                  {task.document.documentNumber} · Versi{" "}
                                  {task.documentMajorVersion}.
                                  {task.documentMinorVersion}
                                </p>

                                <p className="mt-2 text-xs text-slate-500">
                                  Pemohon: {task.requester.fullName}
                                </p>
                              </div>

                              <StatusBadge
                                status={task.managementReviewStatus}
                              />
                            </div>

                            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                              <span className="text-xs text-slate-400">
                                Periksa dan berikan keputusan
                              </span>

                              <span className="text-sm font-semibold text-edw-teal">
                                Lihat Detail →
                              </span>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}

            {/* Signature Tasks */}
            {!loading && !error && currentTab === "tasks" && selectedTask && (
              <div className="space-y-5">
                {selectedTask ? (
                  <div className="space-y-5">
                    {/* Detail Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <BackButton
                          onClick={handleCloseTaskDetail}
                          ariaLabel="Kembali ke daftar tugas"
                          className="mb-2"
                        />

                        <h3 className="text-lg font-bold text-edw-navy">
                          Detail Tugas Tanda Tangan
                        </h3>

                        <p className="mt-1 text-xs text-slate-500">
                          {selectedTask.signatureRequest.requestNumber}
                        </p>
                      </div>

                      <StatusBadge status={selectedTask.status} />
                    </div>

                    {/* Document Information */}
                    <div className="rounded-xl border border-slate-200 p-5">
                      <div className="flex items-start gap-3">
                        <FileText
                          className="mt-1 shrink-0 text-edw-teal"
                          size={24}
                        />

                        <div className="min-w-0 flex-1">
                          <h4 className="font-semibold text-edw-navy">
                            {selectedTask.signatureRequest.document.title}
                          </h4>

                          <p className="mt-1 text-sm text-slate-500">
                            {
                              selectedTask.signatureRequest.document
                                .documentNumber
                            }
                          </p>

                          <div className="mt-3 flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-700">
                              Versi{" "}
                              {
                                selectedTask.signatureRequest
                                  .documentMajorVersion
                              }
                              .
                              {
                                selectedTask.signatureRequest
                                  .documentMinorVersion
                              }
                            </span>

                            <StatusBadge
                              status={selectedTask.signatureRequest.status}
                            />
                          </div>
                        </div>
                      </div>

                      {selectedTask.signatureRequest.requestNote && (
                        <div className="mt-5 border-t border-slate-100 pt-4">
                          <p className="text-xs font-medium text-slate-400">
                            Catatan Pengajuan
                          </p>

                          <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">
                            {selectedTask.signatureRequest.requestNote}
                          </p>
                        </div>
                      )}
                    </div>

                    {/* Requester Information */}
                    <div className="rounded-xl border border-slate-200 p-5">
                      <h4 className="mb-4 font-semibold text-edw-navy">
                        Informasi Pemohon
                      </h4>

                      <div className="grid gap-4 sm:grid-cols-2">
                        <div>
                          <p className="text-xs text-slate-400">Nama Pemohon</p>
                          <p className="mt-1 text-sm font-medium text-slate-700">
                            {selectedTask.signatureRequest.requester.fullName ||
                              "-"}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs text-slate-400">
                            Nomor Pegawai
                          </p>
                          <p className="mt-1 text-sm font-medium text-slate-700">
                            {selectedTask.signatureRequest.requester
                              .employeeNo || "-"}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs text-slate-400">
                            Tanggal Penugasan
                          </p>
                          <p className="mt-1 text-sm font-medium text-slate-700">
                            {new Date(selectedTask.createdAt).toLocaleString(
                              "id-ID",
                              {
                                dateStyle: "long",
                                timeStyle: "short",
                              },
                            )}
                          </p>
                        </div>

                        <div>
                          <p className="text-xs text-slate-400">Nama File</p>
                          <p className="mt-1 break-all text-sm font-medium text-slate-700">
                            {selectedTask.signatureRequest.snapshotFileName}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Document Preview */}
                    <div className="space-y-4 rounded-xl border border-slate-200 p-5">
                      <div>
                        <h4 className="font-semibold text-edw-navy">
                          Tanda Tangan Dokumen
                        </h4>

                        <p className="mt-1 text-xs text-slate-500">
                          Periksa isi dan versi dokumen sebelum memberikan Tanda
                          tangan.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => setTaskPreviewOpen(true)}
                        className="rounded-lg bg-edw-teal px-4 py-2 text-sm font-semibold text-white hover:bg-edw-teal/90"
                      >
                        Buka file
                      </button>
                    </div>

                    {/* Action Feedback */}
                    {taskActionError && (
                      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                        {taskActionError}
                      </div>
                    )}

                    {/* Signature Actions */}
                    {selectedTask.status === "PENDING" &&
                      selectedTask.signatureRequest.status ===
                        "IN_SIGNATURE" && (
                        <div className="space-y-4 rounded-xl border border-slate-200 p-5">
                          <div>
                            <h4 className="font-semibold text-edw-navy">
                              Keputusan Penandatanganan
                            </h4>

                            <p className="mt-1 text-xs text-slate-500">
                              Pastikan dokumen sudah diperiksa sebelum
                              memberikan persetujuan atau penolakan.
                            </p>
                          </div>

                          <div>
                            <label className="mb-2 block text-sm font-medium text-edw-navy">
                              Alasan Penolakan
                            </label>

                            <textarea
                              value={taskRejectReason}
                              onChange={(event) =>
                                setTaskRejectReason(event.target.value)
                              }
                              rows={3}
                              maxLength={2000}
                              disabled={processingTask}
                              placeholder="Wajib diisi apabila Anda menolak penandatanganan..."
                              className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-50"
                            />

                            <p className="mt-1 text-right text-xs text-slate-400">
                              {taskRejectReason.length}/2000
                            </p>
                          </div>

                          <div className="flex flex-wrap justify-end gap-3 border-t border-slate-100 pt-4">
                            <button
                              type="button"
                              onClick={() => void handleRejectTask()}
                              disabled={
                                processingTask || !taskRejectReason.trim()
                              }
                              className="rounded-lg border border-red-200 bg-red-50 px-5 py-3 text-sm font-semibold text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {processingTask
                                ? "Memproses..."
                                : "Tolak Dokumen"}
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleSignTask()}
                              disabled={processingTask}
                              className="rounded-lg bg-edw-teal px-5 py-3 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {processingTask
                                ? "Memproses..."
                                : "Setujui Dokumen"}
                            </button>
                          </div>
                          {!canApproveTask && (
                            <p className="text-xs text-amber-700">
                              Persetujuan belum tersedia. Pastikan QR tanda
                              tangan Anda sudah ditempatkan dan tersimpan di
                              Working Copy.
                            </p>
                          )}
                        </div>
                      )}
                  </div>
                ) : (
                  /* Task List */
                  <div className="space-y-3">
                    {tasks.length === 0 ? (
                      <EmptyState message="Belum ada tugas tanda tangan." />
                    ) : (
                      tasks.map((task) => (
                        <button
                          key={task.id}
                          type="button"
                          onClick={() => void handleOpenTask(task)}
                          className="w-full rounded-xl border border-slate-200 p-4 text-left transition hover:border-edw-teal hover:bg-slate-50"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-slate-400">
                                {task.signatureRequest.requestNumber}
                              </p>

                              <h3 className="mt-1 font-semibold text-edw-navy">
                                {task.signatureRequest.document.title}
                              </h3>

                              <p className="mt-1 text-xs text-slate-500">
                                {task.signatureRequest.document.documentNumber}
                                {" · "}
                                Versi{" "}
                                {task.signatureRequest.documentMajorVersion}.
                                {task.signatureRequest.documentMinorVersion}
                              </p>

                              <p className="mt-2 text-xs text-slate-500">
                                Pemohon:{" "}
                                {task.signatureRequest.requester.fullName ||
                                  "-"}
                              </p>
                            </div>

                            <StatusBadge status={task.status} />
                          </div>

                          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                            <span className="text-xs text-slate-400">
                              Buka detail dan periksa dokumen
                            </span>

                            <span className="text-sm font-semibold text-edw-teal">
                              Lihat Detail →
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Unified My Tasks List */}
            {!loading &&
              !error &&
              currentTab === "tasks" &&
              !selectedManagementTask &&
              !selectedTask && (
                <div className="space-y-5">
                  {managementActionError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                      {managementActionError}
                    </div>
                  )}

                  {managementReviewTasks.length === 0 && tasks.length === 0 ? (
                    <EmptyState message="Tidak ada tugas yang perlu Anda tindak lanjuti." />
                  ) : (
                    <>
                      {managementReviewTasks.length > 0 && (
                        <section className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-slate-700">
                              Perlu Management Review
                            </h3>
                            <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">
                              {managementReviewTasks.length} tugas
                            </span>
                          </div>

                          {managementReviewTasks.map((task) => (
                            <button
                              key={`management-${task.id}`}
                              type="button"
                              onClick={() => {
                                setSelectedTask(null);
                                setSelectedManagementTask(task);
                                setManagementReviewNote("");
                                setManagementRejectReason("");
                                setManagementActionError("");
                              }}
                              className="w-full rounded-xl border border-slate-200 p-4 text-left transition hover:border-edw-teal hover:bg-slate-50"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-slate-400">
                                    {task.requestNumber}
                                  </p>
                                  <h3 className="mt-1 font-semibold text-edw-navy">
                                    {task.document.title}
                                  </h3>
                                  <p className="mt-1 text-xs text-slate-500">
                                    {task.document.documentNumber} · Versi{" "}
                                    {task.documentMajorVersion}.
                                    {task.documentMinorVersion}
                                  </p>
                                  <p className="mt-2 text-xs text-slate-500">
                                    Pemohon: {task.requester.fullName}
                                  </p>
                                </div>
                                <StatusBadge
                                  status={task.managementReviewStatus}
                                />
                              </div>
                              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                                <span className="text-xs text-slate-400">
                                  Periksa dan berikan keputusan Management
                                </span>
                                <span className="text-sm font-semibold text-edw-teal">
                                  Buka Detail →
                                </span>
                              </div>
                            </button>
                          ))}
                        </section>
                      )}

                      {tasks.length > 0 && (
                        <section className="space-y-3">
                          <div className="flex items-center justify-between">
                            <h3 className="text-sm font-semibold text-slate-700">
                              Perlu Signature Approval
                            </h3>
                            <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
                              {tasks.length} tugas
                            </span>
                          </div>

                          {tasks.map((task) => (
                            <button
                              key={`signature-${task.id}`}
                              type="button"
                              onClick={() => {
                                setSelectedManagementTask(null);
                                void handleOpenTask(task);
                              }}
                              className="w-full rounded-xl border border-slate-200 p-4 text-left transition hover:border-edw-teal hover:bg-slate-50"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-xs font-medium text-slate-400">
                                    {task.signatureRequest.requestNumber}
                                  </p>
                                  <h3 className="mt-1 font-semibold text-edw-navy">
                                    {task.signatureRequest.document.title}
                                  </h3>
                                  <p className="mt-1 text-xs text-slate-500">
                                    {
                                      task.signatureRequest.document
                                        .documentNumber
                                    }{" "}
                                    · Versi{" "}
                                    {task.signatureRequest.documentMajorVersion}
                                    .
                                    {task.signatureRequest.documentMinorVersion}
                                  </p>
                                  <p className="mt-2 text-xs text-slate-500">
                                    Pemohon:{" "}
                                    {task.signatureRequest.requester.fullName ||
                                      "-"}
                                  </p>
                                </div>
                                <StatusBadge status={task.status} />
                              </div>
                              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                                <span className="text-xs text-slate-400">
                                  Periksa DOCX dan lakukan persetujuan
                                </span>
                                <span className="text-sm font-semibold text-edw-teal">
                                  Buka Detail →
                                </span>
                              </div>
                            </button>
                          ))}
                        </section>
                      )}
                    </>
                  )}
                </div>
              )}

            {/* Signature History */}
            {!loading &&
              !error &&
              currentTab === "history" &&
              (selectedHistoryId ? (
                <SignatureHistoryDetail
                  requestId={selectedHistoryId}
                  permissions={user.permissions}
                  userId={user.id}
                  onBack={() => setSelectedHistoryId(null)}
                />
              ) : (
                <SignatureHistory onOpenDetail={setSelectedHistoryId} />
              ))}

            {/* Signature Profile */}
            {!loading && !error && currentTab === "profile" && (
              <SignatureProfileManagement />
            )}
          </section>

          {currentTab === "tasks" && selectedTask && taskPreviewOpen && (
            <DocumentPreview
              documentId={selectedTask.signatureRequest.document.id}
              documentName={selectedTask.signatureRequest.document.title}
              fileName={selectedTask.signatureRequest.snapshotFileName}
              mimeType={selectedTask.signatureRequest.snapshotMimeType}
              signingRequestId={selectedTask.signatureRequest.id}
              mode="preview"
              disablePrint
              onClose={() => {
                setTaskPreviewOpen(false);
                void loadTaskWorkspace(selectedTask.signatureRequest.id);
              }}
            />
          )}

          {currentTab === "tasks" &&
            selectedManagementTask &&
            managementPreviewOpen && (
              <DocumentPreview
                documentId={selectedManagementTask.document.id}
                documentName={selectedManagementTask.document.title}
                fileName={selectedManagementTask.snapshotFileName}
                mimeType={selectedManagementTask.snapshotMimeType}
                signatureSnapshotRequestId={selectedManagementTask.id}
                mode="preview"
                disablePrint
                onClose={() => setManagementPreviewOpen(false)}
              />
            )}

          {currentTab === "incoming" &&
            selectedIncomingId &&
            incomingPreviewOpen &&
            incomingDetail?.documentVersion && (
              <DocumentPreview
                documentId={incomingDetail.document.id}
                documentName={incomingDetail.document.title}
                versionId={incomingDetail.documentVersion.id}
                fileName={incomingDetail.documentVersion.originalFileName}
                mimeType={incomingDetail.documentVersion.mimeType}
                mode="preview"
                disablePrint
                onClose={() => setIncomingPreviewOpen(false)}
              />
            )}

          {showCancelRequestModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
              <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
                <h3 className="text-lg font-semibold text-edw-navy">
                  Batalkan Seluruh Pengajuan
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  Request akan berakhir dan tidak dapat diproses kembali.
                </p>
                <label className="mb-2 mt-5 block text-sm font-medium text-slate-700">
                  Alasan pembatalan (minimal 10 karakter)
                </label>
                <textarea
                  value={cancelRequestReason}
                  onChange={(event) =>
                    setCancelRequestReason(event.target.value)
                  }
                  rows={4}
                  disabled={processingReview}
                  className="w-full rounded-lg border border-slate-300 p-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-50"
                />
                {reviewError && (
                  <p className="mt-2 text-sm text-red-600">{reviewError}</p>
                )}
                <div className="mt-5 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowCancelRequestModal(false)}
                    disabled={processingReview}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm"
                  >
                    Kembali
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCancelEntireRequest()}
                    disabled={
                      processingReview || cancelRequestReason.trim().length < 10
                    }
                    className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {processingReview ? "Memproses..." : "Ya, Batalkan"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 px-5 py-12 text-center">
      <p className="text-sm text-slate-500">{message}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    SUBMITTED: "bg-blue-50 text-blue-700",
    UNDER_REVIEW: "bg-amber-50 text-amber-700",
    NEEDS_CORRECTION: "bg-orange-50 text-orange-700",
    APPROVED_FOR_SIGNATURE: "bg-teal-50 text-teal-700",
    IN_SIGNATURE: "bg-indigo-50 text-indigo-700",
    COMPLETED: "bg-green-50 text-green-700",
    FINALIZING: "bg-cyan-50 text-cyan-700",
    FINALIZATION_FAILED: "bg-red-50 text-red-700",
    APPROVED: "bg-green-50 text-green-700",
    REJECTED: "bg-red-50 text-red-700",
    CANCELLED: "bg-slate-100 text-slate-600",
    PENDING: "bg-amber-50 text-amber-700",
  };

  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${
        styles[status] ?? "bg-slate-100 text-slate-600"
      }`}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}
