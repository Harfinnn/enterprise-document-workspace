import { apiFetch } from "../../../services/api";
import { useMemo, useState, useEffect, useRef } from "react";
import {
  FileText,
  FolderOpen,
  Search,
  Upload,
  SlidersHorizontal,
  LayoutGrid,
  List,
  ArrowUpDown,
  X,
  ShieldCheck,
  Building2,
  Files,
  Loader2,
  Globe,
} from "lucide-react";

import DatePicker from "../../ui/DatePicker";

import DocumentPreview from "./DocumentPreview";
import OpenDocEmbedBridge, { type ExportedDocx } from "./OpenDocEmbedBridge";
import VersionManagement from "../version-management/VersionManagement";

import type { DashboardUser } from "../dashboard.types";
import { VersionManagementGate } from "../dashboard.authorization";
import { isSuperadminRoleCode } from "../role-code";
import { CustomSelect } from "../../ui/CustomSelect";
import { toast } from "sonner";

type DocumentItem = {
  id: string;
  name: string;
  type: string;
  category: string;
  departmentId: string | null;
  department: string | null;
  classification: string;
  owner: string;
  updatedAt: string;
  status: string;
  majorVersion: number;
  minorVersion: number;
  sharedToAllAt: string | null;
  workspaceType: "PERSONAL" | "DEPARTMENT";
};

type ApiDocument = {
  id: string;
  documentNumber: string;
  title: string;
  classification: string;
  status: string;
  updatedAt: string;
  sharedToAllAt: string | null;
  currentMajorVersion: number;
  currentMinorVersion: number;
  ownerId: string;
  workspaceType: "PERSONAL" | "DEPARTMENT";
  departmentId: string | null;
  activeApproval?: {
    id: string;
    status: "IN_PROGRESS";
    workingCopyId: string | null;
    submittedAt: string;
  } | null;
  owner?: {
    id?: string;
    fullName?: string;
  };
  documentType?: {
    id?: string;
    code?: string;
    name?: string;
  };
  department?: {
    id: string;
    name: string;
  } | null;
};

type DocumentVersion = {
  id: string;
  majorVersion: number;
  minorVersion: number;
  originalFileName: string;
  mimeType: string;
  fileSize: number;
  checksumSha256: string;
  changeNotes?: string | null;
  documentDate: string | null;
  expiredAt: string | null;
  storageKey: string;
  createdAt: string;

  isOriginal: boolean;
  isObsolete: boolean;
  obsoleteAt: string | null;
  obsoleteReason: string | null;

  sharedToAllAt: string | null;

  uploadedBy?: {
    id: string;
    fullName: string;
  };
};

type DocumentDetail = ApiDocument & {
  description?: string | null;
  documentType?: {
    name?: string;
  };
  versions: DocumentVersion[];
};

type DocumentStatusConfig = {
  label: string;
  className: string;
};

const DOCUMENT_STATUS_CONFIG: Record<string, DocumentStatusConfig> = {
  DRAFT: {
    label: "Draft",
    className: "bg-slate-100 text-slate-600",
  },
  IN_REVIEW: {
    label: "Dalam Review",
    className: "bg-amber-100 text-amber-700",
  },
  APPROVED: {
    label: "Disetujui",
    className: "bg-blue-100 text-blue-700",
  },
  PUBLISHED: {
    label: "Published",
    className: "bg-emerald-100 text-emerald-700",
  },
  REJECTED: {
    label: "Ditolak",
    className: "bg-red-100 text-red-700",
  },
  ARCHIVED: {
    label: "Diarsipkan",
    className: "bg-slate-200 text-slate-700",
  },
  OBSOLETE: {
    label: "Tidak Berlaku",
    className: "bg-rose-100 text-rose-700",
  },
};

