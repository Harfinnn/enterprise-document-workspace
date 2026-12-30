import { API_URL, apiFetch } from "../api";

export interface DepartmentReportDepartment {
  id: string;
  code: string;
  name: string;
}

export interface DepartmentReportOverview {
  totalDocuments: number;
  activeDocuments: number;
  obsoleteDocuments: number;
  pendingReview: number;
  pendingApprovals: number;
  pendingSignatures: number;
}

export interface DepartmentReportStatusBucket {
  status: string;
  total: number;
}

export interface DepartmentReportUploadTrendItem {
  month: string;
  total: number;
}

export interface DepartmentReportApprovalMonthlyItem {
  month: string;
  submitted: number;
  approved: number;
  rejected: number;
  returned: number;
  cancelled: number;
}

export interface DepartmentReportSignatureMonthlyItem {
  month: string;
  submitted: number;
  completed: number;
  cancelled: number;
}

export interface DepartmentReportPendingTasks {
  reviewRequests: number;
  approvalSteps: number;
  signatureTasks: number;
  total: number;
}

export interface DepartmentReportRecentDocument {
  id: string;
  documentNumber: string;
  title: string;
  status: string;
  updatedAt: string;
  documentType?: { name: string } | null;
  owner?: { fullName: string } | null;
}

export interface DepartmentReportResponse {
  department: DepartmentReportDepartment;
  overview: DepartmentReportOverview;
  documents: {
    byStatus: DepartmentReportStatusBucket[];
    uploadTrend: DepartmentReportUploadTrendItem[];
  };
  approvals: {
    total: number;
    inProgress: number;
    approved: number;
    rejected: number;
    returned: number;
    cancelled: number;
    monthly: DepartmentReportApprovalMonthlyItem[];
  };
  signatures: {
    byStatus: DepartmentReportStatusBucket[];
    monthly: DepartmentReportSignatureMonthlyItem[];
  };
  pendingTasks: DepartmentReportPendingTasks;
  recentDocuments: DepartmentReportRecentDocument[];
}

function getErrorMessage(body: unknown): string {
  if (typeof body === "object" && body !== null && "message" in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(", ");
  }
  return "Gagal memuat ringkasan dashboard departemen.";
}

export const DepartmentDashboardService = {
  async getReport(): Promise<DepartmentReportResponse> {
    const response = await apiFetch(`${API_URL}/documents/department-reports`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(getErrorMessage(body));
    }

    return body as DepartmentReportResponse;
  },
};
