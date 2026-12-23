import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArchiveX,
  Download,
  Eye,
  FilePenLine,
  FileText,
  GitCompareArrows,
  Info,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { apiFetch } from "../../../services/api";
import type { DashboardUser } from "../dashboard.types";
import { normalizeRoleCode } from "../role-code";
import DocumentPreview from "../document-workspace/DocumentPreview";
import DocumentComparison from "../document-comparison/DocumentComparison";
import type { ComparisonDocument } from "../document-comparison/document-comparison.types";
import { getVersionManagementCapabilities } from "../dashboard.authorization";
import {
  downloadVersion,
  getVersionManagement,
} from "./version-management.service";
import type {
  ManagedVersion,
  VersionManagementDocument,
} from "./version-management.types";
import DocumentVersionSharingDialog from "./DocumentVersionSharingDialog";
import VersionShareButton, {
  canManageDirectShares,
  canShareUsers,
} from "./VersionShareButton";

type Props = { documentId: string; user: DashboardUser; onBack: () => void };

const formatDate = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("id-ID", {
        day: "2-digit",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(value))
    : "—";
const formatBytes = (value: string) => {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let size = bytes / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(1)} ${units[unit]}`;
};

export default function VersionManagement({ documentId, user, onBack }: Props) {
  const [documentState, setDocumentState] = useState<{
    documentId: string;
    data: VersionManagementDocument | null;
    loading: boolean;
    error: string;
  }>(() => ({
    documentId,
    data: null,
    loading: true,
    error: "",
  }));

  const [approvalStatus, setApprovalStatus] = useState<
    "LOADING" | "ACTIVE" | "CLEAR" | "ERROR"
  >("LOADING");

  const document =
    documentState.documentId === documentId ? documentState.data : null;

  const loading =
    documentState.documentId !== documentId || documentState.loading;

  const error =
    documentState.documentId === documentId ? documentState.error : "";
  const [preview, setPreview] = useState<ManagedVersion | null>(null);
  const [detailId, setDetailId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("versionId"),
  );
  const [downloadingId, setDownloadingId] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [showComparison, setShowComparison] = useState(false);
  const [creatingCopy, setCreatingCopy] = useState(false);
  const [workingCopyError, setWorkingCopyError] = useState("");
  const [obsoleteTarget, setObsoleteTarget] = useState<ManagedVersion | null>(
    null,
  );
  const [approvalStatusLoading, setApprovalStatusLoading] = useState(true);
  const [approvalStatusError, setApprovalStatusError] = useState(false);
  const [obsoleteReason, setObsoleteReason] = useState("");
  const [markingObsolete, setMarkingObsolete] = useState(false);
  const [obsoleteError, setObsoleteError] = useState("");
  const [editing, setEditing] = useState<{
    temporaryCopyId: string;
    sourceVersionId: string;
    originalFileName: string;
    mimeType: string;
    lockToken: string;
  } | null>(null);
  const [sharingVersion, setSharingVersion] = useState<ManagedVersion | null>(
    null,
  );

  const capabilities = getVersionManagementCapabilities(user);
  const roleCodes = user.roles.map(({ code }) => normalizeRoleCode(code));

  useEffect(() => {
    const sync = () =>
      setDetailId(new URLSearchParams(window.location.search).get("versionId"));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const openVersionDetail = (version: ManagedVersion) => {
    if (!capabilities.canViewDetails) return;
    const url = new URL(window.location.href);
    url.searchParams.set("versionManagement", documentId);
    url.searchParams.set("versionId", version.id);
    window.history.pushState({ versionId: version.id }, "", url);
    setDetailId(version.id);
  };

  const backFromVersionDetail = () => {
    if (window.history.state?.versionId) window.history.back();
    else {
      const url = new URL(window.location.href);
      url.searchParams.delete("versionId");
      window.history.replaceState({}, "", url);
      setDetailId(null);
    }
  };

  useEffect(() => {
    let active = true;

    void getVersionManagement(documentId)
      .then((result) => {
        if (!active) return;

        setDocumentState({
          documentId,
          data: result,
          loading: false,
          error: "",
        });
      })
      .catch((cause: unknown) => {
        if (!active) return;

        setDocumentState({
          documentId,
          data: null,
          loading: false,
          error:
            cause instanceof Error
              ? cause.message
              : "Gagal memuat Version Management.",
        });
      });

    return () => {
      active = false;
    };
  }, [documentId]);

  useEffect(() => {
    let isMounted = true;

    const fetchApprovalStatus = async () => {
      setApprovalStatusLoading(true);
      setApprovalStatusError(false);

      const api =
        import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

      try {
        const response = await apiFetch(`${api}/documents/${documentId}`);

        if (!response.ok) {
          throw new Error("Gagal memeriksa status Approval.");
        }

        const result = await response.json();

        if (!isMounted) return;

        setApprovalStatus(
          result?.activeApproval?.status === "IN_PROGRESS" ? "ACTIVE" : "CLEAR",
        );
      } catch (error) {
        console.error("Gagal memeriksa status Approval:", error);

        if (isMounted) {
          setApprovalStatus("ERROR");
          setApprovalStatusError(true);
        }
      } finally {
        if (isMounted) {
          setApprovalStatusLoading(false);
        }
      }
    };

    void fetchApprovalStatus();

    return () => {
      isMounted = false;
    };
  }, [documentId]);

  const currentLabel = document
    ? `${document.currentMajorVersion}.${document.currentMinorVersion}`
    : "—";
  const revisions = useMemo(
    () => document?.versions.filter((version) => !version.isOriginal) || [],
    [document],
  );
  const orderedVersions = useMemo(
    () =>
      [...(document?.versions || [])].sort((left, right) => {
        if (left.isOriginal !== right.isOriginal)
          return left.isOriginal ? 1 : -1;
        const leftCurrent =
          left.majorVersion === document?.currentMajorVersion &&
          left.minorVersion === document?.currentMinorVersion;
        const rightCurrent =
          right.majorVersion === document?.currentMajorVersion &&
          right.minorVersion === document?.currentMinorVersion;
        if (leftCurrent !== rightCurrent) return leftCurrent ? -1 : 1;
        return (
          right.majorVersion - left.majorVersion ||
          right.minorVersion - left.minorVersion ||
          right.createdAt.localeCompare(left.createdAt)
        );
      }),
    [document],
  );
  const comparisonDocument: ComparisonDocument | null = document
    ? {
        id: document.id,
        documentNumber: document.documentNumber,
        title: document.title,
        updatedAt: document.updatedAt,
        currentMajorVersion: document.currentMajorVersion,
        currentMinorVersion: document.currentMinorVersion,
        documentType: document.documentType,
        department: document.department,
        _count: { versions: document.versions.length },
      }
    : null;

  const handleDownload = async (version: ManagedVersion) => {
    if (!document || version.isObsolete) return;
    setDownloadingId(version.id);
    setDownloadError("");
    try {
      await downloadVersion(document.id, version.id, version.originalFileName);
    } catch (cause) {
      setDownloadError(
        cause instanceof Error
          ? cause.message
          : "Gagal mengunduh versi dokumen.",
      );
    } finally {
      setDownloadingId("");
    }
  };

  const canShareAll =
    user.permissions.includes("document.share") &&
    roleCodes.some((code) =>
      [
        "SUPERADMIN",
        "DOCUMENT_CONTROL",
        "MANAGEMENT",
        "DEPARTMENT_HEAD",
      ].includes(code),
    );

  const createWorkingCopy = async (version: ManagedVersion) => {
    if (
      !document ||
      creatingCopy ||
      version.isObsolete ||
      !user.permissions.includes("document.update")
    )
      return;
    if (approvalStatus !== "CLEAR") {
      setWorkingCopyError(
        approvalStatus === "ACTIVE"
          ? "Working Copy tidak dapat dibuat karena dokumen sedang dalam proses Approval."
          : "Status Approval belum dapat diverifikasi. Silakan muat ulang halaman.",
      );
      return;
    }
    const api =
      import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";
    setCreatingCopy(true);
    setWorkingCopyError("");
    let lockToken: string | null = null;
    try {
      const lockResponse = await apiFetch(
        `${api}/documents/${document.id}/edit-lock`,
        { method: "POST" },
      );
      const lockResult = await lockResponse.json().catch(() => null);
      if (!lockResponse.ok)
        throw new Error(lockResult?.message || "Gagal memperoleh Edit Lock.");
      lockToken = lockResult?.data?.lockToken;
      if (!lockToken)
        throw new Error("Lock Token tidak ditemukan dari server.");
      const copyResponse = await apiFetch(
        `${api}/documents/${document.id}/versions/${version.id}/temporary-working-copy`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lockToken }),
        },
      );
      const copyResult = await copyResponse.json().catch(() => null);
      if (!copyResponse.ok)
        throw new Error(
          copyResult?.message || "Gagal membuat Temporary Working Copy.",
        );
      const copy = copyResult?.data;
      if (!copy?.id) throw new Error("Temporary Working Copy tidak ditemukan.");
      setEditing({
        temporaryCopyId: copy.id,
        sourceVersionId: copy.sourceVersionId,
        originalFileName: copy.originalFileName,
        mimeType: copy.mimeType,
        lockToken,
      });
    } catch (cause) {
      if (lockToken)
        await apiFetch(`${api}/documents/${document.id}/edit-lock`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lockToken }),
        }).catch(() => undefined);
      setWorkingCopyError(
        cause instanceof Error ? cause.message : "Gagal membuat Working Copy.",
      );
    } finally {
      setCreatingCopy(false);
    }
  };

  const confirmMarkObsolete = async () => {
    if (
      !document ||
      !obsoleteTarget ||
      !obsoleteReason.trim() ||
      markingObsolete
    )
      return;
    const api =
      import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";
    setMarkingObsolete(true);
    setObsoleteError("");
    try {
      const response = await apiFetch(
        `${api}/documents/${document.id}/versions/${obsoleteTarget.id}/obsolete`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: obsoleteReason.trim() }),
        },
      );
      const body = await response.json().catch(() => null);
      if (!response.ok)
        throw new Error(
          body?.message || "Gagal menetapkan revision sebagai Obsolete.",
        );
      const refreshedDocument = await getVersionManagement(document.id);

      setDocumentState({
        documentId: document.id,
        data: refreshedDocument,
        loading: false,
        error: "",
      });
      setObsoleteTarget(null);
      setObsoleteReason("");
    } catch (cause) {
      setObsoleteError(
        cause instanceof Error
          ? cause.message
          : "Gagal menetapkan revision sebagai Obsolete.",
      );
    } finally {
      setMarkingObsolete(false);
    }
  };

  const refreshVersionManagement = async () => {
    const refreshedDocument = await getVersionManagement(documentId);

    setDocumentState({
      documentId,
      data: refreshedDocument,
      loading: false,
      error: "",
    });
  };

  if (!capabilities.canAccess) {
    return (
      <div className="rounded-2xl border border-red-200 bg-white p-8 text-center">
        <ShieldCheck className="mx-auto text-red-500" size={30} />
        <h1 className="mt-3 text-xl font-bold text-edw-navy">
          Akses tidak tersedia
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Version Management memerlukan akses dokumen dan permission versi.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-5 rounded-lg bg-edw-navy px-4 py-2 text-sm font-semibold text-white"
        >
          Kembali
        </button>
      </div>
    );
  }

  if (editing && document)
    return (
      <DocumentPreview
        documentId={document.id}
        documentName={document.title}
        versionId={editing.sourceVersionId}
        fileName={editing.originalFileName}
        mimeType={editing.mimeType}
        mode="edit"
        temporaryCopyId={editing.temporaryCopyId}
        lockToken={editing.lockToken}
        canEditWorkingCopy={user.roles.some(
          ({ code }) =>
            code === "DOCUMENT_CONTROL" || code === "DEPARTMENT_HEAD",
        )}
        canSubmitRevision={user.roles.some(
          ({ code }) => code === "DEPARTMENT_HEAD",
        )}
        isDocumentControl={user.roles.some(
          ({ code }) => code === "DOCUMENT_CONTROL",
        )}
        onPublished={async () => {
          setEditing(null);
          await refreshVersionManagement();
        }}
        onClose={() => setEditing(null)}
      />
    );

  if (showComparison && document && comparisonDocument) {
    return (
      <DocumentComparison
        user={user}
        fixedDocument={comparisonDocument}
        onBack={() => setShowComparison(false)}
      />
    );
  }

  if (loading)
    return (
      <div className="flex min-h-64 items-center justify-center gap-3 text-sm text-slate-500">
        <LoaderCircle className="animate-spin text-edw-teal" />
        Memuat versi dokumen…
      </div>
    );
  if (error || !document)
    return (
      <div className="rounded-2xl border border-red-200 bg-white p-8 text-center">
        <p className="text-sm text-red-700">
          {error || "Dokumen tidak ditemukan."}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-5 rounded-lg bg-edw-navy px-4 py-2 text-sm font-semibold text-white"
        >
          Kembali ke Document Workspace
        </button>
      </div>
    );

  const versionStatus = (version: ManagedVersion) => {
    if (version.isObsolete)
      return { text: "Obsolete", style: "bg-red-50 text-red-700" };
    if (version.isOriginal)
      return { text: "Protected", style: "bg-cyan-50 text-edw-teal" };
    if (
      version.majorVersion === document.currentMajorVersion &&
      version.minorVersion === document.currentMinorVersion
    )
      return { text: "Current", style: "bg-emerald-50 text-emerald-700" };
    return { text: "Superseded", style: "bg-slate-100 text-slate-600" };
  };

  if (detailId && capabilities.canViewDetails) {
    const version = document.versions.find((item) => item.id === detailId);
    if (!version)
      return (
        <div className="rounded-xl bg-white p-8 text-center text-sm text-slate-600">
          <p>Versi tidak ditemukan.</p>
          <button
            type="button"
            onClick={backFromVersionDetail}
            className="mt-4 rounded-lg bg-edw-navy px-4 py-2 text-white"
          >
            Kembali
          </button>
        </div>
      );
    return (
      <div className="mx-auto max-w-6xl space-y-5">
        <nav className="text-sm text-slate-500">
          <button
            type="button"
            onClick={backFromVersionDetail}
            className="font-semibold text-edw-teal"
          >
            Version History
          </button>{" "}
          / Detail Versi
        </nav>
        <header className="rounded-2xl bg-edw-navy p-6 text-white">
          <p className="text-xs font-semibold uppercase tracking-wide text-edw-cyan">
            {version.isOriginal
              ? "Protected Original File"
              : `Revision ${version.majorVersion}.${version.minorVersion}`}
          </p>
          <h1 className="mt-1 break-all text-2xl font-bold">
            {version.originalFileName}
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            {document.documentNumber} · {document.title}
          </p>
        </header>
        <dl className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Status", versionStatus(version).text],
            ["File type", version.mimeType],
            ["File size", formatBytes(version.fileSize)],
            ["Uploaded", formatDate(version.createdAt)],
            ["Uploaded by", version.uploadedBy?.fullName || "Tidak diketahui"],
            ["Document date", formatDate(version.documentDate)],
            ["Expiry date", formatDate(version.expiredAt)],
            ["Obsolete reason", version.obsoleteReason || "—"],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">{label}</dt>
              <dd className="mt-1 break-words text-sm font-semibold text-edw-navy">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <button
          type="button"
          onClick={backFromVersionDetail}
          className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold"
        >
          Kembali ke Version History
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <header className="flex flex-col gap-4 rounded-2xl bg-[#071B2B] p-5 text-white shadow-sm sm:flex-row sm:items-start sm:justify-between sm:p-7">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="mb-4 inline-flex items-center gap-2 text-sm font-semibold text-[#B9E4E8] hover:text-white"
          >
            <ArrowLeft size={16} />
            Back to Document Workspace
          </button>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#B9E4E8]">
            Version Management
          </p>
          <h1 className="mt-1 text-xl font-bold sm:text-2xl">
            {document.title}
          </h1>
          <p className="mt-2 text-sm text-slate-300">
            {document.documentNumber} · {document.documentType.name} ·{" "}
            {document.department?.name || "Tanpa departemen"}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Last updated: {formatDate(document.updatedAt)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold">
            Status: {document.status}
          </span>
          <span className="rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold">
            Current: v{currentLabel}
          </span>
        </div>
      </header>

      {!capabilities.isReadOnlyUser && (
        <section className="flex flex-col gap-3 rounded-2xl border border-edw-cyan/50 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          {approvalStatus === "ACTIVE" && (
            <div
              role="status"
              className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
            >
              <strong>Approval sedang berlangsung.</strong>
              <p className="mt-1">
                Upload Revision dan pembuatan Working Copy dinonaktifkan sampai
                proses Approval selesai.
              </p>
            </div>
          )}

          {approvalStatusLoading && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
              Memeriksa status Approval dokumen...
            </div>
          )}

          {approvalStatusError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              Status Approval tidak dapat diverifikasi. Fitur revisi sementara
              dinonaktifkan.
            </div>
          )}
          <div>
            <h2 className="font-bold text-edw-navy">Kelola Revisi Dokumen</h2>
            <p className="mt-1 text-sm text-slate-500">
              Revisi baru dimulai sebagai Working Copy. Document Control dapat
              mempublikasikan revisi secara langsung, sedangkan Department Head
              mengajukan revisi melalui Approval Workflow.
            </p>
          </div>
          {user.roles.some(
            ({ code }) =>
              code === "DOCUMENT_CONTROL" || code === "DEPARTMENT_HEAD",
          ) &&
            user.permissions.includes("document.update") && (
              <button
                type="button"
                disabled={
                  creatingCopy ||
                  approvalStatus !== "CLEAR" ||
                  !document.versions.some(
                    (version) =>
                      !version.isOriginal &&
                      !version.isObsolete &&
                      version.majorVersion === document.currentMajorVersion &&
                      version.minorVersion === document.currentMinorVersion,
                  )
                }
                onClick={() => {
                  const active = document.versions.find(
                    (version) =>
                      !version.isOriginal &&
                      !version.isObsolete &&
                      version.majorVersion === document.currentMajorVersion &&
                      version.minorVersion === document.currentMinorVersion,
                  );
                  if (active) void createWorkingCopy(active);
                }}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#116b79] disabled:opacity-50"
              >
                {creatingCopy ? (
                  <LoaderCircle size={16} className="animate-spin" />
                ) : (
                  <FileText size={16} />
                )}{" "}
                {creatingCopy ? "Menyiapkan Working Copy…" : "Upload Revision"}
              </button>
            )}
        </section>
      )}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Total Versions", value: document.versions.length },
          { label: "Total Revisions", value: revisions.length },
          { label: "Current Version", value: `v${currentLabel}` },
          {
            label: "Original File",
            value: document.versions.some((version) => version.isOriginal)
              ? "Protected"
              : "Tidak tersedia",
          },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="text-xs font-medium text-slate-500">{item.label}</p>
            <p className="mt-2 text-xl font-bold text-edw-navy">{item.value}</p>
          </div>
        ))}
      </section>

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-bold text-edw-navy">Version History</h2>
            <p className="mt-1 text-xs text-slate-500">
              Riwayat versi untuk Master Document ini saja · diperbarui{" "}
              {formatDate(document.updatedAt)}
            </p>
          </div>
          {capabilities.canCompare && (
            <button
              type="button"
              disabled={document.versions.length < 2}
              onClick={() => setShowComparison(true)}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#116b79] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <GitCompareArrows size={17} />
              Compare Versions
            </button>
          )}
        </div>
        {downloadError && (
          <p
            role="alert"
            className="mx-5 mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700"
          >
            {downloadError}
          </p>
        )}
        {workingCopyError && (
          <p
            role="alert"
            className="mx-5 mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700"
          >
            {workingCopyError}
          </p>
        )}
        <div className="divide-y divide-slate-100">
          {orderedVersions.map((version) => {
            const badge = versionStatus(version);
            const canPreview =
              version.mimeType === "application/pdf" ||
              version.mimeType ===
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
            return (
              <article
                key={version.id}
                className="grid gap-4 p-5 xl:grid-cols-[minmax(0,1fr)_auto] xl:items-center"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#B9E4E8]/30 text-edw-teal">
                    {version.isOriginal ? (
                      <ShieldCheck size={19} />
                    ) : (
                      <FileText size={19} />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-edw-navy">
                        {version.isOriginal
                          ? "Original File"
                          : `Revision ${version.majorVersion}.${version.minorVersion}`}
                      </h3>
                      {version.isOriginal && (
                        <span className="rounded-full bg-cyan-50 px-2.5 py-1 text-[10px] font-bold text-edw-teal">
                          Protected
                        </span>
                      )}
                      {(!version.isOriginal || version.isObsolete) && (
                        <span
                          className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${badge.style}`}
                        >
                          {badge.text}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 break-all text-sm text-slate-700">
                      {version.originalFileName}
                    </p>
                    {version.isOriginal && (
                      <p className="mt-1 text-xs text-slate-500">
                        Sumber resmi yang dilindungi; file preview/download
                        tetap tersedia sesuai akses.
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span>Diunggah {formatDate(version.createdAt)}</span>
                      <span>
                        Oleh {version.uploadedBy?.fullName || "Tidak diketahui"}
                      </span>
                    </div>
                    {version.changeNotes && (
                      <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">
                        {version.changeNotes}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pl-[52px] xl:pl-0">
                  {capabilities.canViewDetails && (
                    <button
                      type="button"
                      title="View Details"
                      aria-label={`View Details: ${version.originalFileName}`}
                      onClick={() => openVersionDetail(version)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                    >
                      <Info size={16} />
                    </button>
                  )}
                  {!capabilities.isReadOnlyUser &&
                    user.permissions.includes("document.update") &&
                    !version.isObsolete && (
                      <button
                        type="button"
                        disabled={creatingCopy || approvalStatus !== "CLEAR"}
                        title="Edit Working Copy"
                        aria-label={`Edit Working Copy: ${version.originalFileName}`}
                        onClick={() => void createWorkingCopy(version)}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                      >
                        {creatingCopy ? (
                          <LoaderCircle size={14} className="animate-spin" />
                        ) : (
                          <FilePenLine size={16} />
                        )}
                      </button>
                    )}
                  {canPreview &&
                    user.permissions.includes("document.read") &&
                    !version.isObsolete && (
                      <button
                        type="button"
                        title="Preview"
                        aria-label={`Preview: ${version.originalFileName}`}
                        onClick={() => setPreview(version)}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-edw-teal/20 text-edw-teal hover:bg-edw-teal hover:text-white"
                      >
                        <Eye size={16} />
                      </button>
                    )}
                  {user.permissions.includes("document.download") && (
                    <button
                      type="button"
                      title="Download"
                      aria-label={`Download: ${version.originalFileName}`}
                      disabled={
                        version.isObsolete || downloadingId === version.id
                      }
                      onClick={() => void handleDownload(version)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-edw-teal/20 text-edw-teal hover:bg-edw-teal hover:text-white disabled:opacity-40"
                    >
                      {downloadingId === version.id ? (
                        <LoaderCircle size={14} className="animate-spin" />
                      ) : (
                        <Download size={16} />
                      )}
                    </button>
                  )}
                  <VersionShareButton
                    user={user}
                    document={document}
                    version={version}
                    onOpen={setSharingVersion}
                  />
                  {!capabilities.isReadOnlyUser &&
                    user.roles.some(
                      ({ code }) => code === "DOCUMENT_CONTROL",
                    ) &&
                    !version.isOriginal &&
                    !version.isObsolete && (
                      <button
                        type="button"
                        title="Mark Obsolete"
                        aria-label={`Mark Obsolete: ${version.originalFileName}`}
                        onClick={() => {
                          setObsoleteTarget(version);
                          setObsoleteReason("");
                          setObsoleteError("");
                        }}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-amber-200 text-amber-700 hover:bg-amber-50"
                      >
                        <ArchiveX size={16} />
                      </button>
                    )}
                </div>
              </article>
            );
          })}
          {document.versions.length === 0 && (
            <p className="p-10 text-center text-sm text-slate-500">
              Belum ada file versi pada Master Document ini.
            </p>
          )}
        </div>
      </section>

      {obsoleteTarget && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-edw-navy/50 p-4">
          <section
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"
          >
            <h2 className="text-lg font-bold text-edw-navy">
              Mark Revision Obsolete
            </h2>
            <p className="mt-2 break-all text-sm text-slate-600">
              {obsoleteTarget.originalFileName}
            </p>
            <label className="mt-4 block text-sm font-semibold text-slate-700">
              Alasan Obsolete
              <textarea
                value={obsoleteReason}
                onChange={(event) => setObsoleteReason(event.target.value)}
                rows={4}
                maxLength={1000}
                className="mt-2 w-full rounded-xl border border-slate-200 p-3 text-sm font-normal outline-none focus:border-edw-teal"
              />
            </label>
            {obsoleteError && (
              <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                {obsoleteError}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={markingObsolete}
                onClick={() => setObsoleteTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={markingObsolete || !obsoleteReason.trim()}
                onClick={() => void confirmMarkObsolete()}
                className="rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {markingObsolete ? "Menyimpan…" : "Konfirmasi"}
              </button>
            </div>
          </section>
        </div>
      )}
      {preview && (
        <DocumentPreview
          documentId={document.id}
          documentName={document.title}
          versionId={preview.id}
          fileName={preview.originalFileName}
          mimeType={preview.mimeType}
          mode="preview"
          onClose={() => setPreview(null)}
        />
      )}
      {sharingVersion && (
        <DocumentVersionSharingDialog
          documentId={document.id}
          versionId={sharingVersion.id}
          versionLabel={`${sharingVersion.isOriginal ? "Original File" : `Revision ${sharingVersion.majorVersion}.${sharingVersion.minorVersion}`} · ${sharingVersion.originalFileName}`}
          sharedToAllAt={sharingVersion.sharedToAllAt ?? null}
          canShareAll={
            canShareAll &&
            !sharingVersion.isObsolete &&
            document.status !== "OBSOLETE"
          }
          canShareUsers={canShareUsers(user, document, sharingVersion)}
          canManageDirectShares={canManageDirectShares(user, document)}
          userId={user.id}
          roleCodes={roleCodes}
          onClose={() => setSharingVersion(null)}
          onChanged={refreshVersionManagement}
        />
      )}
    </div>
  );
}
