import { API_URL, apiFetch } from "../api";

export interface ManagementReportOverview {
  totalDocuments: number;
  activeDocuments: number;
  obsoleteDocuments: number;
  pendingApprovals: number;
  pendingManagementReview: number;
  mySignatureTasks: number;
}

export interface ManagementReportStatusBucket {
  status: string;
  total: number;
}

export interface ManagementReportClassificationBucket {
  classification: string;
  total: number;
}

export interface ManagementReportWorkspaceBucket {
  workspaceType: string;
  total: number;
}

export interface ManagementReportDepartmentBucket {
  departmentId: string;
  code: string;
  name: string;
  total: number;
}

export interface ManagementReportTrendItem {
  month: string;
  total: number;
}

export interface ManagementReportApprovalMonthlyItem {
  month: string;
  submitted: number;
  approved: number;
  rejected: number;
  returned: number;
  cancelled: number;
}

export interface ManagementReportSignatureMonthlyItem {
  month: string;
  submitted: number;
  completed: number;
  cancelled: number;
}

export interface ManagementReportRecentDocument {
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

export interface ManagementReportPendingTasks {
  approvalInbox: number;
  managementReview: number;
  signatureTasks: number;
  total: number;
}

export interface ManagementReportResponse {
  overview: ManagementReportOverview;
  documents: {
    byStatus: ManagementReportStatusBucket[];
    byClassification: ManagementReportClassificationBucket[];
    byWorkspace: ManagementReportWorkspaceBucket[];
    byDepartment: ManagementReportDepartmentBucket[];
    uploadTrend: ManagementReportTrendItem[];
    recentDocuments: ManagementReportRecentDocument[];
  };
  approvals: {
    total: number;
    byStatus: ManagementReportStatusBucket[];
    monthly: ManagementReportApprovalMonthlyItem[];
    pendingManagement: number;
  };
  signatures: {
    total: number;
    byStatus: ManagementReportStatusBucket[];
    monthly: ManagementReportSignatureMonthlyItem[];
    managementReview: ManagementReportStatusBucket[];
    pendingManagementReview: number;
  };
  pendingTasks: ManagementReportPendingTasks;
}

export interface OrganizationalInsightsRoleSummary {
  roleId: string;
  roleCode: string;
  roleName: string;
  isSystem: boolean;
  userCount: number;
  activeUserCount: number;
  inactiveUserCount: number;
  permissionCount: number;
  userPercentage: number;
}

export interface OrganizationalInsightsDepartmentSummary {
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  isActive: boolean;
  totalUsers: number;
  activeUsers: number;
  inactiveUsers: number;
  usersWithoutRole: number;
  roleDistribution: {
    roleId: string;
    roleCode: string;
    roleName: string;
    userCount: number;
  }[];
}

export interface OrganizationalInsightsSummary {
  overview: {
    totalUsers: number;
    activeUsers: number;
    inactiveUsers: number;
    totalDepartments: number;
    activeDepartments: number;
  };
  roleDistribution: OrganizationalInsightsRoleSummary[];
  departmentAnalysis: OrganizationalInsightsDepartmentSummary[];
}

function getErrorMessage(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null && "message" in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(", ");
  }
  return fallback;
}

export const ManagementDashboardService = {
  async getReport(): Promise<ManagementReportResponse> {
    const response = await apiFetch(`${API_URL}/documents/management-reports`, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        getErrorMessage(body, "Gagal memuat ringkasan management dashboard."),
      );
    }

    return body as ManagementReportResponse;
  },

  async getOrganizationalInsightsSummary(): Promise<OrganizationalInsightsSummary> {
    const response = await apiFetch(
      `${API_URL}/access-control/organizational-insights`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      },
    );

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(
        getErrorMessage(
          body,
          "Gagal memuat ringkasan Organizational Insights.",
        ),
      );
    }

    if (
      typeof body !== "object" ||
      body === null ||
      !("data" in body) ||
      !(body as { data?: unknown }).data
    ) {
      throw new Error("Format data Organizational Insights tidak valid.");
    }

    return (body as { data: OrganizationalInsightsSummary }).data;
  },
};
