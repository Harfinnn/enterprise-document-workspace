import { apiFetch } from "../../../services/api";

import { useEffect, useRef, useState } from "react";
import {
  X,
  Loader2,
  FileText,
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
} from "lucide-react";

interface DocumentPreviewProps {
  documentId: string;
  versionId: string;
  fileName: string;
  documentName?: string;
  mimeType: string;
  mode?: "preview" | "edit";
  temporaryCopyId?: string;
  lockToken?: string;
  canSubmitRevision?: boolean;
  canEditWorkingCopy?: boolean;
  isDocumentControl?: boolean;
  onPublished?: () => void;
  onClose: () => void;
}

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

const OPENDOC_URL =
  import.meta.env.VITE_OPENDOC_EDITOR_URL ||
  "http://localhost:8099/editor.html";

export default function DocumentPreview({
  documentId,
  versionId,
  fileName,
  documentName = fileName,
  mimeType,
  mode = "preview",
  temporaryCopyId,
  lockToken,
  canSubmitRevision = false,
  canEditWorkingCopy = false,
  isDocumentControl = false,
  onPublished,
  onClose,
}: DocumentPreviewProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [lockError, setLockError] = useState<string | null>(null);

  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [savedWorkingCopyId, setSavedWorkingCopyId] = useState<string | null>(
    null,
  );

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
  const requestIdRef = useRef<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const saveRequestIdRef = useRef<string | null>(null);
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dirtyCheckRequestIdRef = useRef<string | null>(null);
  const dirtyCheckTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const dirtyCheckPurposeRef = useRef<"close" | "submit" | null>(null);
  const dirtyCheckResolveRef = useRef<((dirty: boolean) => void) | null>(null);
  const saveDraftHandlerRef = useRef<() => void>(() => {});

  const closeAfterSaveRef = useRef(false);
  const submittedRef = useRef(false);
  const submissionPendingRef = useRef(false);

  const editorUrl = new URL(OPENDOC_URL);

  editorUrl.searchParams.set("mode", mode === "edit" ? "edit" : "readonly");

  if (mode === "edit") {
    editorUrl.searchParams.set("can", "-save,-download,-autosave,-print");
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

        const fileUrl =
          mode === "edit"
            ? `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}/file`
            : `${API_URL}/documents/${documentId}/versions/${versionId}/preview`;

        if (mode === "edit" && (!temporaryCopyId || !lockToken)) {
          throw new Error(
            "Temporary Working Copy ID atau Lock Token tidak ditemukan.",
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
  }, [documentId, versionId, isSupported, mode, temporaryCopyId, lockToken]);

  // Extend Edit Lock every 5 minutes while editing.
  useEffect(() => {
    if (
      mode !== "edit" ||
      !temporaryCopyId ||
      !lockToken ||
      savedWorkingCopyId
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
  }, [documentId, mode, temporaryCopyId, lockToken, savedWorkingCopyId]);

  const closeAndCancelTemporaryCopy = async () => {
    // Temporary Working Copy sudah menjadi Working Copy permanen.
    if (savedWorkingCopyId) {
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
        if (mode === "edit" && !submittedRef.current) {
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
            if (mode !== "edit" || !temporaryCopyId || !lockToken) {
              throw new Error(
                "Temporary Working Copy atau Lock Token tidak ditemukan.",
              );
            }

            if (!(message.buffer instanceof ArrayBuffer)) {
              throw new Error("Data hasil edit dari OpenDoc tidak valid.");
            }

            if (message.buffer.byteLength === 0) {
              throw new Error("File hasil edit kosong.");
            }

            if (message.buffer.byteLength > 64 * 1024 * 1024) {
              throw new Error("Ukuran file melebihi batas 64 MB.");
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

            const formData = new FormData();
            formData.append("file", savedFile);
            formData.append("lockToken", lockToken);

            const response = await apiFetch(
              savedWorkingCopyId
                ? `${API_URL}/documents/${documentId}/working-copies/${savedWorkingCopyId}`
                : `${API_URL}/documents/${documentId}/temporary-working-copies/${temporaryCopyId}`,
              { method: "PUT", body: formData },
            );

            const result = await response.json().catch(() => null);

            if (!response.ok) {
              throw new Error(
                result?.message || "Gagal menyimpan Temporary Working Copy.",
              );
            }

            let newWorkingCopyId = savedWorkingCopyId;
            if (!savedWorkingCopyId) {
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

            // Beri tahu OpenDoc bahwa Working Copy berhasil disimpan.
            iframeRef.current?.contentWindow?.postMessage(
              {
                type: "edw.document.save.success",
                requestId: message.requestId,
              },
              editorOrigin,
            );

            setSaveMessage("Draft berhasil disimpan.");

            if (closeAfterSaveRef.current) {
              closeAfterSaveRef.current = false;
              onClose();
            }
          } catch (err) {
            const errorMessage =
              err instanceof Error
                ? err.message
                : "Terjadi kesalahan saat menyimpan Draft.";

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
  }, [editorOrigin, savedWorkingCopyId]);

  const handleSubmitApproval = async () => {
    if (
      mode !== "edit" ||
      !savedWorkingCopyId ||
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
        `${API_URL}/approvals/documents/${documentId}/working-copies/${savedWorkingCopyId}/submit`,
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

  const handlePublishRevision = async () => {
    if (
      mode !== "edit" ||
      !isDocumentControl ||
      !savedWorkingCopyId ||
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
        `${API_URL}/documents/${documentId}/working-copies/${savedWorkingCopyId}/publish`,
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
    if (
      mode !== "edit" ||
      !temporaryCopyId ||
      !lockToken ||
      submittedRef.current
    ) {
      return;
    }

    const iframeWindow = iframeRef.current?.contentWindow;

    if (!iframeWindow || isSavingDraft || saveRequestIdRef.current) return;

    const requestId = crypto.randomUUID();

    saveRequestIdRef.current = requestId;
    setIsSavingDraft(true);
    setSaveMessage(null);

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
      setIsSavingDraft(false);
      setSaveMessage("OpenDoc tidak merespons permintaan Save Draft.");
    }, 60000);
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
    if (savedWorkingCopyId) {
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
            <h2 className="truncate text-sm font-semibold tracking-wide text-white md:text-base">
              {fileName}
            </h2>

            <div className="mt-1 flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-400">
                {mode === "edit" ? "Editing Working Copy" : "Document Preview"}
              </span>

              <span className="text-slate-600">•</span>

              <span className="text-[11px] font-medium text-slate-400">
                {fileExtension}
              </span>
            </div>
          </div>
        </div>

        {mode === "edit" &&
          (canEditWorkingCopy || canSubmitRevision) &&
          !submittedRequest && (
            <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3">
              <button
                type="button"
                onClick={handleRequestClose}
                disabled={
                  isSavingDraft || isCheckingDirty || isSubmittingApproval
                }
                className="flex h-10 items-center gap-2 rounded-xl border border-white/15 px-3 text-sm font-semibold text-slate-200 transition hover:bg-white/10 disabled:opacity-50 sm:px-4"
              >
                <ArrowLeft size={16} />
                Kembali
              </button>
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
                  !!lockError
                }
                className="flex h-10 items-center gap-2 rounded-xl bg-[#167D8D] px-4 text-sm font-semibold text-white transition hover:bg-[#1B91A2] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isSavingDraft ? "Menyimpan..." : "Save Draft"}
              </button>

              <button
                type="button"
                onClick={() => setShowSubmitApprovalForm((prev) => !prev)}
                disabled={
                  isSavingDraft ||
                  isSubmittingApproval ||
                  loading ||
                  !!error ||
                  saveMessage !== "Draft berhasil disimpan."
                }
                className="flex h-10 items-center gap-2 rounded-xl bg-amber-500 px-4 text-sm font-semibold text-white transition hover:bg-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isDocumentControl ? "Publish Revision" : "Submit for Approval"}
              </button>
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

      {/* SUBMIT APPROVAL MODAL */}
      {mode === "edit" &&
        (canEditWorkingCopy || canSubmitRevision) &&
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
              className="my-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            >
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  if (isDocumentControl) {
                    void handlePublishRevision();
                  } else {
                    void handleSubmitApproval();
                  }
                }}
                className="space-y-5"
              >
                <header className="flex items-start justify-between gap-4 bg-[#071B2B] px-5 py-5 text-white sm:px-7">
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

                <div className="grid grid-cols-1 gap-4 px-5 sm:grid-cols-2 sm:px-7">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Document Date *
                    </label>
                    <input
                      type="date"
                      value={documentDate}
                      onChange={(event) => setDocumentDate(event.target.value)}
                      required
                      className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-700 outline-none focus:border-[#167D8D]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Expired Date
                    </label>
                    <input
                      type="date"
                      value={expiredAt}
                      min={documentDate || undefined}
                      onChange={(event) => setExpiredAt(event.target.value)}
                      className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-700 outline-none focus:border-[#167D8D]"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Revision Type *
                    </label>
                    <select
                      value={revisionType}
                      onChange={(event) =>
                        setRevisionType(
                          event.target.value as "MAJOR" | "MINOR" | "",
                        )
                      }
                      required
                      className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-700 outline-none focus:border-[#167D8D]"
                    >
                      <option value="" disabled>
                        Pilih jenis revisi
                      </option>
                      <option value="MAJOR">Major Revision</option>
                      <option value="MINOR">Minor Revision</option>
                    </select>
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
            ref={iframeRef}
            src={editorUrl.toString()}
            title={`OpenDoc - ${fileName}`}
            onLoad={handleEditorLoad}
            className="h-full w-full border-0 bg-white"
            allow="clipboard-read; clipboard-write"
          />
        )}

        {savedWorkingCopyId && saveMessage === "Draft berhasil disimpan." && (
          <div className="absolute bottom-4 left-4 z-30 flex items-center gap-2 rounded-xl border border-[#B9E4E8] bg-white/95 px-4 py-3 text-sm font-medium text-[#071B2B] shadow-lg sm:left-6">
            <CheckCircle2 size={18} className="shrink-0 text-[#167D8D]" />
            Draft tersimpan. Anda tetap dapat melanjutkan penyuntingan.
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
