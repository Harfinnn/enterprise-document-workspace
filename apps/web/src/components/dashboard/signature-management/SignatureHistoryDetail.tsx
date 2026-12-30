import { useCallback, useEffect, useState } from "react";
import {
  RefreshCw,
  FileText,
  UserRound,
  Users,
  CalendarDays,
  CheckCircle2,
  Circle,
  Clock3,
  ShieldCheck,
  AlertCircle,
  Pencil,
  Ban,
  X,
  Download,
} from "lucide-react";

import {
  SignatureRequestService,
  type SignatoryCandidate,
} from "../../../services/signature/signature.service";

import type {
  SignatureHistoryDetail,
  SignatureHistoryDetailResponse,
  SignatureRequestStatus,
  SignatureStoredPlacement,
} from "./signature.types";
import { CustomSelect, type SelectOption } from "../../ui/CustomSelect";

import BackButton from "../../ui/BackButton";

const PLACEMENT_MODE_OPTIONS: SelectOption<"OVERLAY" | "APPENDIX">[] = [
  { value: "OVERLAY", label: "OVERLAY" },
  { value: "APPENDIX", label: "APPENDIX" },
];

interface SignatureHistoryDetailProps {
  requestId: string;
  permissions: string[];
  userId: string;
  onBack: () => void;
}

const statusConfig: Record<
  SignatureRequestStatus,
  { label: string; className: string }
> = {
  SUBMITTED: {
    label: "Diajukan",
    className: "bg-blue-50 text-blue-700 ring-blue-200",
  },
  UNDER_REVIEW: {
    label: "Dalam Review",
    className: "bg-amber-50 text-amber-700 ring-amber-200",
  },
  PENDING_MANAGEMENT_REVIEW: {
    label: "Menunggu Review Management",
    className: "bg-amber-50 text-amber-700 ring-amber-200",
  },
  NEEDS_CORRECTION: {
    label: "Perlu Revisi",
    className: "bg-orange-50 text-orange-700 ring-orange-200",
  },
  APPROVED_FOR_SIGNATURE: {
    label: "Disetujui untuk Ditandatangani",
    className: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  },
  IN_SIGNATURE: {
    label: "Dalam Proses Tanda Tangan",
    className: "bg-violet-50 text-violet-700 ring-violet-200",
  },
  COMPLETED: {
    label: "Selesai",
    className: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  },
  FINALIZING: {
    label: "Finalisasi Dokumen",
    className: "bg-cyan-50 text-cyan-700 ring-cyan-200",
  },
  FINALIZATION_FAILED: {
    label: "Finalisasi Gagal",
    className: "bg-red-50 text-red-700 ring-red-200",
  },
  REJECTED: {
    label: "Ditolak",
    className: "bg-red-50 text-red-700 ring-red-200",
  },
  CANCELLED: {
    label: "Dibatalkan",
    className: "bg-slate-100 text-slate-600 ring-slate-200",
  },
};

const signerStatusConfig: Record<string, { label: string; className: string }> =
  {
    PENDING: {
      label: "Menunggu",
      className: "bg-amber-50 text-amber-700",
    },
    APPROVED: {
      label: "Ditandatangani",
      className: "bg-emerald-50 text-emerald-700",
    },
    REJECTED: {
      label: "Ditolak",
      className: "bg-red-50 text-red-700",
    },
    CANCELLED: {
      label: "Dibatalkan",
      className: "bg-slate-100 text-slate-600",
    },
  };