function DocumentStatusBadge({ status }: { status: string }) {
  const config = DOCUMENT_STATUS_CONFIG[status] ?? {
    label: status.replaceAll("_", " "),
    className: "bg-slate-100 text-slate-600",
  };

  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${config.className}`}
    >
      {config.label}
    </span>
  );
}

type DocumentsApiResponse = {
  data: ApiDocument[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
};

type ViewMode = "list" | "grid";

type SortOption = "name" | "newest" | "oldest";

type WorkspaceTab = "my-repository" | "department-workspace" | "all-documents";

function formatDate(date: string) {
  return new Date(date).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

interface DocumentWorkspaceProps {
  user: DashboardUser;
  activeMenu: string;
}

export default function DocumentWorkspace({ user }: DocumentWorkspaceProps) {
  const isSuperAdmin = user.roles.some((role) =>
    isSuperadminRoleCode(role.code),
  );

  const isDocumentControl = user.roles.some(
    (role) => role.code === "DOCUMENT_CONTROL",
  );

  const isUserRole = user.roles.some((role) => role.code === "USER");

  const isDepartmentHead = user.roles.some(
    (role) => role.code === "DEPARTMENT_HEAD",
  );

  // Permission
  const canUploadDocument = user.permissions.includes("document.upload");

  // Role-based access
  const canUploadToAnyDepartment = isSuperAdmin || isDocumentControl;

  const canUploadToOwnDepartment = canUploadToAnyDepartment || isDepartmentHead;

  const canAccessDepartmentWorkspace =
    isSuperAdmin || isDocumentControl || isDepartmentHead || isUserRole;

  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All Categories");
  const [sortOption, setSortOption] = useState<SortOption>("newest");
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [selectedClassification, setSelectedClassification] = useState(
    "All Classifications",
  );
  const [selectedDepartmentId, setSelectedDepartmentId] = useState("");

  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [isOpenDocBridgeOpen, setIsOpenDocBridgeOpen] = useState(false);
  const [lastOpenDocExport, setLastOpenDocExport] =
    useState<ExportedDocx | null>(null);

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  const [uploadForm, setUploadForm] = useState({
    title: "",
    description: "",
    documentTypeId: "",
    classification: "INTERNAL",
    changeNotes: "",
    workspaceType: "PERSONAL",
    departmentId: "",
    documentDate: "",
    expiredAt: "",
  });

  type DepartmentOption = {
    id: string;
    code: string;
    name: string;
  };

  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [isLoadingDepartments, setIsLoadingDepartments] = useState(false);

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(10);
  const [totalDocuments, setTotalDocuments] = useState(0);
  const [totalPages, setTotalPages] = useState(0);

  const [selectedDocument, setSelectedDocument] =
    useState<DocumentDetail | null>(null);

  const canUploadSelectedRevision = Boolean(
    selectedDocument &&
    !selectedDocument.activeApproval &&
    !selectedDocument.versions?.find((version) => version.isOriginal)
      ?.isObsolete &&
    (selectedDocument.workspaceType === "PERSONAL"
      ? selectedDocument.ownerId === user.id
      : isSuperAdmin ||
        isDocumentControl ||
        (!!user.departmentId &&
          selectedDocument.departmentId === user.departmentId)),
  );

  const [previewVersion, setPreviewVersion] = useState<DocumentVersion | null>(
    null,
  );
  const [editingWorkingCopy, setEditingWorkingCopy] = useState<{
    temporaryCopyId: string;
    sourceVersionId: string;
    originalFileName: string;
    mimeType: string;
    lockToken: string;
  } | null>(null);

  const [documentEditLock, setDocumentEditLock] = useState<{
    isLocked: boolean;
    editor: {
      id: string;
      name: string;
    } | null;
    expiresAt: string | null;
  }>({
    isLocked: false,
    editor: null,
    expiresAt: null,
  });

  const [isLoadingEditLock, setIsLoadingEditLock] = useState(false);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [documentDetailId, setDocumentDetailId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("documentDetail"),
  );
  const [versionManagementDocumentId, setVersionManagementDocumentId] =
    useState<string | null>(() =>
      new URLSearchParams(window.location.search).get("versionManagement"),
    );
  const versionManagementHistoryEntry = useRef(false);
  const [isRevisionModalOpen, setIsRevisionModalOpen] = useState(false);
  const [revisionFile, setRevisionFile] = useState<File | null>(null);
  const [revisionType, setRevisionType] = useState<"MINOR" | "MAJOR">("MINOR");
  const [revisionNotes, setRevisionNotes] = useState("");
  const [revisionDocumentDate, setRevisionDocumentDate] = useState("");
  const [revisionExpiredAt, setRevisionExpiredAt] = useState("");
  const [revisionUploading, setRevisionUploading] = useState(false);
  const [revisionError, setRevisionError] = useState<string | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [activeWorkspace, setActiveWorkspace] =
    useState<WorkspaceTab>("my-repository");

  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const result = documents.filter((document) => {
      const matchesSearch =
        !query ||
        document.name.toLowerCase().includes(query) ||
        document.category.toLowerCase().includes(query) ||
        document.owner.toLowerCase().includes(query) ||
        document.type.toLowerCase().includes(query);

      const matchesCategory =
        selectedCategory === "All Categories" ||
        document.category === selectedCategory;

      const matchesClassification =
        selectedClassification === "All Classifications" ||
        document.classification === selectedClassification;

      return matchesSearch && matchesCategory && matchesClassification;
    });

    return result.sort((a, b) => {
      if (sortOption === "name") {
        return a.name.localeCompare(b.name);
      }

      if (sortOption === "oldest") {
        return (
          new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime()
        );
      }

      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [
    documents,
    searchQuery,
    selectedCategory,
    sortOption,
    selectedClassification,
  ]);

  const categories = [
    "All Categories",
    ...Array.from(
      new Set(documents.map((document) => document.category).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b)),
  ];

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    selectedCategory !== "All Categories" ||
    selectedClassification !== "All Classifications" ||
    selectedDepartmentId !== "";

  const resetFilters = () => {
    setSearchQuery("");
    setSelectedCategory("All Categories");
    setSelectedClassification("All Classifications");
    setSelectedDepartmentId("");
    setSortOption("newest");
    setCurrentPage(1);
  };

  const handleUploadDocument = async () => {
    if (!uploadFile) {
      setUploadError("Silakan pilih file terlebih dahulu.");
      return;
    }

    if (!uploadForm.title.trim()) {
      setUploadError("Judul dokumen wajib diisi.");
      return;
    }

    if (!uploadForm.documentTypeId) {
      setUploadError("Document Type wajib dipilih.");
      return;
    }

    if (uploadForm.workspaceType === "DEPARTMENT") {
      if (!canUploadToOwnDepartment) {
        setUploadError(
          "Anda tidak memiliki akses untuk mengunggah ke Departments Workspace.",
        );
        return;
      }

      if (canUploadToAnyDepartment && !uploadForm.departmentId) {
        setUploadError("Target Department wajib dipilih.");
        return;
      }

      if (isDepartmentHead && !user.departmentId) {
        setUploadError(
          "Akun Anda belum memiliki department. Hubungi administrator.",
        );
        return;
      }
    }

    try {
      setUploading(true);
      setUploadError(null);

      const API_URL =
        import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

      const formData = new FormData();

      formData.append("file", uploadFile);
      formData.append("title", uploadForm.title);
      formData.append("description", uploadForm.description);
      formData.append("documentTypeId", uploadForm.documentTypeId);
      formData.append("classification", uploadForm.classification);
      formData.append("changeNotes", uploadForm.changeNotes);
      formData.append("documentDate", uploadForm.documentDate);

      if (uploadForm.expiredAt) {
        formData.append("expiredAt", uploadForm.expiredAt);
      }

      formData.append("workspaceType", uploadForm.workspaceType);

      if (uploadForm.workspaceType === "DEPARTMENT") {
        const targetDepartmentId = canUploadToAnyDepartment
          ? uploadForm.departmentId
          : user.departmentId;

        if (targetDepartmentId) {
          formData.append("departmentId", targetDepartmentId);
        }
      }

      const response = await apiFetch(`${API_URL}/documents/upload`, {
        method: "POST",
        body: formData,
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        console.log("UPLOAD ERROR DETAIL:", JSON.stringify(result, null, 2));

        const errorMessage = Array.isArray(result?.message)
          ? result.message.join(", ")
          : result?.message || result?.error || `HTTP ${response.status}`;

        throw new Error(errorMessage);
      }

      setIsUploadModalOpen(false);
      setUploadFile(null);
      setUploadForm({
        title: "",
        description: "",
        documentTypeId: "",
        classification: "INTERNAL",
        changeNotes: "",
        workspaceType: "PERSONAL",
        departmentId: "",
        documentDate: "",
        expiredAt: "",
      });

      toast.success("Dokumen berhasil diunggah.");

      window.setTimeout(() => window.location.reload(), 2000);
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat mengunggah dokumen.",
      );
    } finally {
      setUploading(false);
    }
  };

  const [documentTypes, setDocumentTypes] = useState<
    { id: string; name: string }[]
  >([]);

  const handleOpenDetail = async (document: DocumentItem) => {
    openVersionManagement(document.id);
  };

  const backFromDocumentDetail = () => {
    if (window.history.state?.documentDetail) window.history.back();
    else {
      const url = new URL(window.location.href);
      url.searchParams.delete("documentDetail");
      window.history.replaceState({}, "", url);
      setDocumentDetailId(null);
      setSelectedDocument(null);
    }
  };

  const openVersionManagement = (documentId: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("versionManagement", documentId);
    window.history.pushState({ versionManagement: documentId }, "", url);
    versionManagementHistoryEntry.current = true;
    setVersionManagementDocumentId(documentId);
    setIsDetailModalOpen(false);
  };

  const backFromVersionManagement = () => {
    if (versionManagementHistoryEntry.current) {
      versionManagementHistoryEntry.current = false;
      window.history.back();
      return;
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("versionManagement");
    window.history.replaceState({}, "", url);
    setVersionManagementDocumentId(null);
  };

  useEffect(() => {
    const syncVersionManagementUrl = () => {
      const documentId = new URLSearchParams(window.location.search).get(
        "versionManagement",
      );
      versionManagementHistoryEntry.current = Boolean(documentId);
      setVersionManagementDocumentId(documentId);
    };
    window.addEventListener("popstate", syncVersionManagementUrl);
    return () =>
      window.removeEventListener("popstate", syncVersionManagementUrl);
  }, []);

  useEffect(() => {
    const sync = () => {
      const id = new URLSearchParams(window.location.search).get(
        "documentDetail",
      );
      setDocumentDetailId(id);
      if (!id) {
        setSelectedDocument(null);
        return;
      }
      const api =
        import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";
      void apiFetch(`${api}/documents/${id}`)
        .then(async (response) => {
          const body = await response.json().catch(() => null);
          if (response.ok) setSelectedDocument(body);
        })
        .catch(() => undefined);
    };
    window.addEventListener("popstate", sync);
    if (documentDetailId) sync();
    return () => window.removeEventListener("popstate", sync);
  }, []);

  const handleUploadRevision = async () => {
    if (!revisionDocumentDate) {
      setRevisionError("Document Date wajib diisi.");
      return;
    }

    if (revisionExpiredAt && revisionExpiredAt < revisionDocumentDate) {
      setRevisionError("Expired Date tidak boleh sebelum Document Date.");
      return;
    }

    if (!selectedDocument) return;

    if (selectedDocument.activeApproval) {
      setRevisionError(
        "Revisi tidak dapat diunggah karena dokumen sedang dalam proses Approval.",
      );
      return;
    }

    if (!revisionFile) {
      setRevisionError("Silakan pilih file dokumen terlebih dahulu.");
      return;
    }

    const token = sessionStorage.getItem("edw_access_token");

    if (!token) {
      setRevisionError("Sesi login tidak ditemukan. Silakan login kembali.");
      return;
    }

    const API_URL =
      import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

    const formData = new FormData();
    formData.append("file", revisionFile);
    formData.append("revisionType", revisionType);
    formData.append("documentDate", revisionDocumentDate);

    if (revisionExpiredAt) {
      formData.append("expiredAt", revisionExpiredAt);
    }

    if (revisionNotes.trim()) {
      formData.append("changeNotes", revisionNotes.trim());
    }

    setRevisionUploading(true);
    setRevisionError(null);
    setRevisionDocumentDate("");
    setRevisionExpiredAt("");

    try {
      const response = await fetch(
        `${API_URL}/documents/${selectedDocument.id}/revisions`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        },
      );

      if (!response.ok) {
        const errorResult = await response.json().catch(() => null);

        throw new Error(
          errorResult?.message ||
            `Gagal mengunggah revisi dokumen (${response.status}).`,
        );
      }

      // Ambil kembali detail dokumen terbaru
      const detailResponse = await fetch(
        `${API_URL}/documents/${selectedDocument.id}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      if (!detailResponse.ok) {
        throw new Error(
          "Revisi berhasil diunggah, tetapi detail dokumen gagal diperbarui.",
        );
      }

      const updatedDocument = await detailResponse.json();

      setSelectedDocument(updatedDocument);

      // Reset form revisi
      setRevisionFile(null);
      setRevisionType("MINOR");
      setRevisionNotes("");
      setRevisionError(null);
      setIsRevisionModalOpen(false);

      toast.success("Revisi dokumen berhasil diunggah.");
    } catch (error) {
      console.error("Gagal mengunggah revisi:", error);

      setRevisionError(
        error instanceof Error
          ? error.message
          : "Terjadi kesalahan saat mengunggah revisi.",
      );
    } finally {
      setRevisionUploading(false);
    }
  };

  const handleUploadFileSelect = (file: File | null) => {
    setUploadFile(file);

    if (file && !uploadForm.title) {
      setUploadForm((prev) => ({
        ...prev,
        title: file.name.replace(/\.[^/.]+$/, ""),
      }));
    }
  };

  useEffect(() => {
    const fetchDocuments = async () => {
      try {
        setIsLoading(true);
        setError(null);

        const token = sessionStorage.getItem("edw_access_token");

        if (!token) {
          throw new Error("Sesi login tidak ditemukan. Silakan login kembali.");
        }

        const API_URL =
          import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

        const workspaceType =
          activeWorkspace === "my-repository"
            ? "PERSONAL"
            : activeWorkspace === "department-workspace"
              ? "DEPARTMENT"
              : "ALL";

        const departmentQuery = selectedDepartmentId
          ? `&departmentId=${encodeURIComponent(selectedDepartmentId)}`
          : "";

        const response = await apiFetch(
          `${API_URL}/documents?page=${currentPage}&limit=${pageSize}&workspaceType=${workspaceType}${departmentQuery}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        );

        if (!response.ok) {
          throw new Error(`Gagal mengambil dokumen (${response.status})`);
        }

        const result: DocumentsApiResponse = await response.json();

        console.log("DOCUMENT API RESPONSE:", result.data);

        const mappedDocuments: DocumentItem[] = result.data.map((document) => ({
          id: document.id,
          name: document.title,
          type: document.documentType?.name || "Unknown Type",
          category: document.documentType?.name || "Other",
          departmentId: document.departmentId,
          department: document.department?.name || "-",
          classification: document.classification || "INTERNAL",
          owner: document.owner?.fullName || "Unknown Owner",
          updatedAt: document.updatedAt,
          sharedToAllAt: document.sharedToAllAt,
          workspaceType: document.workspaceType,
          status: document.status,
          majorVersion: document.currentMajorVersion,
          minorVersion: document.currentMinorVersion,
        }));

        setDocuments(mappedDocuments);
        setTotalDocuments(result.meta.total);
        setTotalPages(result.meta.totalPages);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat mengambil dokumen.",
        );
      } finally {
        setIsLoading(false);
      }
    };

    fetchDocuments();
  }, [currentPage, pageSize, activeWorkspace, selectedDepartmentId]);

  useEffect(() => {
    const fetchDocumentTypes = async () => {
      try {
        const API_URL =
          import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

        const response = await apiFetch(`${API_URL}/documents/types`);

        if (!response.ok) {
          throw new Error("Gagal mengambil Document Types.");
        }

        const result = await response.json();

        setDocumentTypes(result);
      } catch (err) {
        console.error("Failed to fetch document types:", err);
      }
    };

    fetchDocumentTypes();
  }, []);

  useEffect(() => {
    if (!canUploadToAnyDepartment || !canUploadDocument) return;

    const fetchDepartments = async () => {
      try {
        setIsLoadingDepartments(true);

        const API_URL =
          import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

        const response = await apiFetch(
          `${API_URL}/users/document-upload-departments`,
        );

        if (!response.ok) {
          throw new Error("Gagal mengambil daftar department.");
        }

        const result: { data: DepartmentOption[] } = await response.json();

        setDepartments(result.data);
      } catch (err) {
        console.error("Failed to fetch departments:", err);
      } finally {
        setIsLoadingDepartments(false);
      }
    };

    fetchDepartments();
  }, [canUploadToAnyDepartment, canUploadDocument]);

  useEffect(() => {
    if (!isDetailModalOpen || !selectedDocument?.id) {
      return;
    }

    let isMounted = true;
    let isFirstLoad = true;

    const fetchEditLockStatus = async () => {
      if (isFirstLoad) {
        setIsLoadingEditLock(true);
      }

      const API_URL =
        import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

      try {
        const response = await apiFetch(
          `${API_URL}/documents/${selectedDocument.id}/edit-lock`,
          {
            method: "GET",
          },
        );

        if (!response.ok) {
          throw new Error("Gagal mengambil status Edit Lock.");
        }

        const result = await response.json();

        if (!isMounted) return;

        setDocumentEditLock({
          isLocked: Boolean(result?.data?.isLocked),
          editor: result?.data?.editor ?? null,
          expiresAt: result?.data?.expiresAt ?? null,
        });
      } catch (error) {
        console.error("Gagal mengambil status Edit Lock:", error);
      } finally {
        if (isFirstLoad && isMounted) {
          setIsLoadingEditLock(false);
        }

        isFirstLoad = false;
      }
    };

    void fetchEditLockStatus();

    const interval = window.setInterval(() => {
      void fetchEditLockStatus();
    }, 10000);

    return () => {
      isMounted = false;
      window.clearInterval(interval);
    };
  }, [isDetailModalOpen, selectedDocument?.id]);

  const workspaceInfo = {
    "my-repository": {
      title: "My Repository",
      description: "Manage your personal documents.",
    },
    "department-workspace": {
      title: "Departments Workspace",
      description: "Access and manage documents within your department.",
    },
    "all-documents": {
      title: "All Documents",
      description:
        "Explore all documents available to you, including documents published through Share All.",
    },
  };

  const currentWorkspace = workspaceInfo[activeWorkspace];

  if (versionManagementDocumentId) {
    return (
      <VersionManagement
        documentId={versionManagementDocumentId}
        user={user}
        onBack={backFromVersionManagement}
      />
    );
  }

  if (documentDetailId && !isRevisionModalOpen)
    return (
      <div className="mx-auto max-w-5xl space-y-5">
        <nav className="text-sm text-slate-500">
          <button
            type="button"
            onClick={backFromDocumentDetail}
            className="font-semibold text-edw-teal"
          >
            Document Workspace
          </button>{" "}
          / Detail Dokumen
        </nav>
        {!selectedDocument ? (
          <div className="rounded-2xl bg-white p-10 text-center text-sm text-slate-500">
            Memuat detail dokumen…
          </div>
        ) : (
          <>
            <header className="rounded-2xl bg-edw-navy p-6 text-white">
              <p className="text-xs font-semibold text-edw-cyan">
                {selectedDocument.documentNumber ||
                  selectedDocument.documentType?.name}
              </p>
              <h1 className="mt-1 text-2xl font-bold">
                {selectedDocument.title}
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <span className="text-sm text-slate-300">
                  {selectedDocument.department?.name || "Tanpa departemen"}
                </span>

                <DocumentStatusBadge status={selectedDocument.status} />
              </div>
            </header>
            <section className="grid gap-3 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2">
              <div>
                <p className="text-xs text-slate-500">Document Type</p>
                <p className="mt-1 font-semibold">
                  {selectedDocument.documentType?.name || "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Workspace</p>
                <p className="mt-1 font-semibold">
                  {selectedDocument.workspaceType || "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Versi aktif</p>
                <p className="mt-1 font-semibold">
                  v{selectedDocument.currentMajorVersion ?? "—"}.
                  {selectedDocument.currentMinorVersion ?? "—"}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Pemilik Department</p>
                <p className="mt-1 font-semibold">
                  {selectedDocument.department?.name || "—"}
                </p>
              </div>
              {selectedDocument.description && (
                <div className="sm:col-span-2">
                  <p className="text-xs text-slate-500">Deskripsi</p>
                  <p className="mt-1 whitespace-pre-wrap">
                    {selectedDocument.description}
                  </p>
                </div>
              )}
            </section>
            <div className="flex flex-wrap gap-3">
              <VersionManagementGate user={user}>
                <button
                  type="button"
                  onClick={() => openVersionManagement(selectedDocument.id)}
                  className="rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white"
                >
                  Version Management
                </button>
              </VersionManagementGate>
              {selectedDocument.activeApproval ? (
                <div
                  role="status"
                  className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800"
                >
                  Dokumen sedang dalam proses Approval. Upload Revision
                  dinonaktifkan sampai proses selesai.
                </div>
              ) : (
                canUploadSelectedRevision && (
                  <button
                    type="button"
                    onClick={() => {
                      setRevisionFile(null);
                      setRevisionType("MINOR");
                      setRevisionNotes("");
                      setRevisionError(null);
                      setIsRevisionModalOpen(true);
                    }}
                    className="rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white"
                  >
                    Upload Revision
                  </button>
                )
              )}
              <button
                type="button"
                onClick={backFromDocumentDetail}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold"
              >
                Kembali
              </button>
            </div>
          </>
        )}
      </div>
    );

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Page Header */}
      <section className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-edw-teal">
            {currentWorkspace.title}
          </p>

          <h1 className="mt-2 text-2xl font-bold tracking-tight text-edw-navy sm:text-3xl">
            Document Management
          </h1>

          <p className="mt-2 text-sm text-slate-500">
            {currentWorkspace.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUploadDocument && (
            <button
              type="button"
              onClick={() => setIsUploadModalOpen(true)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal/90"
            >
              <Upload size={17} />
              Upload Document
            </button>
          )}
        </div>
      </section>

      {lastOpenDocExport && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800"
        >
          DOCX diterima dari OpenDoc: {lastOpenDocExport.name} (
          {Math.ceil(lastOpenDocExport.bytes.byteLength / 1024)} KB). File belum
          dikirim ke backend.
        </p>
      )}

      {/* Repository Summary */}
      {/* Workspace Navigation */}
      <section className="rounded-xl border border-slate-200 bg-white p-2">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {[
            {
              key: "my-repository",
              label: "My Repository",
              description: "Personal documents",
              icon: FolderOpen,
            },
            {
              key: "department-workspace",
              label: "Departments Workspace",
              description: "Department documents",
              icon: Building2,
            },
            {
              key: "all-documents",
              label: "All Documents",
              description: "Enterprise documents",
              icon: Files,
            },
          ]
            .filter(
              (tab) =>
                tab.key !== "department-workspace" ||
                canAccessDepartmentWorkspace,
            )
            .map((tab) => {
              const Icon = tab.icon;
              const isActive = activeWorkspace === tab.key;

              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    setActiveWorkspace(tab.key as WorkspaceTab);
                    setCurrentPage(1);
                    resetFilters();
                  }}
                  aria-pressed={isActive}
                  className={`flex items-center gap-3 rounded-lg border p-4 text-left transition ${
                    isActive
                      ? "border-edw-teal bg-edw-cyan/10 shadow-sm"
                      : "border-transparent hover:border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                      isActive
                        ? "bg-edw-teal text-white"
                        : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <Icon size={21} />
                  </div>

                  <div className="min-w-0">
                    <p
                      className={`text-sm font-semibold ${
                        isActive ? "text-edw-teal" : "text-edw-navy"
                      }`}
                    >
                      {tab.label}
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      {tab.description}
                    </p>
                  </div>
                </button>
              );
            })}
        </div>
      </section>

      {/* Search and Filters */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row">
          {/* Search */}
          <div className="relative flex-1">
            <Search
              size={18}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />

            <input
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search by document name, category, owner..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-4 text-sm text-slate-700 outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
            />
          </div>

          {/* Category Filter */}
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={16} className="text-slate-400" />

            <CustomSelect
              value={selectedCategory}
              onChange={(value) => {
                setSelectedCategory(value);
                setCurrentPage(1);
              }}
              options={categories.map((category) => ({
                value: category,
                label: category,
              }))}
              searchable
              searchPlaceholder="Cari kategori..."
              emptyText="Kategori tidak ditemukan"
              triggerClassName="min-w-40"
            />
          </div>

          {canUploadToAnyDepartment && activeWorkspace !== "my-repository" && (
            <div className="flex items-center gap-2">
              <CustomSelect
                value={selectedDepartmentId}
                onChange={(value) => {
                  setSelectedDepartmentId(value);
                  setCurrentPage(1);
                }}
                placeholder="All Departments"
                disabled={isLoadingDepartments}
                searchable
                searchPlaceholder="Cari department..."
                emptyText="Department tidak ditemukan"
                options={[
                  { value: "", label: "All Departments" },
                  ...departments.map((department) => ({
                    value: department.id,
                    label: department.name,
                  })),
                ]}
              />
            </div>
          )}

          {/* Classification Filter */}
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-slate-400" />

            <CustomSelect
              value={selectedClassification}
              onChange={(value) => {
                setSelectedClassification(value);
                setCurrentPage(1);
              }}
              options={[
                { value: "All Classifications", label: "All Classifications" },
                { value: "PUBLIC", label: "Public" },
                { value: "INTERNAL", label: "Internal" },
                { value: "CONFIDENTIAL", label: "Confidential" },
              ]}
              triggerClassName="min-w-40"
            />
          </div>

          {/* Sorting */}
          <div className="flex items-center gap-2">
            <ArrowUpDown size={16} className="text-slate-400" />

            <CustomSelect
              value={sortOption}
              onChange={(value) => setSortOption(value as SortOption)}
              options={[
                { value: "newest", label: "Newest" },
                { value: "oldest", label: "Oldest" },
                { value: "name", label: "Name A-Z" },
              ]}
              triggerClassName="min-w-36"
            />
          </div>

          {/* View Mode */}
          <div className="flex items-center rounded-lg border border-slate-200 p-1">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              title="List view"
              aria-label="List view"
              className={`rounded-md p-2 transition ${
                viewMode === "list"
                  ? "bg-edw-teal text-white"
                  : "text-slate-400 hover:bg-slate-100"
              }`}
            >
              <List size={17} />
            </button>

            <button
              type="button"
              onClick={() => setViewMode("grid")}
              title="Grid view"
              aria-label="Grid view"
              className={`rounded-md p-2 transition ${
                viewMode === "grid"
                  ? "bg-edw-teal text-white"
                  : "text-slate-400 hover:bg-slate-100"
              }`}
            >
              <LayoutGrid size={17} />
            </button>
          </div>
        </div>

        {/* Active Filters */}
        {hasActiveFilters && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500">Active filters:</span>

            {searchQuery.trim() && (
              <span className="inline-flex items-center gap-1 rounded-full bg-edw-cyan/20 px-2.5 py-1 text-xs font-medium text-edw-teal">
                Search: {searchQuery}
              </span>
            )}

            {selectedCategory !== "All Categories" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-edw-cyan/20 px-2.5 py-1 text-xs font-medium text-edw-teal">
                {selectedCategory}
              </span>
            )}

            {selectedClassification !== "All Classifications" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-edw-cyan/20 px-2.5 py-1 text-xs font-medium text-edw-teal">
                {selectedClassification.charAt(0) +
                  selectedClassification.slice(1).toLowerCase()}
              </span>
            )}

            {selectedDepartmentId && (
              <span className="inline-flex items-center gap-1 rounded-full bg-edw-cyan/20 px-2.5 py-1 text-xs font-medium text-edw-teal">
                Department:{" "}
                {departments.find(
                  (department) => department.id === selectedDepartmentId,
                )?.name || "Selected Department"}
              </span>
            )}

            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-edw-teal"
            >
              <X size={13} />
              Clear filters
            </button>
          </div>
        )}
      </section>

      {/* Document List */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-2 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-edw-navy">Documents</h2>

            <p className="mt-1 text-xs text-slate-500">
              {filteredDocuments.length} documents
            </p>
          </div>

          <div className="text-xs text-slate-400">
            {viewMode === "list" ? "List view" : "Grid view"}
          </div>
        </div>

        {/* Table Header */}
        {filteredDocuments.length > 0 && viewMode === "list" && (
          <div className="hidden lg:grid grid-cols-[minmax(0,2.2fr)_minmax(90px,0.8fr)_minmax(130px,1fr)_minmax(110px,1fr)_minmax(130px,1.1fr)_minmax(150px,1.2fr)] gap-4 border-b border-slate-100 bg-slate-50/80 px-6 py-3.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <div>Document</div>
            <div>Category</div>
            <div>Department</div>
            <div>Owner</div>
            <div>Last Updated</div>
            <div className="text-left">STATUS & Action</div>
          </div>
        )}

        {/* Document Results */}
        {isLoading ? (
          <div className="flex min-h-[320px] flex-col items-center justify-center gap-3">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-edw-cyan/30 border-t-edw-teal" />
            <p className="text-sm text-slate-500">Loading documents...</p>
          </div>
        ) : error ? (
          <div className="flex min-h-[320px] flex-col items-center justify-center px-6 text-center">
            <div className="rounded-xl bg-red-50 px-4 py-3">
              <p className="text-sm font-medium text-red-600">
                Failed to load documents
              </p>
              <p className="mt-1 text-xs text-red-500">{error}</p>
            </div>
          </div>
        ) : filteredDocuments.length > 0 ? (
          viewMode === "list" ? (
            <div className="divide-y divide-slate-100">
              {filteredDocuments.map((document) => (
                <div
                  key={document.id}
                  className="grid grid-cols-1 gap-4 px-5 py-5 transition-colors hover:bg-slate-50/70 lg:grid-cols-[minmax(0,2.2fr)_minmax(90px,0.8fr)_minmax(130px,1fr)_minmax(110px,1fr)_minmax(130px,1.1fr)_minmax(150px,1.2fr)] lg:items-center lg:gap-4 lg:px-6"
                >
                  {/* Document */}
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-edw-cyan/20 text-edw-teal">
                      <FileText size={20} />
                    </div>

                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-edw-navy">
                        {document.name}
                      </p>

                      <p className="mt-1 text-xs text-slate-400">
                        {document.type}
                      </p>

                      {activeWorkspace === "all-documents" ? (
                        <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-700">
                          {document.sharedToAllAt
                            ? "Share Document"
                            : document.workspaceType === "PERSONAL"
                              ? "My Repository"
                              : "Document Department"}
                        </span>
                      ) : (
                        document.sharedToAllAt && (
                          <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-edw-cyan/20 px-2.5 py-1 text-[10px] font-semibold text-edw-teal">
                            <Globe size={12} />
                            Shared Globally
                          </span>
                        )
                      )}

                      <span className="mt-2 inline-flex rounded-md bg-edw-cyan/20 px-2 py-1 text-[11px] font-semibold text-edw-teal">
                        v{document.majorVersion}.{document.minorVersion}
                      </span>
                    </div>
                  </div>

                  {/* Category */}
                  <div className="flex items-center gap-2 text-sm text-slate-600 lg:block">
                    <span className="text-xs text-slate-400 lg:hidden">
                      Category:
                    </span>
                    {document.category}
                  </div>

                  {/* Department */}
                  <div className="flex items-center gap-2 text-sm text-slate-600 lg:block">
                    <span className="text-xs text-slate-400 lg:hidden">
                      Department:
                    </span>
                    <span className="truncate">
                      {document.department || "-"}
                    </span>
                  </div>

                  {/* Owner */}
                  <div className="flex items-center gap-2 text-sm text-slate-600 lg:block">
                    <span className="text-xs text-slate-400 lg:hidden">
                      Owner:
                    </span>
                    <span className="truncate">{document.owner}</span>
                  </div>

                  {/* Last Updated */}
                  <div className="flex items-center gap-2 text-sm text-slate-600 lg:block">
                    <span className="text-xs text-slate-400 lg:hidden">
                      Updated:
                    </span>
                    {formatDate(document.updatedAt)}
                  </div>

                  {/* Status & Action */}
                  <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3 lg:justify-start lg:border-0 lg:pt-0">
                    <DocumentStatusBadge status={document.status} />

                    <button
                      type="button"
                      onClick={() => handleOpenDetail(document)}
                      className="inline-flex shrink-0 items-center justify-center rounded-lg border border-edw-teal/30 px-3.5 py-2 text-xs font-semibold text-edw-teal transition hover:border-edw-teal hover:bg-edw-teal hover:text-white"
                    >
                      Detail
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
              {filteredDocuments.map((document) => (
                <div
                  key={document.id}
                  className="rounded-xl border border-slate-200 p-4 transition hover:border-edw-teal/50 hover:shadow-sm"
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-edw-cyan/20 text-edw-teal">
                    <FileText size={21} />
                  </div>

                  <h3 className="mt-4 line-clamp-2 text-sm font-semibold text-edw-navy">
                    {document.name}
                  </h3>

                  {activeWorkspace === "all-documents" ? (
                    <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-700">
                      {document.sharedToAllAt
                        ? "Share Document"
                        : document.workspaceType === "PERSONAL"
                          ? "My Repository"
                          : "Document Department"}
                    </span>
                  ) : (
                    document.sharedToAllAt && (
                      <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-edw-cyan/20 px-2.5 py-1 text-[10px] font-semibold text-edw-teal">
                        <Globe size={12} />
                        Shared Globally
                      </span>
                    )
                  )}

                  <p className="mt-2 text-xs text-slate-500">
                    {document.category}
                  </p>

                  <div className="mt-4 border-t border-slate-100 pt-3">
                    <p className="text-xs text-slate-400">{document.owner}</p>

                    <p className="mt-1 text-xs text-slate-400">
                      Updated {formatDate(document.updatedAt)}
                    </p>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-edw-cyan/20 px-2 py-1 text-[11px] font-semibold text-edw-teal">
                          v{document.majorVersion}.{document.minorVersion}
                        </span>

                        <DocumentStatusBadge status={document.status} />
                      </div>

                      <button
                        type="button"
                        onClick={() => handleOpenDetail(document)}
                        className="shrink-0 rounded-lg border border-edw-teal/20 px-3 py-1.5 text-xs font-semibold text-edw-teal transition hover:bg-edw-teal hover:text-white"
                      >
                        Detail
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
          /* Empty State */
          <div className="flex min-h-[320px] flex-col items-center justify-center px-6 py-12 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-edw-cyan/20 text-edw-teal">
              {hasActiveFilters ? (
                <Search size={28} strokeWidth={1.5} />
              ) : (
                <FolderOpen size={30} strokeWidth={1.5} />
              )}
            </div>

            <h3 className="mt-5 text-base font-bold text-edw-navy">
              {hasActiveFilters
                ? "No matching documents"
                : "Your repository is empty"}
            </h3>

            <p className="mt-2 max-w-md text-sm leading-6 text-slate-500">
              {hasActiveFilters
                ? "No documents match your current search or filters. Try changing your search criteria."
                : "Documents added to your repository will appear here. Upload and document management features will be available in the next development phase."}
            </p>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-5 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 transition hover:border-edw-teal hover:text-edw-teal"
              >
                Clear filters
              </button>
            )}

            {!hasActiveFilters && (
              <div className="mt-5 inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-500">
                <FileText size={14} />
                Repository ready
              </div>
            )}
          </div>
        )}
      </section>
      {/* Upload Document Modal */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 backdrop-blur-sm  min-h-screen">
          <div className="my-auto flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-5">
              <div>
                <h2 className="text-lg font-bold text-edw-navy">
                  Upload Document
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Add a new document to your repository.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsUploadModalOpen(false);
                  setUploadError(null);
                }}
                className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <form
              onSubmit={(event) => {
                event.preventDefault();
                handleUploadDocument();
              }}
              className="space-y-5 overflow-y-auto p-6"
            >
              {/* Title */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Document Title <span className="text-red-500">*</span>
                </label>

                <input
                  type="text"
                  value={uploadForm.title}
                  onChange={(event) =>
                    setUploadForm({
                      ...uploadForm,
                      title: event.target.value,
                    })
                  }
                  placeholder="Enter document title"
                  maxLength={255}
                  required
                  className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
                />
              </div>

              {/* Description */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Description
                </label>

                <textarea
                  value={uploadForm.description}
                  onChange={(event) =>
                    setUploadForm({
                      ...uploadForm,
                      description: event.target.value,
                    })
                  }
                  placeholder="Describe this document..."
                  rows={3}
                  className="w-full resize-none rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
                />
              </div>

              {/* Workspace Selection */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Destination Workspace <span className="text-red-500">*</span>
                </label>

                <CustomSelect
                  value={uploadForm.workspaceType}
                  onChange={(value) => {
                    const workspaceType = value as "PERSONAL" | "DEPARTMENT";

                    setUploadForm({
                      ...uploadForm,
                      workspaceType,
                      departmentId:
                        workspaceType === "DEPARTMENT" &&
                        canUploadToAnyDepartment
                          ? ""
                          : workspaceType === "DEPARTMENT"
                            ? user.departmentId || ""
                            : "",
                    });
                  }}
                  options={[
                    { value: "PERSONAL", label: "My Repository" },
                    ...(canUploadToOwnDepartment
                      ? [
                          {
                            value: "DEPARTMENT",
                            label: "Departments Workspace",
                          },
                        ]
                      : []),
                  ]}
                />

                <p className="mt-1.5 text-xs text-slate-500">
                  Choose where this document will be stored.
                </p>
              </div>

              {/* Department Selection - Super Admin Only */}
              {uploadForm.workspaceType === "DEPARTMENT" &&
                canUploadToAnyDepartment && (
                  <div>
                    <label className="mb-1.5 block text-sm font-medium text-slate-700">
                      Target Department <span className="text-red-500">*</span>
                    </label>

                    <CustomSelect
                      value={uploadForm.departmentId}
                      onChange={(value) =>
                        setUploadForm({
                          ...uploadForm,
                          departmentId: value,
                        })
                      }
                      placeholder={
                        isLoadingDepartments
                          ? "Loading departments..."
                          : "Select target department"
                      }
                      required
                      disabled={isLoadingDepartments}
                      searchable
                      searchPlaceholder="Cari department..."
                      emptyText="Department tidak ditemukan"
                      options={departments.map((department) => ({
                        value: department.id,
                        label: department.name,
                      }))}
                    />
                  </div>
                )}

              {uploadForm.workspaceType === "DEPARTMENT" &&
                isDepartmentHead &&
                !canUploadToAnyDepartment && (
                  <div className="rounded-lg border border-edw-cyan/40 bg-edw-cyan/10 px-4 py-3">
                    <p className="text-xs font-medium text-slate-500">
                      Target Department
                    </p>
                    <p className="mt-1 text-sm font-semibold text-edw-navy">
                      {user.department || "Department belum ditentukan"}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Department ditentukan otomatis berdasarkan akun Anda.
                    </p>
                  </div>
                )}

              {/* Document Type & Classification */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">
                    Document Type <span className="text-red-500">*</span>
                  </label>

                  <CustomSelect
                    value={uploadForm.documentTypeId}
                    onChange={(value) =>
                      setUploadForm({
                        ...uploadForm,
                        documentTypeId: value,
                      })
                    }
                    placeholder="Select document type"
                    required
                    searchable
                    searchPlaceholder="Cari document type..."
                    emptyText="Document type tidak ditemukan"
                    options={documentTypes.map((type) => ({
                      value: type.id,
                      label: type.name,
                    }))}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">
                    Classification <span className="text-red-500">*</span>
                  </label>

                  <CustomSelect
                    value={uploadForm.classification}
                    onChange={(value) =>
                      setUploadForm({
                        ...uploadForm,
                        classification: value,
                      })
                    }
                    required
                    options={[
                      { value: "PUBLIC", label: "PUBLIC" },
                      { value: "INTERNAL", label: "INTERNAL" },
                      { value: "CONFIDENTIAL", label: "CONFIDENTIAL" },
                      { value: "RESTRICTED", label: "RESTRICTED" },
                    ]}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">
                    Document Date <span className="text-red-500">*</span>
                  </label>
                  <DatePicker
                    value={uploadForm.documentDate}
                    onChange={(value: string) =>
                      setUploadForm({
                        ...uploadForm,
                        documentDate: value,
                      })
                    }
                    required
                    clearable={false}
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">
                    Expired Date{" "}
                    <span className="text-xs text-slate-400">(Optional)</span>
                  </label>
                  <DatePicker
                    value={uploadForm.expiredAt}
                    onChange={(value: string) =>
                      setUploadForm({
                        ...uploadForm,
                        expiredAt: value,
                      })
                    }
                    min={uploadForm.documentDate || undefined}
                    clearable
                  />
                </div>
              </div>

              {/* Change Notes */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Change Notes
                </label>

                <textarea
                  value={uploadForm.changeNotes}
                  onChange={(event) =>
                    setUploadForm({
                      ...uploadForm,
                      changeNotes: event.target.value,
                    })
                  }
                  placeholder="Notes about this upload..."
                  rows={2}
                  className="w-full resize-none rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none transition focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
                />
              </div>

              {/* File Upload */}
              <div>
                <label className="mb-1.5 block text-sm font-medium text-slate-700">
                  Document File <span className="text-red-500">*</span>
                </label>

                <label
                  onDragEnter={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setIsDraggingFile(true);
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={(event) => {
                    event.preventDefault();
                    event.stopPropagation();

                    if (
                      !event.currentTarget.contains(event.relatedTarget as Node)
                    ) {
                      setIsDraggingFile(false);
                    }
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setIsDraggingFile(false);

                    const file = event.dataTransfer.files?.[0] || null;
                    handleUploadFileSelect(file);
                  }}
                  className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-8 transition ${
                    isDraggingFile
                      ? "border-edw-teal bg-edw-cyan/20"
                      : "border-slate-300 bg-slate-50 hover:border-edw-teal hover:bg-edw-cyan/10"
                  }`}
                >
                  <Upload size={28} className="text-edw-teal" />

                  <p className="mt-3 text-sm font-medium text-slate-700">
                    {isDraggingFile
                      ? "Drop your file here"
                      : "Drag & drop your file here"}
                  </p>

                  <p className="mt-1 text-xs text-slate-400">
                    or click to browse files
                  </p>

                  <p className="mt-2 text-xs text-slate-400">
                    PDF, Word, Excel, PowerPoint • Maximum 20 MB
                  </p>

                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                    className="hidden"
                    onChange={(event) => {
                      handleUploadFileSelect(event.target.files?.[0] || null);
                      event.target.value = "";
                    }}
                  />
                </label>

                {uploadFile && (
                  <div className="mt-3 flex items-center gap-3 rounded-lg border border-edw-cyan/40 bg-edw-cyan/10 p-3">
                    <FileText size={20} className="shrink-0 text-edw-teal" />

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-edw-navy">
                        {uploadFile.name}
                      </p>

                      <p className="text-xs text-slate-500">
                        {(uploadFile.size / (1024 * 1024)).toFixed(2)} MB
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setUploadFile(null)}
                      className="rounded-md p-1 text-slate-400 transition hover:bg-white hover:text-red-500"
                      title="Remove file"
                    >
                      <X size={16} />
                    </button>
                  </div>
                )}
              </div>

              {/* Error Message */}
              {uploadError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3">
                  <p className="text-sm text-red-600">{uploadError}</p>
                </div>
              )}

              {/* Footer */}
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-5">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => {
                    setIsUploadModalOpen(false);
                    setUploadError(null);
                  }}
                  className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={uploading || !uploadFile}
                  className="inline-flex items-center gap-2 rounded-lg bg-edw-teal px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {uploading ? "Uploading..." : "Upload Document"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Document Detail Modal */}
      {isDetailModalOpen && selectedDocument && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-2 backdrop-blur-sm sm:p-4 min-h-screen">
          <div className="my-auto flex max-h-[95dvh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl sm:max-h-[90dvh] sm:rounded-2xl">
            {/* Modal Header */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-6 sm:py-5">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-edw-navy sm:text-lg">
                  Document Details
                </h2>

                <p className="mt-1 text-xs text-slate-500 sm:text-sm">
                  Document information and revision history.
                </p>

                <div className="mt-3">
                  {isLoadingEditLock ? (
                    <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs text-slate-500">
                      <Loader2 size={13} className="animate-spin" />
                      Checking editing status...
                    </div>
                  ) : documentEditLock.isLocked ? (
                    <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                      <span className="h-2 w-2 rounded-full bg-amber-500" />
                      <span>
                        <strong>Currently Editing</strong>
                        {" by "}
                        {documentEditLock.editor?.name || "Another user"}
                      </span>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                      <span className="h-2 w-2 rounded-full bg-emerald-500" />
                      <strong>Available for Editing</strong>
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsDetailModalOpen(false);
                  setSelectedDocument(null);
                }}
                className="shrink-0 rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X size={20} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="min-h-0 space-y-5 overflow-y-auto p-4 sm:space-y-6 sm:p-6">
              <VersionManagementGate user={user}>
                <section className="rounded-xl border border-edw-cyan/40 bg-edw-cyan/10 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="text-sm font-bold text-edw-navy">
                        Version Management
                      </h3>
                      <p className="mt-1 text-xs text-slate-600">
                        Lihat revision history, protected Original File, detail
                        versi, dan Compare Versions pada halaman khusus dokumen
                        ini.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openVersionManagement(selectedDocument.id)}
                      className="shrink-0 rounded-lg bg-edw-teal px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#116b79]"
                    >
                      Open Version Management
                    </button>
                  </div>
                </section>
              </VersionManagementGate>

              {/* Upload Revision */}
              {selectedDocument.activeApproval ? (
                <div
                  role="status"
                  className="w-full rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 sm:w-auto"
                >
                  Dokumen sedang dalam proses Approval. Upload Revision
                  dinonaktifkan sampai proses selesai.
                </div>
              ) : (
                canUploadSelectedRevision && (
                  <button
                    type="button"
                    onClick={() => {
                      setRevisionFile(null);
                      setRevisionType("MINOR");
                      setRevisionNotes("");
                      setRevisionError(null);
                      setIsRevisionModalOpen(true);
                    }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-edw-teal px-4 py-3 text-sm font-semibold text-white transition hover:bg-edw-teal/90 sm:w-auto sm:py-2.5"
                  >
                    <Upload size={16} />
                    Upload Revision
                  </button>
                )
              )}
            </div>
          </div>
        </div>
      )}

      {/* EDIT WORKING COPY */}
      {editingWorkingCopy && selectedDocument && (
        <DocumentPreview
          documentId={selectedDocument.id}
          documentName={selectedDocument.title}
          versionId={editingWorkingCopy.sourceVersionId}
          fileName={editingWorkingCopy.originalFileName}
          mimeType={editingWorkingCopy.mimeType}
          mode="edit"
          temporaryCopyId={editingWorkingCopy.temporaryCopyId}
          lockToken={editingWorkingCopy.lockToken}
          canSubmitRevision={isDepartmentHead}
          isDocumentControl={isDocumentControl}
          activeApproval={selectedDocument.activeApproval ?? null}
          onClose={() => setEditingWorkingCopy(null)}
        />
      )}

      {/* DOCUMENT PREVIEW */}
      {!editingWorkingCopy && previewVersion && selectedDocument && (
        <DocumentPreview
          documentId={selectedDocument.id}
          versionId={previewVersion.id}
          fileName={previewVersion.originalFileName}
          mimeType={previewVersion.mimeType}
          mode="preview"
          onClose={() => setPreviewVersion(null)}
        />
      )}

      {/* Pagination */}
      {!isLoading && !error && totalDocuments > 0 && (
        <div className="flex flex-col gap-3 border-t border-slate-200 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-500">
            Showing{" "}
            <span className="font-medium text-slate-700">
              {(currentPage - 1) * pageSize + 1}
            </span>
            {" - "}
            <span className="font-medium text-slate-700">
              {Math.min(currentPage * pageSize, totalDocuments)}
            </span>
            {" of "}
            <span className="font-medium text-slate-700">
              {totalDocuments}
            </span>{" "}
            documents
          </p>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
              disabled={currentPage <= 1}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:border-edw-teal hover:text-edw-teal disabled:cursor-not-allowed disabled:opacity-40"
            >
              Previous
            </button>

            <span className="rounded-lg bg-edw-cyan/20 px-3 py-2 text-sm font-semibold text-edw-teal">
              {currentPage} / {totalPages}
            </span>

            <button
              type="button"
              onClick={() =>
                setCurrentPage((page) => Math.min(totalPages, page + 1))
              }
              disabled={currentPage >= totalPages}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:border-edw-teal hover:text-edw-teal disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {isRevisionModalOpen && selectedDocument && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-edw-navy/50 p-4 backdrop-blur-sm">
          <div className="my-auto flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
              <div>
                <h3 className="text-lg font-bold text-edw-navy">
                  Upload Revision
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  Upload a new version of this document.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setIsRevisionModalOpen(false)}
                className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-edw-navy"
              >
                <X size={20} />
              </button>
            </div>

            {/* Form */}

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Document */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-edw-navy">
                  Document
                </label>
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
                  {selectedDocument.title}
                </div>
              </div>

              {/* Revision Type */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-edw-navy">
                  Revision Type
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setRevisionType("MINOR")}
                    className={`rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${
                      revisionType === "MINOR"
                        ? "border-edw-teal bg-edw-teal/10 text-edw-teal"
                        : "border-slate-200 text-slate-500 hover:border-edw-teal/50"
                    }`}
                  >
                    Minor Revision
                    <span className="mt-1 block text-xs font-normal">
                      Example: 1.0 → 1.1
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setRevisionType("MAJOR")}
                    className={`rounded-xl border px-4 py-3 text-left text-sm font-semibold transition ${
                      revisionType === "MAJOR"
                        ? "border-edw-teal bg-edw-teal/10 text-edw-teal"
                        : "border-slate-200 text-slate-500 hover:border-edw-teal/50"
                    }`}
                  >
                    Major Revision
                    <span className="mt-1 block text-xs font-normal">
                      Example: 1.0 → 2.0
                    </span>
                  </button>
                </div>
              </div>

              {/* Document Dates */}

              {/* Document Validity */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-edw-navy">
                  Document Validity
                </label>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">
                      Document Date <span className="text-red-500">*</span>
                    </label>

                    <DatePicker
                      value={revisionDocumentDate}
                      onChange={setRevisionDocumentDate}
                      required
                      clearable={false}
                    />
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">
                      Expired Date{" "}
                      <span className="font-normal text-slate-400">
                        (Optional)
                      </span>
                    </label>

                    <DatePicker
                      value={revisionExpiredAt}
                      onChange={setRevisionExpiredAt}
                      min={revisionDocumentDate || undefined}
                      clearable
                    />
                  </div>
                </div>

                <p className="mt-2 text-xs text-slate-400">
                  Set the document issue date and its expiry date, if
                  applicable.
                </p>
              </div>

              {/* Document File */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-edw-navy">
                  Document File
                </label>

                <input
                  type="file"
                  accept=".pdf,.docx"
                  onChange={(event) => {
                    setRevisionFile(event.target.files?.[0] || null);
                    setRevisionError(null);
                  }}
                  className="block w-full rounded-xl border border-slate-200 p-3 text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-edw-teal/10 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-edw-teal"
                />

                <p className="mt-2 text-xs text-slate-400">
                  Supported formats: PDF and DOCX.
                </p>

                {revisionFile && (
                  <p className="mt-2 text-xs font-medium text-edw-teal">
                    Selected: {revisionFile.name}
                  </p>
                )}
              </div>

              {/* Change Notes */}
              <div>
                <label className="mb-2 block text-sm font-semibold text-edw-navy">
                  Change Notes
                  <span className="ml-1 font-normal text-slate-400">
                    (Optional)
                  </span>
                </label>

                <textarea
                  value={revisionNotes}
                  onChange={(event) => setRevisionNotes(event.target.value)}
                  rows={3}
                  maxLength={1000}
                  placeholder="Describe what changed in this revision..."
                  className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm text-edw-navy outline-none transition placeholder:text-slate-400 focus:border-edw-teal focus:ring-2 focus:ring-edw-teal/10"
                />

                <p className="mt-1 text-right text-xs text-slate-400">
                  {revisionNotes.length}/1000
                </p>
              </div>

              {revisionError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
                  {revisionError}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="flex justify-end gap-3 border-t border-slate-100 px-6 py-4">
              <button
                type="button"
                onClick={() => setIsRevisionModalOpen(false)}
                disabled={revisionUploading}
                className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleUploadRevision}
                disabled={revisionUploading || !revisionFile}
                className="inline-flex items-center gap-2 rounded-xl bg-edw-teal px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-edw-teal/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {revisionUploading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Uploading...
                  </>
                ) : (
                  <>
                    <Upload size={16} />
                    Upload Revision
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {isOpenDocBridgeOpen && (
        <OpenDocEmbedBridge
          onClose={() => setIsOpenDocBridgeOpen(false)}
          onExport={(result) => setLastOpenDocExport(result)}
        />
      )}
    </div>
  );
}
