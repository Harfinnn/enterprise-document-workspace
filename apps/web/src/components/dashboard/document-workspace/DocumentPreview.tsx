import { apiFetch } from "../../../services/api";

import { useEffect, useRef, useState } from "react";
import {
  X,
  Loader2,
  FileText,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";

import { toast } from "sonner";

import { createHostClient } from "../../../../../../opendoc/packages/opendoc-embed/src/host_client.mjs";
import { generateSignatureQrDataUrl } from "../../../services/signature/signature-qr.util";
import { SignatureRequestService } from "../../../services/signature/signature.service";
import { CustomSelect } from "../../ui/CustomSelect";
import DatePicker from "../../ui/DatePicker";
import BackButton from "../../ui/BackButton";

interface SigningWorkspaceStatus {
  workspaceId: string;
  signatureRequestId: string;
  sourceVersionId: string;
  status: string;
  currentRevision: number;
  currentChecksum: string | null;
  lockedAt: string | null;
  createdAt: string;
  updatedAt: string;

  activeSigner: {
    signerId: string;
    signerUserId: string;
    stepOrder: number | null;
    status: string;
  } | null;

  canEdit: boolean;

  signers: Array<{
    signerId: string;
    signerUserId: string;
    stepOrder: number | null;
    status: string;
  }>;

  qrPlacements: Array<{
    signerId: string;
    stepOrder: number | null;
    state: string;
    floatingObjectId: string | null;
    profileVerificationIdentifier: string | null;
    placedAtRevision: number | null;
    placedAtChecksum: string | null;
  }>;
}

interface DocumentPreviewProps {
  documentId: string;
  versionId?: string;
  previewUrl?: string;
  signatureSnapshotRequestId?: string;
  signingRequestId?: string;
  fileName: string;
  documentName?: string;
  mimeType: string;
  mode?: "preview" | "edit";
  disablePrint?: boolean;
  workingCopyId?: string;
  temporaryCopyId?: string;
  lockToken?: string;
  canSubmitRevision?: boolean;
  canEditWorkingCopy?: boolean;
  allowApprovalSubmit?: boolean;
  returnedRevision?: {
    documentDate: string | null;
    expiredAt: string | null;
    revisionType: string | null;
    changeNotes: string | null;
  };
  onResubmitted?: (approvalRequestId: string) => void;
  isDocumentControl?: boolean;
  activeApproval?: {
    id: string;
    status: "IN_PROGRESS";
    workingCopyId: string | null;
    submittedAt: string;
  } | null;
  onPublished?: () => void;
  onClose: () => void;
}

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

const OPENDOC_URL =
  import.meta.env.VITE_OPENDOC_EDITOR_URL ||
  "http://localhost:8099/editor.html";

const SIGNING_DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

async function fingerprintArrayBuffer(value: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", value);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export default function DocumentPreview({
  documentId,
  versionId,
  previewUrl,
  signatureSnapshotRequestId,
  signingRequestId,
  fileName,
  documentName = fileName,
  mimeType,
  mode = "preview",
  disablePrint = false,
  workingCopyId,
  temporaryCopyId,
  lockToken,
  canSubmitRevision = false,
  canEditWorkingCopy = false,
  allowApprovalSubmit = true,
  returnedRevision,
  onResubmitted,
  isDocumentControl = false,
  activeApproval = null,
  onPublished,
  onClose,
}: DocumentPreviewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);

  const [signingWorkspace, setSigningWorkspace] =
    useState<SigningWorkspaceStatus | null>(null);

  const [signingWorkspaceLoading, setSigningWorkspaceLoading] = useState(false);

  const [signingWorkspaceError, setSigningWorkspaceError] = useState<
    string | null
  >(null);

  const [isInsertingSigningQr, setIsInsertingSigningQr] = useState(false);

  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [isDraftSaved, setIsDraftSaved] = useState(false);

  const [savedWorkingCopyId, setSavedWorkingCopyId] = useState<string | null>(
    null,
  );
  const currentWorkingCopyId = workingCopyId ?? savedWorkingCopyId;

  const [showUnsavedChangesDialog, setShowUnsavedChangesDialog] =
    useState(false);

  const [isCheckingDirty, setIsCheckingDirty] = useState(false);

  const [showSubmitApprovalForm, setShowSubmitApprovalForm] = useState(false);

  const [documentDate, setDocumentDate] = useState("");
  const [expiredAt, setExpiredAt] = useState("");

  const [revisionType, setRevisionType] = useState<"MAJOR" | "MINOR" | "">("");

  const [changeNotes, setChangeNotes] = useState("");

  const [isSubmittingApproval, setIsSubmittingApproval] = useState(false);
  const [approvalMessage, setApprovalMessage] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<{
    id: string;
    documentName: string;
  } | null>(null);
  const [showRequestDetails, setShowRequestDetails] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hostClientRef = useRef<ReturnType<typeof createHostClient> | null>(
    null,
  );

  const setEditorFrame = (node: HTMLIFrameElement | null) => {
    if (iframeRef.current === node) return;

    hostClientRef.current?.dispose();
    hostClientRef.current = null;
    iframeRef.current = node;

    if (!node) return;

    hostClientRef.current = createHostClient({
      frame: node,
      editorOrigin,
      view: window,
    });
  };

  const requestIdRef = useRef<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const saveRequestIdRef = useRef<string | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const signingSaveAttemptRef = useRef<{
    fingerprint: string;
    idempotencyKey: string;
    expectedRevision: number;
  } | null>(null);

  const dirtyCheckRequestIdRef = useRef<string | null>(null);
  const dirtyCheckTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const dirtyCheckPurposeRef = useRef<"close" | "submit" | null>(null);
  const dirtyCheckResolveRef = useRef<((dirty: boolean) => void) | null>(null);
  const saveDraftHandlerRef = useRef<() => Promise<boolean>>(() =>
    Promise.resolve(false),
  );
  const saveOutcomeResolveRef = useRef<((saved: boolean) => void) | null>(null);

  const closeAfterSaveRef = useRef(false);
  const submittedRef = useRef(false);
  const submissionPendingRef = useRef(false);

  const isSigningMode = Boolean(signingRequestId);

  useEffect(() => {
    if (!isSigningMode || !signingRequestId) {
      return;
    }

    const controller = new AbortController();
    let active = true;

    const loadSigningWorkspace = async () => {
      try {
        setSigningWorkspaceLoading(true);
        setSigningWorkspaceError(null);

        const response = await apiFetch(
          `${API_URL}/signature-requests/${encodeURIComponent(
            signingRequestId,
          )}/working-copy`,
          {
            method: "GET",
            signal: controller.signal,
          },
        );

        const result = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(
            result?.message || "Gagal mengambil Signing Working Copy Status.",
          );
        }

        if (!result?.data) {
          throw new Error("Data Signing Working Copy tidak valid.");
        }

        if (active) {
          setSigningWorkspace(result.data);
        }
      } catch (err) {
        if (!active || (err instanceof Error && err.name === "AbortError")) {
          return;
        }

        setSigningWorkspace(null);
        setSigningWorkspaceError(
          err instanceof Error
            ? err.message
            : "Gagal mengambil Signing Working Copy Status.",
        );
      } finally {
        if (active) {
          setSigningWorkspaceLoading(false);
        }
      }
    };

    void loadSigningWorkspace();

    return () => {
      active = false;
      controller.abort();
    };
  }, [isSigningMode, signingRequestId]);

  const activeQrPlacement =
    signingWorkspace?.canEdit && signingWorkspace.activeSigner
      ? signingWorkspace.qrPlacements.find(
          (placement) =>
            placement.signerId === signingWorkspace.activeSigner?.signerId,
        )
      : undefined;

  const canInsertSigningQr = Boolean(
    signingWorkspace?.canEdit &&
    activeQrPlacement?.floatingObjectId &&
    activeQrPlacement?.profileVerificationIdentifier,
  );

  const editorUrl = new URL(OPENDOC_URL);

  editorUrl.searchParams.set(
    "mode",
    isSigningMode ? "edit" : mode === "edit" ? "edit" : "readonly",
  );

  if (isSigningMode) {
    editorUrl.searchParams.set("can", "-download,-autosave,-print");
  } else if (mode === "edit") {
    editorUrl.searchParams.set("can", "-save,-download,-autosave,-print");
  } else if (disablePrint) {
    editorUrl.searchParams.set("can", "-print");
  } else {
    editorUrl.searchParams.delete("can");
  }

  editorUrl.searchParams.set("hostOrigin", window.location.origin);
  editorUrl.searchParams.set("blank", "1");

  const editorOrigin = editorUrl.origin;

  const isSupported =
    mimeType === "application/pdf" ||
    mimeType ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    /\.(pdf|docx)$/i.test(fileName);

  const fileExtension = fileName.split(".").pop()?.toUpperCase() || "DOCUMENT";

  // Load document from EDW API
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const loadDocument = async () => {
      try {
        setLoading(true);
        setError(null);
        setFileBuffer(null);

        if (!isSupported) {
          throw new Error("Format dokumen belum didukung oleh OpenDoc Editor.");
        }

        const token = sessionStorage.getItem("edw_access_token");

        if (!token) {
          throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
        }

        const fileUrl = isSigningMode
          ? `${API_URL}/signature-requests/${encodeURIComponent(signingRequestId!)}/working-copy/docx`
          : mode === "edit"
            ? workingCopyId
              ? `${API_URL}/documents/${documentId}/working-copies/${workingCopyId}/file`
              : `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}/file`
            : signatureSnapshotRequestId
              ? `${API_URL}/signature-requests/${encodeURIComponent(signatureSnapshotRequestId)}/snapshot`
              : previewUrl
                ? previewUrl
                : versionId
                  ? `${API_URL}/documents/${documentId}/versions/${versionId}/preview`
                  : null;

        if (!fileUrl) {
          throw new Error("Versi dokumen untuk preview tidak ditemukan.");
        }

        if (
          !isSigningMode &&
          mode === "edit" &&
          !workingCopyId &&
          (!temporaryCopyId || !lockToken)
        ) {
          throw new Error(
            "Working Copy atau Temporary Working Copy ID dan Lock Token tidak ditemukan.",
          );
        }

        const response = await fetch(fileUrl, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            response.status === 401
              ? "Sesi login telah berakhir. Silakan login kembali."
              : response.status === 403
                ? "Anda tidak memiliki izin untuk melihat dokumen ini."
                : response.status === 404
                  ? "Dokumen atau revisi tidak ditemukan."
                  : "Gagal mengambil dokumen dari server.",
          );
        }

        const buffer = await response.arrayBuffer();

        if (!active) return;

        if (buffer.byteLength === 0) {
          throw new Error("File dokumen kosong.");
        }

        if (buffer.byteLength > 64 * 1024 * 1024) {
          throw new Error("Ukuran dokumen melebihi batas 64 MB.");
        }

        setFileBuffer(buffer);
      } catch (err) {
        if (!active || (err instanceof Error && err.name === "AbortError")) {
          return;
        }

        setError(
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat membuka dokumen.",
        );
      }
    };

    void loadDocument();

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    documentId,
    versionId,
    previewUrl,
    signatureSnapshotRequestId,
    signingRequestId,
    isSigningMode,
    isSupported,
    mode,
    workingCopyId,
    temporaryCopyId,
    lockToken,
  ]);

  // Extend Edit Lock every 5 minutes while editing.
  useEffect(() => {
    if (
      mode !== "edit" ||
      !!workingCopyId ||
      !temporaryCopyId ||
      !lockToken ||
      currentWorkingCopyId
    ) {
      return;
    }

    let active = true;

    const heartbeat = async () => {
      const token = sessionStorage.getItem("edw_access_token");

      if (!token) {
        if (active) {
          setLockError(
            "Sesi login berakhir. Edit Lock tidak dapat diperpanjang.",
          );
        }
        return;
      }

      try {
        const response = await fetch(
          `${API_URL}/documents/${documentId}/edit-lock/heartbeat`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ lockToken }),
          },
        );

        const result = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(result?.message || "Gagal memperpanjang Edit Lock.");
        }

        // Perpanjang masa berlaku Temporary Working Copy.
        const temporaryResponse = await fetch(
          `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}/heartbeat`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ lockToken }),
          },
        );

        const temporaryResult = await temporaryResponse
          .json()
          .catch(() => null);

        if (!temporaryResponse.ok) {
          throw new Error(
            temporaryResult?.message ||
              "Gagal memperpanjang masa berlaku Temporary Working Copy.",
          );
        }

        if (active) {
          setLockError(null);
        }
      } catch (err) {
        if (active) {
          setLockError(
            err instanceof Error
              ? err.message
              : "Edit Lock gagal diperpanjang.",
          );
        }
      }
    };

    const intervalId = window.setInterval(
      () => {
        void heartbeat();
      },
      5 * 60 * 1000,
    );

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [
    documentId,
    mode,
    workingCopyId,
    temporaryCopyId,
    lockToken,
    currentWorkingCopyId,
  ]);

  const closeAndCancelTemporaryCopy = async () => {
    // Returned Working Copies are persistent records and must not be sent to
    // the Temporary Working Copy cancellation endpoint.
    if (workingCopyId) {
      onClose();
      return;
    }

    // Temporary Working Copy sudah menjadi Working Copy permanen.
    if (currentWorkingCopyId) {
      onClose();
      return;
    }

    if (!temporaryCopyId || !lockToken) {
      setSaveMessage("Temporary Working Copy atau Lock Token tidak ditemukan.");
      return;
    }

    try {
      setIsSavingDraft(true);
      setSaveMessage(null);

      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}`,
        {
          method: "DELETE",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ lockToken }),
        },
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.message || "Gagal membersihkan Temporary Working Copy.",
        );
      }

      onClose();
    } catch (err) {
      setSaveMessage(
        err instanceof Error
          ? err.message
          : "Gagal membatalkan proses editing.",
      );
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleRequestClose = () => {
    // Preview mode tidak memerlukan pembersihan Temporary Working Copy.
    if (mode !== "edit") {
      onClose();
      return;
    }

    // Jika editor belum siap atau gagal dimuat, bersihkan sesi edit.
    if (loading || error) {
      void closeAndCancelTemporaryCopy();
      return;
    }

    if (isSavingDraft || isCheckingDirty) return;

    const iframeWindow = iframeRef.current?.contentWindow;

    if (!iframeWindow) {
      void closeAndCancelTemporaryCopy();
      return;
    }

    const requestId = crypto.randomUUID();

    dirtyCheckRequestIdRef.current = requestId;
    dirtyCheckPurposeRef.current = "close";
    setIsCheckingDirty(true);
    setSaveMessage(null);

    iframeWindow.postMessage(
      {
        type: "edw.document.check-dirty",
        requestId,
      },
      editorOrigin,
    );

    dirtyCheckTimeoutRef.current = setTimeout(() => {
      if (dirtyCheckRequestIdRef.current !== requestId) return;

      dirtyCheckRequestIdRef.current = null;
      dirtyCheckPurposeRef.current = null;
      setIsCheckingDirty(false);
      dirtyCheckResolveRef.current?.(true);
      dirtyCheckResolveRef.current = null;

      setSaveMessage(
        "OpenDoc tidak merespons pemeriksaan perubahan. Dokumen tidak ditutup.",
      );
    }, 5000);
  };

  const requestCloseRef = useRef(handleRequestClose);

  useEffect(() => {
    requestCloseRef.current = handleRequestClose;
  });

  useEffect(() => {
    if (mode !== "edit") return;
    const guardState = { edwWorkingCopyEditor: true };
    window.history.pushState(guardState, "", window.location.href);
    const handlePopState = () => {
      window.history.pushState(guardState, "", window.location.href);
      if (!submittedRef.current) requestCloseRef.current();
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [mode]);

  // Close preview using Escape key
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      event.preventDefault();

      if (showUnsavedChangesDialog) {
        setShowUnsavedChangesDialog(false);
        return;
      }

      handleRequestClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  });

  // Handle response from OpenDoc
  useEffect(() => {
    const handleEditorMessage = (event: MessageEvent) => {
      if (event.origin !== editorOrigin) return;
      if (event.source !== iframeRef.current?.contentWindow) return;

      const message = event.data;

      if (!message || typeof message !== "object") return;

      if (message.type === "edw.document.save-request") {
        if (
          (mode === "edit" || isSigningMode) &&
          !submittedRef.current &&
          !submissionPendingRef.current
        ) {
          saveDraftHandlerRef.current();
        }
        return;
      }

      // Handle pemeriksaan Unsaved Changes dari OpenDoc
      if (message.type === "edw.document.dirty-state") {
        if (message.requestId !== dirtyCheckRequestIdRef.current) return;

        if (dirtyCheckTimeoutRef.current) {
          clearTimeout(dirtyCheckTimeoutRef.current);
          dirtyCheckTimeoutRef.current = null;
        }

        dirtyCheckRequestIdRef.current = null;
        setIsCheckingDirty(false);
        const purpose = dirtyCheckPurposeRef.current;
        dirtyCheckPurposeRef.current = null;
        dirtyCheckResolveRef.current?.(message.dirty === true);
        dirtyCheckResolveRef.current = null;

        if (message.dirty === true) {
          if (purpose === "close") setShowUnsavedChangesDialog(true);
        } else if (purpose === "close") {
          void closeAndCancelTemporaryCopy();
        }

        return;
      }

      // Handle hasil Save Draft dari OpenDoc
      if (message.type === "edw.document.saved") {
        if (message.requestId !== saveRequestIdRef.current) return;

        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }

        const saveFile = async () => {
          try {
            if (!(message.buffer instanceof ArrayBuffer)) {
              throw new Error("Data hasil edit dari OpenDoc tidak valid.");
            }

            if (message.buffer.byteLength === 0) {
              throw new Error("File hasil edit kosong.");
            }

            if (message.buffer.byteLength > 64 * 1024 * 1024) {
              throw new Error("Ukuran file melebihi batas 64 MB.");
            }

            if (isSigningMode) {
              if (
                !signingRequestId ||
                !signingWorkspace?.canEdit ||
                signingWorkspace.status !== "OPEN"
              ) {
                throw new Error(
                  "Signing Working Copy tidak terbuka untuk diedit oleh signer aktif.",
                );
              }

              const exportedName =
                typeof message.name === "string" && message.name.trim()
                  ? message.name.trim()
                  : fileName;
              const docxFileName = exportedName.toLowerCase().endsWith(".docx")
                ? exportedName
                : `${exportedName.replace(/\.[^.]+$/, "")}.docx`;
              const savedFile = new File([message.buffer], docxFileName, {
                type: SIGNING_DOCX_MIME_TYPE,
              });

              const fingerprint = `${signingRequestId}:${docxFileName}:${await fingerprintArrayBuffer(message.buffer)}`;
              const isRetry =
                signingSaveAttemptRef.current?.fingerprint === fingerprint;
              const idempotencyKey = isRetry
                ? signingSaveAttemptRef.current!.idempotencyKey
                : crypto.randomUUID();
              const expectedRevision = isRetry
                ? signingSaveAttemptRef.current!.expectedRevision
                : signingWorkspace.currentRevision;
              if (!isRetry) {
                signingSaveAttemptRef.current = {
                  fingerprint,
                  idempotencyKey,
                  expectedRevision,
                };
              }

              const saved =
                await SignatureRequestService.saveWorkingCopyRevision(
                  signingRequestId,
                  savedFile,
                  expectedRevision,
                  idempotencyKey,
                );
              const savedRevision = saved?.revision;
              if (!Number.isSafeInteger(savedRevision) || savedRevision < 0) {
                throw new Error(
                  "Server menerima file tetapi nomor revision tidak valid pada respons.",
                );
              }

              setSigningWorkspace((current) =>
                current
                  ? {
                      ...current,
                      currentRevision: Math.max(
                        current.currentRevision,
                        savedRevision,
                      ),
                      currentChecksum:
                        savedRevision >= current.currentRevision &&
                        typeof saved.checksumSha256 === "string"
                          ? saved.checksumSha256
                          : current.currentChecksum,
                    }
                  : current,
              );
              saveOutcomeResolveRef.current?.(true);
              saveOutcomeResolveRef.current = null;

              iframeRef.current?.contentWindow?.postMessage(
                {
                  type: "edw.document.save.success",
                  requestId: message.requestId,
                },
                editorOrigin,
              );

              try {
                const statusResponse = await apiFetch(
                  `${API_URL}/signature-requests/${encodeURIComponent(
                    signingRequestId,
                  )}/working-copy`,
                  { method: "GET" },
                );
                const statusResult = await statusResponse
                  .json()
                  .catch(() => null);
                if (!statusResponse.ok || !statusResult?.data) {
                  throw new Error(
                    statusResult?.message ||
                      "Status Working Copy tidak dapat dimuat ulang.",
                  );
                }
                setSigningWorkspace(statusResult.data);
                toast.success(`Revision ${savedRevision} berhasil disimpan.`);
              } catch {
                toast.warning(`Revision ${savedRevision} tersimpan.`, {
                  description:
                    "Status terbaru belum dapat dimuat. Tutup lalu buka kembali dokumen untuk menyegarkannya.",
                });
              }
              return;
            }

            if (
              mode !== "edit" ||
              (!currentWorkingCopyId && (!temporaryCopyId || !lockToken))
            ) {
              throw new Error(
                "Working Copy atau Temporary Working Copy ID dan Lock Token tidak ditemukan.",
              );
            }

            const savedFile = new File(
              [message.buffer],
              typeof message.name === "string" ? message.name : fileName,
              {
                type:
                  typeof message.mimeType === "string"
                    ? message.mimeType
                    : mimeType,
              },
            );

            const targetWorkingCopyId = currentWorkingCopyId;
            const formData = new FormData();
            formData.append("file", savedFile);
            if (!targetWorkingCopyId && lockToken) {
              formData.append("lockToken", lockToken);
            }

            const response = await apiFetch(
              targetWorkingCopyId
                ? `${API_URL}/documents/${documentId}/working-copies/${targetWorkingCopyId}`
                : `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}`,
              { method: "PUT", body: formData },
            );

            const result = await response.json().catch(() => null);

            if (!response.ok) {
              throw new Error(
                result?.message || "Gagal menyimpan Temporary Working Copy.",
              );
            }

            let newWorkingCopyId = targetWorkingCopyId;
            if (!targetWorkingCopyId) {
              const finalizeResponse = await apiFetch(
                `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}/save-draft`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ lockToken }),
                },
              );
              const finalizeResult = await finalizeResponse
                .json()
                .catch(() => null);
              if (!finalizeResponse.ok) {
                throw new Error(
                  finalizeResult?.message ||
                    "Gagal mengonversi Temporary Working Copy.",
                );
              }
              newWorkingCopyId = finalizeResult?.data?.id;
            }

            if (typeof newWorkingCopyId !== "string" || !newWorkingCopyId) {
              throw new Error(
                "ID Working Copy hasil konversi tidak ditemukan.",
              );
            }

            setSavedWorkingCopyId(newWorkingCopyId);
            saveOutcomeResolveRef.current?.(true);
            saveOutcomeResolveRef.current = null;

            // Beri tahu OpenDoc bahwa Working Copy berhasil disimpan.
            iframeRef.current?.contentWindow?.postMessage(
              {
                type: "edw.document.save.success",
                requestId: message.requestId,
              },
              editorOrigin,
            );

            setSaveMessage(null);
            setIsDraftSaved(true);
            toast.success("Draft berhasil disimpan.");

            if (closeAfterSaveRef.current) {
              closeAfterSaveRef.current = false;
              onClose();
            }
          } catch (err) {
            saveOutcomeResolveRef.current?.(false);
            saveOutcomeResolveRef.current = null;
            const errorDetail =
              err instanceof Error
                ? err.message
                : "Terjadi kesalahan saat menyimpan Draft.";
            const errorMessage = isSigningMode
              ? `Gagal menyimpan Signing Working Copy: ${errorDetail}`
              : errorDetail;

            if (
              isSigningMode &&
              err instanceof Error &&
              "status" in err &&
              typeof err.status === "number" &&
              err.status >= 400 &&
              err.status < 500
            ) {
              // A definitive HTTP rejection did not commit this save. A
              // refreshed revision must be retried with a new idempotency key.
              signingSaveAttemptRef.current = null;
            }

            if (isSigningMode && signingRequestId) {
              try {
                const statusResponse = await apiFetch(
                  `${API_URL}/signature-requests/${encodeURIComponent(
                    signingRequestId,
                  )}/working-copy`,
                  { method: "GET" },
                );
                const statusResult = await statusResponse
                  .json()
                  .catch(() => null);
                if (statusResponse.ok && statusResult?.data) {
                  setSigningWorkspace(statusResult.data);
                }
              } catch {
                // Keep the exported DOCX open in OpenDoc and preserve the
                // original save error if a refresh also fails.
              }
            }

            // Beri tahu OpenDoc bahwa penyimpanan gagal.
            iframeRef.current?.contentWindow?.postMessage(
              {
                type: "edw.document.save.failed",
                requestId: message.requestId,
                detail: errorMessage,
              },
              editorOrigin,
            );

            setSaveMessage(errorMessage);

            closeAfterSaveRef.current = false;
          } finally {
            saveRequestIdRef.current = null;
            setIsSavingDraft(false);
          }
        };

        void saveFile();
        return;
      }

      if (
        message.type === "edw.document.error" &&
        message.requestId === saveRequestIdRef.current
      ) {
        saveOutcomeResolveRef.current?.(false);
        saveOutcomeResolveRef.current = null;
        if (saveTimeoutRef.current) {
          clearTimeout(saveTimeoutRef.current);
          saveTimeoutRef.current = null;
        }
        saveRequestIdRef.current = null;
        setIsSavingDraft(false);
        const detail =
          typeof message.detail === "string" && message.detail.trim()
            ? message.detail.trim()
            : "OpenDoc gagal mengekspor DOCX.";
        setSaveMessage(
          isSigningMode
            ? `Gagal mengekspor DOCX dari OpenDoc: ${detail}`
            : detail,
        );
        return;
      }

      // Handle respons pembukaan dokumen
      if (message.requestId !== requestIdRef.current) {
        return;
      }

      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }

      if (message.type === "edw.document.opened") {
        requestIdRef.current = null;
        setLoading(false);
        setError(null);
        return;
      }

      if (message.type === "edw.document.error") {
        requestIdRef.current = null;
        setLoading(false);
        setError(
          typeof message.detail === "string"
            ? message.detail
            : "OpenDoc gagal membuka dokumen.",
        );
        return;
      }

      if (message.type === "edw.document.cancelled") {
        requestIdRef.current = null;
        setLoading(false);
        setError("Pembukaan dokumen dibatalkan.");
      }
    };

    window.addEventListener("message", handleEditorMessage);

    return () => {
      window.removeEventListener("message", handleEditorMessage);

      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }

      requestIdRef.current = null;
    };
  }, [
    editorOrigin,
    currentWorkingCopyId,
    mode,
    documentId,
    fileName,
    mimeType,
    temporaryCopyId,
    lockToken,
    onClose,
    isSigningMode,
    signingRequestId,
    signingWorkspace,
  ]);

  const handleSubmitApproval = async () => {
    if (!allowApprovalSubmit) return;

    if (
      mode !== "edit" ||
      !currentWorkingCopyId ||
      !!activeApproval ||
      isSubmittingApproval ||
      submittedRef.current ||
      submissionPendingRef.current
    ) {
      return;
    }

    if (!documentDate) {
      setApprovalMessage("Tanggal dokumen wajib diisi.");
      return;
    }

    if (expiredAt && expiredAt < documentDate) {
      setApprovalMessage(
        "Expired Date tidak boleh lebih awal dari Document Date.",
      );
      return;
    }

    submissionPendingRef.current = true;
    setIsSubmittingApproval(true);
    setApprovalMessage(null);

    const iframeWindow = iframeRef.current?.contentWindow;
    if (iframeWindow && !loading && !error) {
      const hasUnsavedChanges = await new Promise<boolean>((resolve) => {
        const requestId = crypto.randomUUID();
        dirtyCheckRequestIdRef.current = requestId;
        dirtyCheckPurposeRef.current = "submit";
        dirtyCheckResolveRef.current = resolve;
        setIsCheckingDirty(true);
        iframeWindow.postMessage(
          { type: "edw.document.check-dirty", requestId },
          editorOrigin,
        );
        dirtyCheckTimeoutRef.current = setTimeout(() => {
          if (dirtyCheckRequestIdRef.current !== requestId) return;
          dirtyCheckRequestIdRef.current = null;
          dirtyCheckPurposeRef.current = null;
          dirtyCheckTimeoutRef.current = null;
          setIsCheckingDirty(false);
          dirtyCheckResolveRef.current = null;
          resolve(true);
        }, 5000);
      });
      if (hasUnsavedChanges) {
        setApprovalMessage(
          "Ada perubahan yang belum tersimpan. Klik Save Draft sebelum mengajukan.",
        );
        submissionPendingRef.current = false;
        setIsSubmittingApproval(false);
        return;
      }
    }

    try {
      const response = await apiFetch(
        `${API_URL}/approvals/documents/${documentId}/working-copies/${currentWorkingCopyId}/submit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            documentDate,
            expiredAt: expiredAt || null,
            revisionType,
            changeNotes: changeNotes.trim() || undefined,
          }),
        },
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.message || "Gagal mengajukan dokumen untuk approval.",
        );
      }

      const requestId = result?.data?.id;
      if (typeof requestId !== "string" || !requestId) {
        throw new Error(
          "Pengajuan tersimpan, tetapi ID pengajuan tidak diterima.",
        );
      }
      submittedRef.current = true;
      setSubmittedRequest({ id: requestId, documentName });
    } catch (err) {
      setApprovalMessage(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat mengajukan approval.",
      );
    } finally {
      submissionPendingRef.current = false;
      setIsSubmittingApproval(false);
    }
  };

  const handleResubmitReturnedRevision = async () => {
    if (
      mode !== "edit" ||
      !returnedRevision ||
      !currentWorkingCopyId ||
      isSubmittingApproval ||
      submittedRef.current ||
      submissionPendingRef.current
    ) {
      return;
    }

    const returnedDocumentDate = returnedRevision.documentDate?.slice(0, 10);
    const returnedExpiredAt = returnedRevision.expiredAt?.slice(0, 10) || null;
    if (
      !returnedDocumentDate ||
      (returnedRevision.revisionType !== "MAJOR" &&
        returnedRevision.revisionType !== "MINOR")
    ) {
      setApprovalMessage(
        "Metadata revisi sebelumnya tidak lengkap. Pengajuan ulang dibatalkan.",
      );
      return;
    }

    submissionPendingRef.current = true;
    setIsSubmittingApproval(true);
    setApprovalMessage(null);

    try {
      // Reuse the normal OpenDoc save callback and wait for its backend
      // persistence result before creating the next Approval Request.
      const saved = await saveDraftHandlerRef.current();
      if (!saved) {
        throw new Error(
          "Perubahan terbaru gagal disimpan. Pengajuan ulang belum dikirim.",
        );
      }

      const iframeWindow = iframeRef.current?.contentWindow;
      if (!iframeWindow || loading || error) {
        throw new Error(
          "OpenDoc belum siap untuk memeriksa hasil penyimpanan.",
        );
      }

      const hasUnsavedChanges = await new Promise<boolean>((resolve) => {
        const requestId = crypto.randomUUID();
        dirtyCheckRequestIdRef.current = requestId;
        dirtyCheckPurposeRef.current = "submit";
        dirtyCheckResolveRef.current = resolve;
        setIsCheckingDirty(true);
        iframeWindow.postMessage(
          { type: "edw.document.check-dirty", requestId },
          editorOrigin,
        );
        dirtyCheckTimeoutRef.current = setTimeout(() => {
          if (dirtyCheckRequestIdRef.current !== requestId) return;
          dirtyCheckRequestIdRef.current = null;
          dirtyCheckPurposeRef.current = null;
          dirtyCheckTimeoutRef.current = null;
          setIsCheckingDirty(false);
          dirtyCheckResolveRef.current = null;
          resolve(true);
        }, 5000);
      });

      if (hasUnsavedChanges) {
        throw new Error(
          "Dokumen berubah setelah penyimpanan. Simpan kembali sebelum mengirim ulang.",
        );
      }

      const response = await apiFetch(
        `${API_URL}/approvals/documents/${documentId}/working-copies/${currentWorkingCopyId}/submit`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            documentDate: returnedDocumentDate,
            expiredAt: returnedExpiredAt,
            revisionType: returnedRevision.revisionType,
            changeNotes: returnedRevision.changeNotes?.trim() || undefined,
          }),
        },
      );
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          result?.message || "Gagal mengirim ulang revisi untuk approval.",
        );
      }

      const newApprovalRequestId = result?.data?.id;
      if (typeof newApprovalRequestId !== "string" || !newApprovalRequestId) {
        throw new Error(
          "Pengajuan ulang tersimpan, tetapi ID request baru tidak diterima.",
        );
      }

      submittedRef.current = true;
      onResubmitted?.(newApprovalRequestId);
      onClose();
    } catch (cause) {
      setApprovalMessage(
        cause instanceof Error
          ? cause.message
          : "Terjadi kesalahan saat mengirim ulang revisi.",
      );
    } finally {
      submissionPendingRef.current = false;
      setIsSubmittingApproval(false);
    }
  };

  const handlePublishRevision = async () => {
    if (
      mode !== "edit" ||
      !isDocumentControl ||
      !currentWorkingCopyId ||
      !!activeApproval ||
      isSubmittingApproval ||
      submittedRef.current ||
      submissionPendingRef.current
    ) {
      return;
    }

    if (!documentDate) {
      setApprovalMessage("Tanggal dokumen wajib diisi.");
      return;
    }

    if (revisionType !== "MAJOR" && revisionType !== "MINOR") {
      setApprovalMessage("Silakan pilih jenis revisi.");
      return;
    }

    if (!changeNotes.trim()) {
      setApprovalMessage("Change Notes wajib diisi.");
      return;
    }

    if (expiredAt && expiredAt < documentDate) {
      setApprovalMessage(
        "Expired Date tidak boleh lebih awal dari Document Date.",
      );
      return;
    }

    submissionPendingRef.current = true;
    setIsSubmittingApproval(true);
    setApprovalMessage(null);

    try {
      const iframeWindow = iframeRef.current?.contentWindow;

      if (iframeWindow && !loading && !error) {
        const hasUnsavedChanges = await new Promise<boolean>((resolve) => {
          const requestId = crypto.randomUUID();

          dirtyCheckRequestIdRef.current = requestId;
          dirtyCheckPurposeRef.current = "submit";
          dirtyCheckResolveRef.current = resolve;

          setIsCheckingDirty(true);

          iframeWindow.postMessage(
            {
              type: "edw.document.check-dirty",
              requestId,
            },
            editorOrigin,
          );

          dirtyCheckTimeoutRef.current = setTimeout(() => {
            if (dirtyCheckRequestIdRef.current !== requestId) return;

            dirtyCheckRequestIdRef.current = null;
            dirtyCheckPurposeRef.current = null;
            dirtyCheckTimeoutRef.current = null;

            setIsCheckingDirty(false);
            dirtyCheckResolveRef.current = null;

            resolve(true);
          }, 5000);
        });

        if (hasUnsavedChanges) {
          setApprovalMessage(
            "Ada perubahan yang belum tersimpan. Klik Save Draft sebelum memublikasikan revisi.",
          );
          return;
        }
      }

      const response = await apiFetch(
        `${API_URL}/documents/${documentId}/working-copies/${currentWorkingCopyId}/publish`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            documentDate,
            expiredAt: expiredAt || null,
            revisionType,
            changeNotes: changeNotes.trim(),
          }),
        },
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.message || "Gagal memublikasikan revisi dokumen.",
        );
      }

      submittedRef.current = true;

      if (onPublished) {
        onPublished();
      } else {
        onClose();
      }
    } catch (err) {
      setApprovalMessage(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat memublikasikan revisi.",
      );
    } finally {
      submissionPendingRef.current = false;
      setIsSubmittingApproval(false);
    }
  };

  const handleSaveDraft = () => {
    if (submittedRef.current) {
      return Promise.resolve(false);
    }

    if (isSigningMode) {
      if (
        !signingRequestId ||
        !signingWorkspace?.canEdit ||
        signingWorkspace.status !== "OPEN"
      ) {
        setSaveMessage(
          "Signing Working Copy belum dapat disimpan oleh signer aktif.",
        );
        return Promise.resolve(false);
      }
    } else if (
      mode !== "edit" ||
      (!currentWorkingCopyId && (!temporaryCopyId || !lockToken))
    ) {
      return Promise.resolve(false);
    }

    const iframeWindow = iframeRef.current?.contentWindow;

    if (!iframeWindow || isSavingDraft || saveRequestIdRef.current) {
      return Promise.resolve(false);
    }

    const requestId = crypto.randomUUID();

    saveRequestIdRef.current = requestId;
    setIsSavingDraft(true);
    setSaveMessage(null);
    setIsDraftSaved(false);

    return new Promise<boolean>((resolve) => {
      saveOutcomeResolveRef.current = resolve;
      iframeWindow.postMessage(
        {
          type: "edw.document.save",
          requestId,
        },
        editorOrigin,
      );

      saveTimeoutRef.current = setTimeout(() => {
        if (saveRequestIdRef.current !== requestId) return;

        saveRequestIdRef.current = null;
        saveOutcomeResolveRef.current?.(false);
        saveOutcomeResolveRef.current = null;
        setIsSavingDraft(false);
        setSaveMessage(
          isSigningMode
            ? "OpenDoc tidak merespons permintaan simpan DOCX. Hasil edit masih terbuka; coba simpan lagi."
            : "OpenDoc tidak merespons permintaan Save Draft.",
        );
      }, 60000);
    });
  };

  useEffect(() => {
    saveDraftHandlerRef.current = handleSaveDraft;
  });

  // Save changes and leave the editor after successful persistence.
  const handleSaveAndClose = () => {
    if (isSavingDraft) return;

    closeAfterSaveRef.current = true;
    setShowUnsavedChangesDialog(false);
    handleSaveDraft();
  };

  // Discard unsaved changes, delete temporary file, and release Edit Lock.
  const handleDiscardChanges = async () => {
    if (currentWorkingCopyId) {
      setShowUnsavedChangesDialog(false);
      onClose();
      return;
    }
    if (!documentId || !temporaryCopyId || !lockToken) {
      setSaveMessage(
        "Data Temporary Working Copy atau Lock Token tidak ditemukan.",
      );
      return;
    }

    const token = sessionStorage.getItem("edw_access_token");

    if (!token) {
      setSaveMessage("Sesi login tidak ditemukan. Silakan login kembali.");
      return;
    }

    try {
      setIsSavingDraft(true);
      setSaveMessage(null);

      const response = await fetch(
        `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ lockToken }),
        },
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.message || "Gagal membatalkan Temporary Working Copy.",
        );
      }

      closeAfterSaveRef.current = false;
      setShowUnsavedChangesDialog(false);
      onClose();
    } catch (err) {
      setSaveMessage(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat membatalkan proses editing.",
      );
    } finally {
      setIsSavingDraft(false);
    }
  };

  // Continue editing.
  const handleCancelClose = () => {
    setShowUnsavedChangesDialog(false);
  };

  const handleInsertSigningQr = async () => {
    if (
      !isSigningMode ||
      !canInsertSigningQr ||
      !activeQrPlacement?.floatingObjectId ||
      !activeQrPlacement.profileVerificationIdentifier
    ) {
      setSaveMessage("QR tanda tangan belum tersedia untuk signer aktif.");
      return;
    }

    const hostClient = hostClientRef.current;

    if (!hostClient || loading || error) {
      setSaveMessage("OpenDoc belum siap menerima QR tanda tangan.");
      return;
    }

    try {
      setIsInsertingSigningQr(true);
      setSaveMessage(null);

      // Gunakan identifier resmi dari Signature Profile.
      const qrDataUrl = await generateSignatureQrDataUrl(
        activeQrPlacement.profileVerificationIdentifier,
      );

      const result = await hostClient.execute("qr.insert", [
        {
          data: qrDataUrl,
          mime: "image/png",
          width: 120,
          height: 120,
          placement: "page",
          position: {
            x: 36,
            y: 36,
          },
          persistentId: activeQrPlacement.floatingObjectId,
        },
      ]);

      if (!result.ok) {
        return;
      }

      toast.success("QR berhasil disisipkan.", {
        description: "Silakan atur posisi QR di dalam dokumen.",
      });
    } catch (err) {
      setSaveMessage(
        err instanceof Error
          ? err.message
          : "Gagal menyisipkan QR tanda tangan.",
      );
    } finally {
      setIsInsertingSigningQr(false);
    }
  };

  // Send document to OpenDoc
  const handleEditorLoad = () => {
    const iframeWindow = iframeRef.current?.contentWindow;

    if (!iframeWindow || !fileBuffer) return;

    try {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }

      const requestId = crypto.randomUUID();
      requestIdRef.current = requestId;

      const bufferCopy = fileBuffer.slice(0);

      setLoading(true);
      setError(null);

      iframeWindow.postMessage(
        {
          type: "edw.document.open",
          requestId,
          name: fileName,
          buffer: bufferCopy,
        },
        editorOrigin,
        [bufferCopy],
      );

      timeoutRef.current = setTimeout(() => {
        if (requestIdRef.current !== requestId) return;

        requestIdRef.current = null;
        setLoading(false);
        setError(
          "OpenDoc tidak merespons dalam 30 detik. Silakan tutup dan coba kembali.",
        );
      }, 30000);
    } catch {
      requestIdRef.current = null;
      setLoading(false);
      setError("Gagal mengirim dokumen ke OpenDoc Editor.");
    }
  };

  if (submittedRequest) {
    return (
      <div className="fixed inset-0 z-[100] flex min-h-screen items-center justify-center overflow-y-auto bg-[#EEEEEE] p-4 sm:p-8">
        <section className="w-full max-w-2xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
          <header className="bg-[#071B2B] px-6 py-7 text-white sm:px-9">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#167D8D] text-[#B9E4E8]">
              <CheckCircle2 size={32} />
            </div>
            <h1 className="mt-5 text-2xl font-bold">
              {showRequestDetails
                ? "Detail Pengajuan"
                : "Pengajuan Berhasil Dikirim"}
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-300">
              Working Copy berhasil dikirim ke Approval Inbox Document Control.
            </p>
          </header>
          <div className="space-y-4 px-6 py-6 sm:px-9">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#B9E4E8] bg-[#B9E4E8]/30 p-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Status Pengajuan
                </p>
                <p className="mt-1 text-base font-bold text-[#071B2B]">
                  Pending Approval
                </p>
              </div>
              <span className="rounded-full bg-[#167D8D]/10 px-3 py-1.5 text-sm font-semibold text-[#167D8D]">
                DOCUMENT_CONTROL
              </span>
            </div>
            <div className="rounded-2xl border border-slate-200 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Nama Dokumen
              </p>
              <p className="mt-1 break-words text-sm font-semibold text-[#071B2B]">
                {submittedRequest.documentName}
              </p>
              {showRequestDetails && (
                <>
                  <p className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Nomor Pengajuan
                  </p>
                  <p className="mt-1 break-all font-mono text-sm text-slate-700">
                    {submittedRequest.id}
                  </p>
                </>
              )}
            </div>
            <div className="flex flex-col-reverse gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:justify-end">
              {showRequestDetails ? (
                <button
                  type="button"
                  onClick={() => setShowRequestDetails(false)}
                  className="h-11 rounded-xl border border-slate-300 px-5 text-sm font-semibold text-[#071B2B] hover:bg-slate-50"
                >
                  Kembali
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowRequestDetails(true)}
                  className="h-11 rounded-xl border border-[#167D8D] px-5 text-sm font-semibold text-[#167D8D] hover:bg-[#B9E4E8]/30"
                >
                  Lihat Detail Pengajuan
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="h-11 rounded-xl bg-[#167D8D] px-5 text-sm font-semibold text-white hover:bg-[#116b79]"
              >
                Kembali ke Master Document
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[100] flex min-h-screen flex-col bg-[#071B2B]">
      {/* HEADER */}
      <header className="relative z-20 flex h-[72px] shrink-0 items-center justify-between border-b border-white/10 bg-[#071B2B] px-5 shadow-lg md:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#167D8D]/20 text-[#B9E4E8]">
            <FileText size={21} />
          </div>

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">
              {documentName}
            </p>
            <p className="mt-0.5 text-xs text-slate-400">
              {isSigningMode ? "Signing Working Copy" : fileExtension}
            </p>
          </div>
        </div>

        {mode === "edit" && activeApproval && (
          <div
            role="status"
            className="mx-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
          >
            Dokumen sedang dalam proses Approval. Save Draft, Submit, dan
            Publish dinonaktifkan sampai proses selesai.
          </div>
        )}

        {isSigningMode && (
          <div className="flex shrink-0 items-center gap-2">
            {signingWorkspaceLoading ? (
              <span className="text-xs text-slate-300">
                Memuat status tanda tangan...
              </span>
            ) : signingWorkspaceError ? (
              <span className="text-xs text-red-300">
                Status tanda tangan gagal dimuat
              </span>
            ) : (
              <button
                type="button"
                onClick={handleInsertSigningQr}
                disabled={
                  !canInsertSigningQr ||
                  loading ||
                  !!error ||
                  isInsertingSigningQr
                }
                className="flex h-10 items-center gap-2 rounded-xl bg-[#167D8D] px-2 text-xs font-semibold text-white transition hover:bg-[#1B91A2] disabled:cursor-not-allowed disabled:opacity-50 sm:px-4 sm:text-sm"
              >
                {isInsertingSigningQr ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Menyisipkan QR...
                  </>
                ) : (
                  <>
                    <span className="sm:hidden">Tambah QR</span>
                    <span className="hidden sm:inline">
                      Sisipkan QR Tanda Tangan
                    </span>
                  </>
                )}
              </button>
            )}
            {!signingWorkspaceLoading && signingWorkspace && (
              <>
                <span className="whitespace-nowrap text-xs text-slate-300">
                  Revision {signingWorkspace.currentRevision}
                </span>
                <button
                  type="button"
                  onClick={handleSaveDraft}
                  disabled={
                    !signingWorkspace.canEdit ||
                    signingWorkspace.status !== "OPEN" ||
                    loading ||
                    !!error ||
                    isSavingDraft ||
                    isInsertingSigningQr
                  }
                  className="flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-2 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 sm:px-4 sm:text-sm"
                >
                  {isSavingDraft ? (
                    "Menyimpan..."
                  ) : (
                    <>
                      <span className="sm:hidden">Simpan</span>
                      <span className="hidden sm:inline">Simpan DOCX</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>
        )}

        {mode === "edit" &&
          (canEditWorkingCopy || canSubmitRevision) &&
          !submittedRequest && (
            <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
              <BackButton
                onClick={handleRequestClose}
                ariaLabel="Kembali dan tutup editor"
                variant="dark"
                className={
                  isSavingDraft || isCheckingDirty || isSubmittingApproval
                    ? "pointer-events-none opacity-50"
                    : ""
                }
              />
              {saveMessage && (
                <span
                  role="status"
                  className="w-full text-right text-xs text-slate-300 sm:w-auto"
                >
                  {saveMessage}
                </span>
              )}

              <button
                type="button"
                onClick={handleSaveDraft}
                disabled={
                  isSavingDraft ||
                  loading ||
                  !!error ||
                  isSubmittingApproval ||
                  !!lockError ||
                  !!activeApproval
                }
                className="flex h-10 items-center gap-2 rounded-xl bg-[#167D8D] px-4 text-sm font-semibold text-white transition hover:bg-[#1B91A2] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSavingDraft ? "Menyimpan..." : "Save Draft"}
              </button>

              {allowApprovalSubmit && (
                <button
                  type="button"
                  onClick={() => setShowSubmitApprovalForm((prev) => !prev)}
                  disabled={
                    isSavingDraft ||
                    isSubmittingApproval ||
                    loading ||
                    !!error ||
                    !!activeApproval ||
                    !isDraftSaved
                  }
                  className="flex h-10 items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-white transition hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isDocumentControl
                    ? "Publish Revision"
                    : "Submit for Approval"}
                </button>
              )}
              {returnedRevision && (
                <button
                  type="button"
                  onClick={() => void handleResubmitReturnedRevision()}
                  disabled={
                    isSavingDraft ||
                    isSubmittingApproval ||
                    isCheckingDirty ||
                    loading ||
                    !!error ||
                    !currentWorkingCopyId
                  }
                  className="flex h-10 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isSubmittingApproval
                    ? "Menyimpan dan mengirim..."
                    : "Kirim Ulang untuk Approval"}
                </button>
              )}
            </div>
          )}

        {mode !== "edit" && (
          <div className="ml-3 flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="group flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 text-slate-300 transition-all duration-200 hover:border-red-400/30 hover:bg-red-500/10 hover:text-red-400"
              aria-label="Tutup preview"
              title="Tutup preview"
            >
              <X
                size={20}
                className="transition-transform duration-200 group-hover:rotate-90"
              />
            </button>
          </div>
        )}
      </header>

      {mode === "edit" && returnedRevision && approvalMessage && (
        <div
          role="alert"
          className="mx-4 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 sm:mx-6"
        >
          {approvalMessage}
        </div>
      )}

      {/* SUBMIT APPROVAL MODAL */}
      {mode === "edit" &&
        (canEditWorkingCopy || canSubmitRevision) &&
        allowApprovalSubmit &&
        showSubmitApprovalForm &&
        !submittedRequest && (
          <div
            className="fixed inset-0 z-[180] flex items-center justify-center overflow-y-auto bg-[#071B2B]/70 p-4 backdrop-blur-sm sm:p-6"
            onMouseDown={(event) => {
              if (
                event.target === event.currentTarget &&
                !isSubmittingApproval
              ) {
                setShowSubmitApprovalForm(false);
              }
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="submit-approval-title"
              className="my-auto w-full max-w-2xl overflow-visible rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (activeApproval) {
                    setApprovalMessage(
                      "Dokumen sedang dalam proses Approval. Silakan tunggu sampai proses selesai.",
                    );
                    return;
                  }
                  if (isDocumentControl) {
                    void handlePublishRevision();
                  } else {
                    void handleSubmitApproval();
                  }
                }}
                className="space-y-5"
              >
                <header className="flex items-start justify-between gap-4 rounded-t-2xl bg-[#071B2B] px-5 py-5 text-white sm:px-7">
                  <div>
                    <h3
                      id="submit-approval-title"
                      className="text-lg font-bold"
                    >
                      {isDocumentControl
                        ? "Publikasikan Revisi Dokumen"
                        : "Ajukan Working Copy"}
                    </h3>
                    <p className="mt-1 text-sm text-slate-300">
                      {isDocumentControl
                        ? "Lengkapi informasi revisi. Setelah dipublikasikan, revisi akan menjadi versi resmi terbaru."
                        : "Lengkapi informasi revisi sebelum mengajukan dokumen."}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSubmitApprovalForm(false)}
                    disabled={isSubmittingApproval}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 text-slate-300 hover:bg-white/10 disabled:opacity-50"
                    aria-label="Tutup form pengajuan"
                  >
                    <X size={18} />
                  </button>
                </header>

                {activeApproval && (
                  <div
                    role="alert"
                    className="mx-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 sm:mx-7"
                  >
                    Dokumen ini sudah memiliki Approval Request yang sedang
                    berjalan. Pengajuan atau publikasi revisi baru tidak dapat
                    dilakukan sampai proses Approval selesai.
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 px-5 sm:grid-cols-2 sm:px-7">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Document Date *
                    </label>
                    <DatePicker
                      value={documentDate}
                      onChange={(value: string) => setDocumentDate(value)}
                      required
                      clearable={false}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Expired Date
                    </label>
                    <DatePicker
                      value={expiredAt}
                      min={documentDate || undefined}
                      onChange={(value: string) => setExpiredAt(value)}
                      clearable
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Revision Type *
                    </label>
                    <CustomSelect
                      value={revisionType}
                      onChange={(value) =>
                        setRevisionType(value as "MAJOR" | "MINOR" | "")
                      }
                      placeholder="Pilih jenis revisi"
                      required
                      options={[
                        { value: "MAJOR", label: "Major Revision" },
                        { value: "MINOR", label: "Minor Revision" },
                      ]}
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Change Notes *
                    </label>
                    <textarea
                      value={changeNotes}
                      onChange={(event) => setChangeNotes(event.target.value)}
                      maxLength={1000}
                      rows={3}
                      required
                      placeholder="Jelaskan perubahan dokumen..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 outline-none focus:border-[#167D8D]"
                    />
                  </div>
                </div>

                {approvalMessage && (
                  <p
                    role="alert"
                    className="mx-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 sm:mx-7"
                  >
                    {approvalMessage}
                  </p>
                )}

                <div className="flex flex-col-reverse gap-3 border-t border-slate-100 px-5 py-5 sm:flex-row sm:justify-end sm:px-7">
                  <button
                    type="button"
                    onClick={() => setShowSubmitApprovalForm(false)}
                    disabled={isSubmittingApproval}
                    className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                  >
                    Batal
                  </button>

                  <button
                    type="submit"
                    disabled={
                      isSubmittingApproval ||
                      !documentDate ||
                      !revisionType ||
                      !changeNotes.trim()
                    }
                    className="flex h-10 items-center gap-2 rounded-lg bg-[#167D8D] px-5 text-sm font-semibold text-white hover:bg-[#1B91A2] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isSubmittingApproval ? (
                      <>
                        <Loader2 size={15} className="animate-spin" />
                        {isDocumentControl
                          ? "Memublikasikan..."
                          : "Mengajukan..."}
                      </>
                    ) : isDocumentControl ? (
                      "Publish Revision"
                    ) : (
                      "Kirim Pengajuan"
                    )}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}

      {/* PREVIEW AREA */}
      <main className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#E8EDF1]">
        {/* Loading */}
        {loading && !error && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-[#E8EDF1]">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-sm">
              <Loader2 size={30} className="animate-spin text-[#167D8D]" />
            </div>

            <div className="text-center">
              <p className="text-sm font-semibold text-[#071B2B]">
                Sedang memuat dokumen
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Mohon tunggu, dokumen sedang dipersiapkan...
              </p>
            </div>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#E8EDF1] p-6">
            <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-lg">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-50">
                <AlertCircle size={28} className="text-red-500" />
              </div>

              <h3 className="mt-5 text-base font-semibold text-[#071B2B]">
                Dokumen tidak dapat dibuka
              </h3>

              <p className="mt-2 text-sm leading-relaxed text-slate-500">
                {error}
              </p>

              <button
                type="button"
                onClick={handleRequestClose}
                className="mt-6 rounded-xl bg-[#071B2B] px-6 py-2.5 text-sm font-medium text-white transition hover:bg-[#167D8D]"
              >
                Tutup Preview
              </button>
            </div>
          </div>
        )}

        {lockError && (
          <div className="mb-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
            <strong>Edit Lock bermasalah:</strong> {lockError}
            <p className="mt-1">
              Sesi edit mungkin tidak lagi terkunci. Simpan pekerjaan dan
              periksa kembali status edit sebelum melanjutkan.
            </p>
          </div>
        )}

        {/* OpenDoc Editor */}
        {!error && fileBuffer && (
          <iframe
            key={workingCopyId ?? temporaryCopyId ?? versionId ?? "document"}
            ref={setEditorFrame}
            src={editorUrl.toString()}
            title={`OpenDoc - ${fileName}`}
            onLoad={handleEditorLoad}
            className="h-full w-full border-0 bg-white"
            allow="clipboard-read; clipboard-write"
          />
        )}

        {isSigningMode && saveMessage && (
          <div
            role="status"
            aria-live="polite"
            className={`absolute bottom-4 left-4 z-30 max-w-[min(42rem,calc(100%-2rem))] rounded-xl border px-4 py-3 text-sm shadow-lg sm:left-6 ${
              saveMessage.startsWith("Gagal") ||
              saveMessage.startsWith("OpenDoc tidak")
                ? "border-red-200 bg-red-50 text-red-800"
                : "border-[#B9E4E8] bg-white/95 text-[#071B2B]"
            }`}
          >
            {saveMessage}
          </div>
        )}
      </main>

      {/* UNSAVED CHANGES DIALOG */}
      {showUnsavedChangesDialog && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/60 p-4">
          <div
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-labelledby="unsaved-dialog-title"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-600">
              <AlertCircle size={25} />
            </div>

            <h3
              id="unsaved-dialog-title"
              className="mt-4 text-lg font-bold text-[#071B2B]"
            >
              Perubahan Belum Disimpan
            </h3>

            <p className="mt-2 text-sm leading-relaxed text-slate-500">
              Dokumen ini memiliki perubahan yang belum disimpan. Apakah Anda
              ingin menyimpan perubahan sebelum menutup dokumen?
            </p>

            <div className="mt-6 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleSaveAndClose}
                disabled={isSavingDraft}
                className="flex h-11 items-center justify-center gap-2 rounded-xl bg-[#167D8D] px-4 text-sm font-semibold text-white hover:bg-[#1B91A2] disabled:opacity-50"
              >
                {isSavingDraft ? "Menyimpan..." : "Save Changes"}
              </button>

              <button
                type="button"
                onClick={handleDiscardChanges}
                disabled={isSavingDraft}
                className="h-11 rounded-xl border border-red-200 px-4 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
              >
                Discard Changes
              </button>

              <button
                type="button"
                onClick={handleCancelClose}
                disabled={isSavingDraft}
                className="h-11 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FOOTER */}
    </div>
  );
}
