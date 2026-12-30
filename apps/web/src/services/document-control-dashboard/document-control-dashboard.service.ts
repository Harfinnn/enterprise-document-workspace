import { API_URL, apiFetch } from "../api";

export interface DocumentControlReportOverview {
  totalDocuments: number;
  activeDocuments: number;
  obsoleteDocuments: number;
  pendingApprovals: number;
  pendingSignatureReview: number;
  pendingCorrection: number;
  pendingManagementReview: number;
}

export interface DocumentControlStatusBucket {
  status: string;
  total: number;
}

export interface DocumentControlClassificationBucket {
  classification: string;
  total: number;
}

export interface DocumentControlWorkspaceBucket {
  workspaceType: string;
  total: number;
}

export interface DocumentControlDepartmentBucket {
  departmentId: string;
  code: string;
  name: string;
  total: number;
}

export interface DocumentControlTrendItem {
  month: string;
  total: number;
}

export interface DocumentControlApprovalMonthlyItem {
  month: string;
  submitted: number;
  approved: number;
  rejected: number;
  returned: number;
  cancelled: number;
}

export interface DocumentControlSignatureMonthlyItem {
  month: string;
  submitted: number;
  completed: number;
  cancelled: number;
}

export interface DocumentControlPendingTasks {
  approvalInbox: number;
  signatureIncoming: number;
  pendingCorrection: number;
  obsoleteDocuments: number;
  total: number;
}

export interface DocumentControlAuditCategoryBucket {
  category: string;
  total: number;
}

export interface DocumentControlAuditEvent {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorUserId: string | null;
  createdAt: string;
  actor: {
    id: string;
    fullName: string;
  } | null;
}

export interface DocumentControlRecentDocument {
  id: string;
  documentNumber: string;
  title: string;
  status: string;
  classification: string;
  workspaceType: string;
  updatedAt: string;
  documentType: { name: string } | null;
  owner: { fullName: string } | null;
  department: { name: string } | null;
}

export interface DocumentControlReportResponse {
  overview: DocumentControlReportOverview;
  documents: {
    byStatus: DocumentControlStatusBucket[];
    byClassification: DocumentControlClassificationBucket[];
    byWorkspace: DocumentControlWorkspaceBucket[];
    byDepartment: DocumentControlDepartmentBucket[];
    uploadTrend: DocumentControlTrendItem[];
  };
  approvals: {
    total: number;
    byStatus: DocumentControlStatusBucket[];
    monthly: DocumentControlApprovalMonthlyItem[];
  };
  signatures: {
    byStatus: DocumentControlStatusBucket[];
    monthly: DocumentControlSignatureMonthlyItem[];
    managementReview: DocumentControlStatusBucket[];
  };
  pendingTasks: DocumentControlPendingTasks;
  audit: {
    totalEvents: number;
    byCategory: DocumentControlAuditCategoryBucket[];
    recentEvents: DocumentControlAuditEvent[];
    activityTrend: DocumentControlTrendItem[];
  };
  recentDocuments: DocumentControlRecentDocument[];
}

function getErrorMessage(body: unknown): string {
  if (typeof body === "object" && body !== null && "message" in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(", ");
  }
  return "Gagal memuat ringkasan dashboard document control.";
}

export const DocumentControlDashboardService = {
  async getReport(): Promise<DocumentControlReportResponse> {
    const response = await apiFetch(
      `${API_URL}/documents/document-control-reports`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      },
    );

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(getErrorMessage(body));
    }

    return body as DocumentControlReportResponse;
  },
};