function formatDate(value: string | null) {
  if (!value) return "Belum tersedia";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "Tanggal tidak valid";

  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function getStatus(status: SignatureRequestStatus | string) {
  const configured = statusConfig[status as SignatureRequestStatus];
  if (configured) return configured;

  const label =
    typeof status === "string" && status.trim()
      ? status.trim().replaceAll("_", " ")
      : "Status tidak diketahui";

  return {
    label,
    className: "bg-slate-100 text-slate-700 ring-slate-200",
  };
}

function TimelineItem({
  title,
  description,
  date,
  completed,
  active,
}: {
  title: string;
  description: string;
  date: string | null;
  completed: boolean;
  active?: boolean;
}) {
  return (
    <div className="relative flex gap-3 pb-6 last:pb-0">
      <div className="relative flex flex-col items-center">
        {completed ? (
          <CheckCircle2
            size={21}
            className="relative z-10 shrink-0 text-emerald-600"
          />
        ) : active ? (
          <Clock3 size={21} className="relative z-10 shrink-0 text-amber-500" />
        ) : (
          <Circle size={21} className="relative z-10 shrink-0 text-slate-300" />
        )}

        <div className="absolute top-6 h-full w-px bg-slate-200 last:hidden" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex flex-col justify-between gap-1 sm:flex-row sm:items-start">
          <div>
            <p
              className={`text-sm font-semibold ${
                completed || active ? "text-edw-navy" : "text-slate-400"
              }`}
            >
              {title}
            </p>

            <p className="mt-0.5 text-xs text-slate-500">{description}</p>
          </div>

          <span className="shrink-0 text-xs text-slate-500">
            {date ? formatDate(date) : "Menunggu"}
          </span>
        </div>
      </div>
    </div>
  );
}

export default function SignatureHistoryDetail({
  requestId,
  permissions,
  userId,
  onBack,
}: SignatureHistoryDetailProps) {
  const [detail, setDetail] = useState<SignatureHistoryDetail | null>(null);

  const canAssignSigners = permissions.includes("signature.assign");
  const canCancelApproval = permissions.includes("signature.cancel");

  const [showSignerModal, setShowSignerModal] = useState(false);
  const [showPlacementWorkspace, setShowPlacementWorkspace] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [showCancelRequestModal, setShowCancelRequestModal] = useState(false);

  const [candidates, setCandidates] = useState<SignatoryCandidate[]>([]);
  const [selectedSignerIds, setSelectedSignerIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [normalizedPdfUrl, setNormalizedPdfUrl] = useState("");
  const [placementDrafts, setPlacementDrafts] = useState<
    SignatureStoredPlacement[]
  >([]);
  const [resubmitNote, setResubmitNote] = useState("");

  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState("");
  const [downloadLoading, setDownloadLoading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [pdfDownloadLoading, setPdfDownloadLoading] = useState(false);
  const [pdfDownloadError, setPdfDownloadError] = useState("");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadDetail = useCallback(async () => {
    try {
      const response = (await SignatureRequestService.getHistory(
        requestId,
      )) as SignatureHistoryDetailResponse;

      setDetail(response.data);
      setError("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memuat detail riwayat tanda tangan.",
      );
    } finally {
      setLoading(false);
    }
  }, [requestId]);

  const downloadFinalDocx = async () => {
    setDownloadLoading(true);
    setDownloadError("");
    try {
      const blob = await SignatureRequestService.getFinalDocx(requestId);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeRequestNumber =
        detail?.requestNumber.replace(/[^a-zA-Z0-9._-]+/g, "-") ||
        "signed-document";
      link.href = objectUrl;
      link.download = `signature-${safeRequestNumber}.docx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : "DOCX final tidak dapat diunduh.",
      );
    } finally {
      setDownloadLoading(false);
    }
  };

  const downloadFinalPdf = async () => {
    setPdfDownloadLoading(true);
    setPdfDownloadError("");
    try {
      const blob = await SignatureRequestService.getFinalPdf(requestId);
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeRequestNumber =
        detail?.requestNumber.replace(/[^a-zA-Z0-9._-]+/g, "-") ||
        "signed-document";
      link.href = objectUrl;
      link.download = `signature-${safeRequestNumber}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
    } catch (err) {
      setPdfDownloadError(
        err instanceof Error ? err.message : "PDF final tidak dapat diunduh.",
      );
    } finally {
      setPdfDownloadLoading(false);
    }
  };

  const openSignerModal = async () => {
    setActionError("");
    setReason("");
    setCandidates([]);
    setShowSignerModal(true);
    setActionLoading(true);

    try {
      const response = await SignatureRequestService.getSignatoryCandidates();

      setCandidates(response.data);

      const approvedSignerIds =
        detail?.signers
          .filter((signer) => signer.status === "APPROVED")
          .map((signer) => signer.user.id) ?? [];

      const existingSignerIds =
        detail?.signers
          .filter((signer) => signer.status === "PENDING")
          .map((signer) => signer.user.id) ?? [];

      const recommendedSignerIds =
        detail?.proposedSigners?.map((item) => item.user.id) ?? [];

      const initialSignerIds =
        existingSignerIds.length > 0 ? existingSignerIds : recommendedSignerIds;

      setSelectedSignerIds([
        ...new Set([...approvedSignerIds, ...initialSignerIds]),
      ]);

      // Placement dan QR tetap tidak disentuh.
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Gagal memuat daftar signatory.",
      );
    } finally {
      setActionLoading(false);
    }
  };

  const openPlacementWorkspace = async () => {
    setActionError("");
    try {
      if (!detail?.normalizedPdf)
        throw new Error("Normalized PDF belum tersedia.");
      const candidateResponse =
        await SignatureRequestService.getSignatoryCandidates();
      setCandidates(candidateResponse.data);
      const existingIds = detail.signers.map((signer) => signer.user.id);
      const selected = existingIds.length
        ? existingIds
        : (detail.proposedSigners ?? []).map((signer) => signer.user.id);
      setSelectedSignerIds(selected);
      const savedBySigner = new Map(
        detail.signerPlacements.map((item) => [item.signerUserId, item]),
      );
      const firstPage = detail.normalizedPdf.pages[0];
      setPlacementDrafts(
        selected
          .filter(
            (id) =>
              !detail.signers.some(
                (s) => s.user.id === id && s.status === "APPROVED",
              ),
          )
          .map(
            (id, index) =>
              savedBySigner.get(id) ?? {
                signerUserId: id,
                placementMode: "OVERLAY",
                visualOrder: index + 1,
                pageIndex: 0,
                x: 36,
                y: 36,
                width: 180,
                height: 60,
                pageWidth: firstPage.width,
                pageHeight: firstPage.height,
                pageRotation: firstPage.rotation,
                cropBox: firstPage.cropBox,
                sourceSnapshotChecksum: detail.normalizedPdf!.checksumSha256,
                coordinateVersion: 1,
              },
          ),
      );
      const previewBlob =
        await SignatureRequestService.getNormalizedPdfPreview(requestId);
      setNormalizedPdfUrl(URL.createObjectURL(previewBlob));
      setShowPlacementWorkspace(true);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Workspace placement gagal dibuka.",
      );
    }
  };

  const updatePlacementDraft = (
    index: number,
    patch: Partial<SignatureStoredPlacement>,
  ) => {
    setPlacementDrafts((current) =>
      current.map((placement, itemIndex) => {
        if (itemIndex !== index) return placement;
        const next = { ...placement, ...patch };
        if (
          patch.pageIndex !== undefined &&
          patch.pageIndex !== null &&
          detail?.normalizedPdf?.pages[patch.pageIndex]
        ) {
          const page = detail.normalizedPdf.pages[patch.pageIndex];
          Object.assign(next, {
            pageWidth: page.width,
            pageHeight: page.height,
            pageRotation: page.rotation,
            cropBox: page.cropBox,
          });
        }
        if (patch.placementMode === "APPENDIX")
          Object.assign(next, {
            pageIndex: null,
            x: null,
            y: null,
            width: null,
            height: null,
            pageWidth: null,
            pageHeight: null,
            pageRotation: null,
            cropBox: null,
          });
        if (patch.placementMode === "OVERLAY" && next.pageIndex === null) {
          const page = detail?.normalizedPdf?.pages[0];
          Object.assign(next, {
            pageIndex: 0,
            x: 36,
            y: 36,
            width: 180,
            height: 60,
            pageWidth: page?.width,
            pageHeight: page?.height,
            pageRotation: page?.rotation,
            cropBox: page?.cropBox,
          });
        }
        return next;
      }),
    );
  };

  const handleSavePlacementWorkspace = async () => {
    setActionLoading(true);
    setActionError("");

    try {
      if (!detail?.normalizedPdf) {
        throw new Error("Normalized PDF belum tersedia.");
      }

      if (detail.status === "APPROVED_FOR_SIGNATURE") {
        if (selectedSignerIds.length === 0) {
          throw new Error("Pilih minimal satu signatory.");
        }

        await SignatureRequestService.assignSigners(
          requestId,
          selectedSignerIds,
          reason.trim(),
          placementDrafts,
        );
      } else {
        await SignatureRequestService.saveSignerPlacements(
          requestId,
          placementDrafts,
        );
      }

      setShowPlacementWorkspace(false);

      if (normalizedPdfUrl) {
        URL.revokeObjectURL(normalizedPdfUrl);
      }

      setNormalizedPdfUrl("");
      await loadDetail();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Gagal menyimpan konfigurasi placement.",
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleSaveSigners = async () => {
    const isUpdating = detail?.status === "IN_SIGNATURE";

    if (selectedSignerIds.length === 0) {
      setActionError("Pilih minimal satu signatory.");
      return;
    }

    if (isUpdating && reason.trim().length < 10) {
      setActionError("Alasan perubahan minimal 10 karakter.");
      return;
    }

    setActionLoading(true);
    setActionError("");

    try {
      if (detail?.status === "APPROVED_FOR_SIGNATURE") {
        await SignatureRequestService.assignSigners(
          requestId,
          selectedSignerIds,
          reason.trim(),
          placementDrafts,
        );
      } else if (detail?.status === "IN_SIGNATURE") {
        const approvedSignerIds = detail.signers
          .filter((signer) => signer.status === "APPROVED")
          .map((signer) => signer.user.id);

        const editableSignerIds = selectedSignerIds.filter(
          (id) => !approvedSignerIds.includes(id),
        );

        if (editableSignerIds.length === 0) {
          throw new Error(
            "Minimal satu penandatangan yang masih berstatus PENDING harus dipilih.",
          );
        }

        await SignatureRequestService.updateSigners(
          requestId,
          editableSignerIds,
          reason.trim(),
        );
      }

      setShowSignerModal(false);
      await loadDetail();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Gagal menyimpan perubahan signatory.",
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelApproval = async () => {
    if (reason.trim().length < 10) {
      setActionError("Alasan pembatalan minimal 10 karakter.");
      return;
    }

    setActionLoading(true);
    setActionError("");

    try {
      await SignatureRequestService.cancelApproval(requestId, reason.trim());

      setShowCancelModal(false);
      setReason("");
      setLoading(true);
      await loadDetail();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Gagal membatalkan persetujuan.",
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelRequest = async () => {
    if (reason.trim().length < 10) {
      setActionError("Alasan pembatalan minimal 10 karakter.");
      return;
    }

    setActionLoading(true);
    setActionError("");

    try {
      await SignatureRequestService.cancelRequest(requestId, reason.trim());
      setShowCancelRequestModal(false);
      setReason("");
      await loadDetail();
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : "Gagal membatalkan seluruh pengajuan.",
      );
    } finally {
      setActionLoading(false);
    }
  };

  const handleResubmit = async () => {
    if (!detail || detail.status !== "NEEDS_CORRECTION") {
      return;
    }

    setActionLoading(true);
    setActionError("");

    try {
      await SignatureRequestService.resubmitRequest(
        requestId,
        resubmitNote.trim() || undefined,
      );

      setResubmitNote("");
      await loadDetail();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Gagal mengirim ulang pengajuan.",
      );
    } finally {
      setActionLoading(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadDetail();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadDetail]);

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-12 text-center">
        <RefreshCw size={25} className="mx-auto animate-spin text-edw-teal" />

        <p className="mt-3 text-sm text-slate-500">
          Memuat detail riwayat tanda tangan...
        </p>
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-4">
        <BackButton onClick={onBack} ariaLabel="Kembali ke Riwayat" />

        <div className="rounded-xl border border-red-200 bg-red-50 p-5">
          <div className="flex items-start gap-3">
            <AlertCircle size={20} className="mt-0.5 shrink-0 text-red-600" />

            <div className="flex-1">
              <p className="font-semibold text-red-800">Gagal Memuat Detail</p>

              <p className="mt-1 text-sm text-red-700">
                {error || "Data riwayat tidak ditemukan."}
              </p>

              <button
                type="button"
                onClick={() => void loadDetail()}
                className="mt-3 text-sm font-semibold text-red-700 hover:underline"
              >
                Coba lagi
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const status = getStatus(detail.status);

  const isRejected = detail.status === "REJECTED";
  const isCancelled = detail.status === "CANCELLED";

  const timelineSteps = [
    {
      title: "Pengajuan Dibuat",
      description: `Diajukan oleh ${detail.requester.fullName}`,
      date: detail.timeline.submittedAt,
      completed: true,
    },
    {
      title: "Review Document Control",
      description: detail.reviewer
        ? `Direview oleh ${detail.reviewer.fullName}`
        : "Menunggu penugasan reviewer",
      date: detail.timeline.reviewedAt,
      completed: Boolean(detail.timeline.reviewedAt),
      active: !detail.timeline.reviewedAt && detail.status === "SUBMITTED",
    },
    {
      title: "Diteruskan untuk Tanda Tangan",
      description: "Pengajuan diteruskan ke tahap penandatanganan",
      date: detail.timeline.forwardedAt,
      completed: Boolean(detail.timeline.forwardedAt),
    },
    {
      title:
        detail.status === "COMPLETED" && detail.timeline.completedAt
          ? "Tanda Tangan Selesai"
          : "Menunggu Tanda Tangan",
      description:
        detail.status === "COMPLETED" && detail.timeline.completedAt
          ? "Seluruh proses penandatanganan telah selesai"
          : "Menunggu seluruh penandatangan menyelesaikan tugas",
      date: detail.timeline.completedAt,
      completed:
        detail.status === "COMPLETED" && Boolean(detail.timeline.completedAt),
      active: ["APPROVED_FOR_SIGNATURE", "IN_SIGNATURE", "FINALIZING"].includes(
        detail.status,
      ),
    },
    ...(isCancelled
      ? [
          {
            title: "Pengajuan Dibatalkan",
            description: detail.cancellation?.cancelledBy
              ? `Dibatalkan oleh ${detail.cancellation.cancelledBy.fullName}`
              : "Pengajuan dibatalkan oleh Document Control",
            date:
              detail.cancellation?.cancelledAt ?? detail.timeline.cancelledAt,
            completed: true,
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <section>
        <BackButton
          onClick={onBack}
          ariaLabel="Kembali ke Riwayat"
          className="mb-4"
        />

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-edw-teal">
              Signature Management
            </p>

            <h2 className="mt-1 text-2xl font-bold text-edw-navy">
              Detail Riwayat Tanda Tangan
            </h2>

            <p className="mt-1 text-sm text-slate-500">
              {detail.requestNumber}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex w-fit rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ring-inset ${status.className}`}
            >
              {status.label}
            </span>
            {detail.status === "COMPLETED" &&
              permissions.includes("document.download") && (
                <>
                  <button
                    type="button"
                    onClick={() => void downloadFinalDocx()}
                    disabled={downloadLoading}
                    className="inline-flex items-center gap-2 rounded-lg bg-edw-teal px-3 py-2 text-sm font-semibold text-white transition hover:bg-edw-navy disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {downloadLoading ? (
                      <RefreshCw size={15} className="animate-spin" />
                    ) : (
                      <Download size={15} />
                    )}
                    Unduh DOCX Final
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadFinalPdf()}
                    disabled={pdfDownloadLoading}
                    className="inline-flex items-center gap-2 rounded-lg border border-edw-teal bg-white px-3 py-2 text-sm font-semibold text-edw-teal transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {pdfDownloadLoading ? (
                      <RefreshCw size={15} className="animate-spin" />
                    ) : (
                      <Download size={15} />
                    )}
                    {pdfDownloadLoading ? "Memproses PDF..." : "Download PDF"}
                  </button>
                </>
              )}
          </div>
        </div>
        {downloadError && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {downloadError}
          </p>
        )}
        {pdfDownloadError && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {pdfDownloadError}
          </p>
        )}
      </section>

      {/* Document Information */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex items-center gap-2">
          <FileText size={18} className="text-edw-teal" />

          <h3 className="font-semibold text-edw-navy">Informasi Dokumen</h3>
        </div>

        <h4 className="text-lg font-semibold text-slate-800">
          {detail.document.title}
        </h4>

        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs text-slate-400">Nomor Dokumen</p>

            <p className="mt-1 text-sm font-medium text-slate-700">
              {detail.document.documentNumber}
            </p>
          </div>

          <div>
            <p className="text-xs text-slate-400">Versi Dokumen</p>

            <p className="mt-1 text-sm font-medium text-slate-700">
              v{detail.document.majorVersion}.{detail.document.minorVersion}
            </p>
          </div>

          <div>
            <p className="text-xs text-slate-400">Nomor Pengajuan</p>

            <p className="mt-1 break-all text-sm font-medium text-slate-700">
              {detail.requestNumber}
            </p>
          </div>
        </div>
      </section>

      {/* Requester and Reviewer */}
      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <UserRound size={18} className="text-edw-teal" />

            <h3 className="font-semibold text-edw-navy">Pemohon</h3>
          </div>

          <p className="font-medium text-slate-800">
            {detail.requester.fullName}
          </p>

          <p className="mt-1 text-xs text-slate-500">
            {detail.requester.employeeNo || "Nomor pegawai tidak tersedia"}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center gap-2">
            <ShieldCheck size={18} className="text-edw-teal" />

            <h3 className="font-semibold text-edw-navy">Reviewer</h3>
          </div>

          {detail.reviewer ? (
            <>
              <p className="font-medium text-slate-800">
                {detail.reviewer.fullName}
              </p>

              <p className="mt-1 text-xs text-slate-500">
                {detail.reviewer.employeeNo || "Nomor pegawai tidak tersedia"}
              </p>
            </>
          ) : (
            <p className="text-sm text-slate-400">
              Belum ada reviewer yang tercatat.
            </p>
          )}
        </div>
      </section>

      {/* Timeline */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-5 flex items-center gap-2">
          <CalendarDays size={18} className="text-edw-teal" />

          <h3 className="font-semibold text-edw-navy">Timeline Pengajuan</h3>
        </div>

        {timelineSteps.map((step, index) => (
          <TimelineItem
            key={step.title}
            {...step}
            active={
              step.active ||
              (!step.completed &&
                !isRejected &&
                !isCancelled &&
                index === timelineSteps.findIndex((item) => !item.completed))
            }
          />
        ))}

        {(isRejected || isCancelled) && (
          <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-medium text-slate-700">
              {isRejected
                ? "Pengajuan berakhir dengan status ditolak."
                : "Pengajuan berakhir dengan status dibatalkan."}
            </p>
            {isCancelled && (
              <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-slate-500">Dibatalkan oleh</dt>
                  <dd className="font-medium text-slate-700">
                    {detail.cancellation?.cancelledBy?.fullName ||
                      "Document Control"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Waktu pembatalan</dt>
                  <dd className="font-medium text-slate-700">
                    {formatDate(
                      detail.cancellation?.cancelledAt ??
                        detail.timeline.cancelledAt,
                    )}
                  </dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-slate-500">Alasan</dt>
                  <dd className="whitespace-pre-wrap font-medium text-slate-700">
                    {detail.cancellation?.reason || "Alasan tidak tersedia."}
                  </dd>
                </div>
              </dl>
            )}
          </div>
        )}
      </section>

      {/* Signers */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Users size={18} className="text-edw-teal" />

            <h3 className="font-semibold text-edw-navy">Daftar Signatory</h3>

            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
              {detail.signers.length} orang
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canAssignSigners && detail.status === "IN_SIGNATURE" && (
              <button
                type="button"
                onClick={() => void openSignerModal()}
                disabled={actionLoading}
                className="inline-flex items-center gap-2 rounded-lg border border-edw-teal px-3 py-2 text-sm font-medium text-edw-teal transition hover:bg-teal-50 disabled:opacity-50"
              >
                <Pencil size={16} />
                Edit Signer
              </button>
            )}

            {canAssignSigners &&
              (detail.status === "APPROVED_FOR_SIGNATURE" ||
                (detail.status === "IN_SIGNATURE" &&
                  detail.signers.some(
                    (signer) => signer.status === "PENDING",
                  ))) && (
                <button
                  type="button"
                  onClick={() => void openPlacementWorkspace()}
                  disabled={actionLoading}
                  className="inline-flex items-center gap-2 rounded-lg border border-edw-teal px-3 py-2 text-sm font-medium text-edw-teal hover:bg-teal-50 disabled:opacity-50"
                >
                  <Pencil size={16} /> Atur Placement
                </button>
              )}

            {canCancelApproval && detail.status === "IN_SIGNATURE" && (
              <button
                type="button"
                onClick={() => {
                  setActionError("");
                  setReason("");
                  setShowCancelModal(true);
                }}
                disabled={actionLoading}
                className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50"
              >
                <Ban size={16} />
                Batalkan Approval
              </button>
            )}

            {canCancelApproval &&
              [
                "UNDER_REVIEW",
                "APPROVED_FOR_SIGNATURE",
                "IN_SIGNATURE",
              ].includes(detail.status) && (
                <button
                  type="button"
                  onClick={() => {
                    setActionError("");
                    setReason("");
                    setShowCancelRequestModal(true);
                  }}
                  disabled={actionLoading}
                  className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm font-medium text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                >
                  <Ban size={16} />
                  Batalkan Seluruh Pengajuan
                </button>
              )}
          </div>
        </div>

        {detail.signers.length === 0 ? (
          <div className="rounded-lg bg-slate-50 p-5 text-center">
            <Users size={23} className="mx-auto text-slate-300" />

            <p className="mt-2 text-sm text-slate-500">
              Belum ada signatory yang ditetapkan.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {detail.signers.map((signer, index) => {
              const signerStatus = signerStatusConfig[signer.status];

              return (
                <div
                  key={signer.id}
                  className="rounded-lg border border-slate-200 p-4"
                >
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="flex min-w-0 gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-semibold text-edw-teal">
                        {index + 1}
                      </div>

                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800">
                          {signer.user.fullName}
                        </p>

                        <p className="mt-0.5 text-xs text-slate-500">
                          {signer.user.employeeNo ||
                            "Nomor pegawai tidak tersedia"}
                        </p>

                        {signer.user.department && (
                          <p className="mt-1 text-xs text-slate-400">
                            {signer.user.department.name}
                          </p>
                        )}
                      </div>
                    </div>

                    <span
                      className={`inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-medium ${
                        signerStatus?.className ?? "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {signerStatus?.label ?? signer.status}
                    </span>
                  </div>

                  <div className="mt-4 grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
                    <div>
                      <p className="text-xs text-slate-400">Waktu Penugasan</p>

                      <p className="mt-1 text-sm text-slate-600">
                        {formatDate(signer.assignedAt)}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-400">Waktu Keputusan</p>

                      <p className="mt-1 text-sm text-slate-600">
                        {formatDate(signer.actedAt)}
                      </p>
                    </div>
                  </div>

                  {signer.decisionNote && (
                    <div className="mt-3 rounded-lg bg-slate-50 p-3">
                      <p className="text-xs font-medium text-slate-500">
                        Catatan Keputusan
                      </p>

                      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
                        {signer.decisionNote}
                      </p>
                    </div>
                  )}

                  {signer.signature?.recorded && (
                    <div className="mt-3 flex items-center gap-2 text-xs font-medium text-emerald-700">
                      <ShieldCheck size={15} />
                      Rekaman tanda tangan tersedia
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Notes */}
      {(detail.notes.request || detail.notes.review) && (
        <section className="grid gap-4 md:grid-cols-2">
          {detail.notes.request && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="text-sm font-semibold text-edw-navy">
                Catatan Pengajuan
              </h3>

              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-600">
                {detail.notes.request}
              </p>
            </div>
          )}

          {detail.notes.review && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="text-sm font-semibold text-edw-navy">
                Catatan Review
              </h3>

              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-600">
                {detail.notes.review}
              </p>
            </div>
          )}
        </section>
      )}

      {/* Resubmit Correction */}
      {detail.status === "NEEDS_CORRECTION" &&
        detail.requester.id === userId &&
        permissions.includes("signature.submit") && (
          <section className="space-y-4 rounded-xl border border-orange-200 bg-orange-50/50 p-5">
            <div>
              <h3 className="font-semibold text-orange-800">
                Perbaikan Pengajuan
              </h3>

              <p className="mt-1 text-sm text-orange-700">
                Pengajuan ini dikembalikan untuk diperbaiki. Silakan lakukan
                perbaikan sesuai catatan review, kemudian kirim ulang pengajuan
                melalui Document Control.
              </p>
            </div>

            {detail.notes.review && (
              <div className="rounded-lg border border-orange-200 bg-white p-4">
                <p className="text-xs font-semibold text-orange-700">
                  Catatan Perbaikan
                </p>

                <p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">
                  {detail.notes.review}
                </p>
              </div>
            )}

            <div>
              <label className="mb-2 block text-sm font-medium text-edw-navy">
                Catatan Perbaikan
                <span className="ml-1 font-normal text-slate-400">
                  (Opsional)
                </span>
              </label>

              <textarea
                value={resubmitNote}
                onChange={(event) => setResubmitNote(event.target.value)}
                rows={4}
                maxLength={2000}
                disabled={actionLoading}
                placeholder="Jelaskan perbaikan yang telah dilakukan..."
                className="w-full resize-none rounded-lg border border-slate-200 bg-white p-3 text-sm outline-none focus:border-edw-teal disabled:bg-slate-100"
              />

              <p className="mt-1 text-right text-xs text-slate-400">
                {resubmitNote.length}/2000
              </p>
            </div>

            {actionError && (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                {actionError}
              </div>
            )}

            <div className="flex justify-end border-t border-orange-200 pt-4">
              <button
                type="button"
                onClick={() => void handleResubmit()}
                disabled={actionLoading}
                className="inline-flex items-center gap-2 rounded-lg bg-edw-teal px-5 py-3 text-sm font-semibold text-white transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw
                  size={16}
                  className={actionLoading ? "animate-spin" : ""}
                />

                {actionLoading ? "Mengirim ulang..." : "Perbaiki & Kirim Ulang"}
              </button>
            </div>
          </section>
        )}

      {/* Footer */}
      <div className="flex justify-between border-t border-slate-200 pt-4">
        <BackButton onClick={onBack} ariaLabel="Kembali ke Riwayat" />

        <button
          type="button"
          onClick={() => void loadDetail()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-medium text-white transition hover:bg-teal-700 disabled:opacity-50"
        >
          <RefreshCw size={15} />
          Refresh Detail
        </button>
      </div>

      {/* Modal Tetapkan / Ubah Signatory */}
      {showSignerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-semibold text-edw-navy">
                  {detail.status === "APPROVED_FOR_SIGNATURE"
                    ? "Atur Signer & QR"
                    : "Atur Placement"}
                </h3>
                <p className="mt-1 text-sm text-gray-500">
                  Pilih pengguna yang akan melakukan penandatanganan dokumen.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowSignerModal(false)}
                disabled={actionLoading}
                className="text-gray-400 hover:text-gray-700"
              >
                <X size={20} />
              </button>
            </div>

            <div className="max-h-72 space-y-2 overflow-y-auto">
              {actionLoading ? (
                <div className="py-8 text-center">
                  <RefreshCw
                    size={22}
                    className="mx-auto animate-spin text-edw-teal"
                  />
                  <p className="mt-2 text-sm text-gray-500">
                    Memuat daftar signatory...
                  </p>
                </div>
              ) : (
                <>
                  {candidates.map((candidate) => {
                    const isApproved = detail.signers.some(
                      (signer) =>
                        signer.user.id === candidate.id &&
                        signer.status === "APPROVED",
                    );

                    const isSelected = selectedSignerIds.includes(candidate.id);

                    return (
                      <label
                        key={candidate.id}
                        className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 ${
                          isSelected
                            ? "border-edw-teal bg-edw-teal/5"
                            : "border-gray-200"
                        } ${isApproved ? "cursor-not-allowed opacity-70" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          disabled={isApproved || actionLoading}
                          onChange={(event) => {
                            setSelectedSignerIds((current) =>
                              event.target.checked
                                ? [...current, candidate.id]
                                : current.filter((id) => id !== candidate.id),
                            );
                          }}
                          className="h-4 w-4 accent-teal-600"
                        />

                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-edw-navy">
                            {candidate.fullName}
                          </p>
                          <p className="text-xs text-gray-500">
                            {candidate.employeeNo || "Tanpa NIP"}
                            {candidate.department?.name
                              ? ` • ${candidate.department.name}`
                              : ""}
                          </p>
                        </div>

                        {isApproved && (
                          <span className="text-xs font-medium text-green-600">
                            Sudah menyetujui
                          </span>
                        )}
                      </label>
                    );
                  })}

                  {candidates.length === 0 && !actionError && (
                    <p className="py-6 text-center text-sm text-gray-500">
                      Tidak ada kandidat signatory yang tersedia.
                    </p>
                  )}
                </>
              )}
            </div>

            {detail.status === "IN_SIGNATURE" && (
              <div className="mt-4">
                <label className="mb-2 block text-sm font-medium text-gray-700">
                  Alasan perubahan <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  disabled={actionLoading}
                  placeholder="Jelaskan alasan perubahan signatory (minimal 10 karakter)..."
                  className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-edw-teal"
                />
              </div>
            )}

            {actionError && (
              <p className="mt-3 text-sm text-red-600">{actionError}</p>
            )}

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowSignerModal(false)}
                disabled={actionLoading}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm"
              >
                Batal
              </button>

              <button
                type="button"
                onClick={handleSaveSigners}
                disabled={actionLoading || candidates.length === 0}
                className="rounded-lg bg-edw-teal px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {actionLoading ? "Menyimpan..." : "Simpan Signatory"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showPlacementWorkspace && detail?.normalizedPdf && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3">
          <div className="flex max-h-[96vh] w-full max-w-7xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b p-4">
              <div>
                <h3 className="text-lg font-semibold text-edw-navy">
                  Signature Placement Workspace
                </h3>
                <p className="text-xs text-slate-500">
                  Normalized PDF · {detail.normalizedPdf.pageCount} halaman ·{" "}
                  {detail.normalizedPdf.checksumSha256.slice(0, 12)}…
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPlacementWorkspace(false);
                  if (normalizedPdfUrl) URL.revokeObjectURL(normalizedPdfUrl);
                  setNormalizedPdfUrl("");
                }}
                className="text-slate-500"
              >
                <X size={20} />
              </button>
            </div>
            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(360px,0.8fr)]">
              <div className="min-h-[420px] rounded-lg border bg-slate-100">
                <iframe
                  title="Normalized PDF preview"
                  src={normalizedPdfUrl}
                  className="h-full min-h-[420px] w-full rounded-lg"
                />
              </div>
              <div className="space-y-4">
                {detail.status === "APPROVED_FOR_SIGNATURE" && (
                  <div className="rounded-lg border p-3">
                    <p className="mb-2 text-sm font-semibold text-edw-navy">
                      Pilih signer
                    </p>
                    <div className="max-h-36 space-y-2 overflow-y-auto">
                      {candidates.map((candidate) => {
                        const approved = detail.signers.some(
                          (s) =>
                            s.user.id === candidate.id &&
                            s.status === "APPROVED",
                        );
                        const checked = selectedSignerIds.includes(
                          candidate.id,
                        );
                        return (
                          <label
                            key={candidate.id}
                            className="flex items-center gap-2 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={approved}
                              onChange={(event) => {
                                const checkedNow = event.target.checked;
                                setSelectedSignerIds((ids) =>
                                  checkedNow
                                    ? [...ids, candidate.id]
                                    : ids.filter((id) => id !== candidate.id),
                                );
                                setPlacementDrafts((drafts) => {
                                  if (!checkedNow)
                                    return drafts.filter(
                                      (p) => p.signerUserId !== candidate.id,
                                    );
                                  const page = detail.normalizedPdf!.pages[0];
                                  return [
                                    ...drafts,
                                    {
                                      signerUserId: candidate.id,
                                      placementMode: "OVERLAY",
                                      visualOrder: drafts.length + 1,
                                      pageIndex: 0,
                                      x: 36,
                                      y: 36,
                                      width: 180,
                                      height: 60,
                                      pageWidth: page.width,
                                      pageHeight: page.height,
                                      pageRotation: page.rotation,
                                      cropBox: page.cropBox,
                                      sourceSnapshotChecksum:
                                        detail.normalizedPdf!.checksumSha256,
                                      coordinateVersion: 1,
                                    },
                                  ];
                                });
                              }}
                            />
                            {candidate.fullName}
                            {approved ? " (approved)" : ""}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
                {placementDrafts.map((placement, index) => {
                  const signer =
                    detail.signers.find(
                      (item) => item.user.id === placement.signerUserId,
                    )?.user.fullName ??
                    candidates.find(
                      (item) => item.id === placement.signerUserId,
                    )?.fullName ??
                    placement.signerUserId;
                  return (
                    <div
                      key={placement.signerUserId}
                      className="rounded-lg border p-3"
                    >
                      <div className="mb-2 flex items-center justify-between">
                        <p className="text-sm font-semibold text-edw-navy">
                          {signer}
                        </p>
                        <span className="text-xs text-slate-500">Signer</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="text-xs text-slate-600">
                          <span className="mb-1 block">Mode</span>
                          <CustomSelect<"OVERLAY" | "APPENDIX">
                            ariaLabel="Mode penempatan tanda tangan"
                            options={PLACEMENT_MODE_OPTIONS}
                            value={placement.placementMode}
                            onChange={(nextValue) =>
                              updatePlacementDraft(index, {
                                placementMode: nextValue,
                              })
                            }
                            size="sm"
                            triggerClassName="rounded"
                          />
                        </div>
                        <label className="text-xs text-slate-600">
                          Visual order
                          <input
                            type="number"
                            min="1"
                            value={placement.visualOrder}
                            onChange={(e) =>
                              updatePlacementDraft(index, {
                                visualOrder: Number(e.target.value),
                              })
                            }
                            className="mt-1 w-full rounded border p-2 text-sm"
                          />
                        </label>
                      </div>
                      {placement.placementMode === "OVERLAY" && (
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          {(
                            ["pageIndex", "x", "y", "width", "height"] as const
                          ).map((key) => (
                            <label key={key} className="text-xs text-slate-600">
                              {key}
                              <input
                                type="number"
                                min="0"
                                step="0.1"
                                value={placement[key] ?? ""}
                                onChange={(e) =>
                                  updatePlacementDraft(index, {
                                    [key]: Number(e.target.value),
                                  } as Partial<SignatureStoredPlacement>)
                                }
                                className="mt-1 w-full rounded border p-2 text-sm"
                              />
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
                {detail.status === "APPROVED_FOR_SIGNATURE" && (
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={2}
                    placeholder="Alasan (opsional)"
                    className="w-full rounded border p-2 text-sm"
                  />
                )}
                {actionError && (
                  <p className="text-sm text-red-600">{actionError}</p>
                )}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowPlacementWorkspace(false);
                      if (normalizedPdfUrl)
                        URL.revokeObjectURL(normalizedPdfUrl);
                      setNormalizedPdfUrl("");
                    }}
                    className="rounded border px-4 py-2 text-sm"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSavePlacementWorkspace()}
                    disabled={actionLoading || !placementDrafts.length}
                    className="rounded bg-edw-teal px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {actionLoading ? "Menyimpan…" : "Simpan konfigurasi"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Batalkan Approval */}
      {showCancelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center gap-3">
              <div className="rounded-full bg-red-100 p-2 text-red-600">
                <Ban size={20} />
              </div>

              <div>
                <h3 className="text-lg font-semibold text-edw-navy">
                  Batalkan Approval
                </h3>
                <p className="text-sm text-gray-500">
                  Permintaan akan dikembalikan ke tahap Under Review.
                </p>
              </div>
            </div>

            <label className="mb-2 block text-sm font-medium text-gray-700">
              Alasan pembatalan <span className="text-red-500">*</span>
            </label>

            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={4}
              disabled={actionLoading}
              placeholder="Masukkan alasan pembatalan (minimal 10 karakter)..."
              className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-edw-teal"
            />

            {actionError && (
              <p className="mt-2 text-sm text-red-600">{actionError}</p>
            )}

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                disabled={actionLoading}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm"
              >
                Kembali
              </button>

              <button
                type="button"
                onClick={handleCancelApproval}
                disabled={actionLoading}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {actionLoading ? "Memproses..." : "Ya, Batalkan Approval"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showCancelRequestModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center gap-3">
              <div className="rounded-full bg-red-100 p-2 text-red-600">
                <Ban size={20} />
              </div>
              <div>
                <h3 className="text-lg font-semibold text-edw-navy">
                  Batalkan Seluruh Pengajuan
                </h3>
                <p className="text-sm text-gray-500">
                  Request akan berakhir dan tidak dapat diproses kembali.
                </p>
              </div>
            </div>

            <label className="mb-2 block text-sm font-medium text-gray-700">
              Alasan pembatalan <span className="text-red-500">*</span>
            </label>
            <textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={4}
              disabled={actionLoading}
              placeholder="Masukkan alasan pembatalan (minimal 10 karakter)..."
              className="w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-edw-teal"
            />

            {actionError && (
              <p className="mt-2 text-sm text-red-600">{actionError}</p>
            )}

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCancelRequestModal(false)}
                disabled={actionLoading}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm"
              >
                Kembali
              </button>
              <button
                type="button"
                onClick={handleCancelRequest}
                disabled={actionLoading}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {actionLoading ? "Memproses..." : "Ya, Batalkan Pengajuan"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
