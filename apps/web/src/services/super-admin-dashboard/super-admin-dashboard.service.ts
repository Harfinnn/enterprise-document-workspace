import { API_URL, apiFetch } from "../api";

export interface StatusCountItem {
  status: string;
  count: number;
}

export interface ServiceProbeHealth {
  available: boolean;
  latencyMs: number | null;
  status: string;
}

export interface FinalizationQueueCounts {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  waitingChildren: number;
  prioritized: number;
}

export interface FinalizationQueueHealth {
  available: boolean;
  counts: FinalizationQueueCounts | null;
}

export interface OperationalAlertItem {
  code: string;
  severity: "critical" | "warning" | "info";
  title: string;
  message: string;
  count?: number;
}

export interface FilesystemHealth {
  available: boolean;
  totalBytes: string | null;
  usedBytes: string | null;
  freeBytes: string | null;
  availableBytes: string | null;
  usagePercent: number | null;
  error?: string;
}

export interface RecentAuditActivity {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  ipAddress: string | null;
  createdAt: string;
  actor: {
    id: string;
    fullName: string;
    email: string;
  } | null;
}

export interface SuperAdminControlCenterData {
  organization: {
    users: {
      total: number;
      active: number;
      inactive: number;
      currentlyLocked: number;
      emailVerified: number;
      withoutDepartment: number;
    };
    departments: {
      total: number;
      active: number;
      inactive: number;
    };
    registrations: {
      pending: number;
    };
  };
  documents: {
    total: number;
    byStatus: StatusCountItem[];
    totalVersions: number;
    workingCopies: StatusCountItem[];
  };
  approvals: {
    activeWorkflows: number;
    requests: StatusCountItem[];
  };
  signatures: {
    requests: StatusCountItem[];
  };
  systemOperations: {
    database: ServiceProbeHealth;
    redis: ServiceProbeHealth;
    signatureFinalizationQueue: FinalizationQueueHealth;
    operationalAlerts: {
      total: number;
      critical: number;
      warning: number;
      info: number;
      items: OperationalAlertItem[];
    };
    editLocks: {
      active: number;
      expired: number;
    };
    temporaryWorkingCopies: {
      active: number;
      expired: number;
    };
    transactionalOutbox: StatusCountItem[];
    signatureArtifacts: {
      byStatus: StatusCountItem[];
      revoked: number;
    };
    storage: {
      documentVersionsBytes: string;
      workingCopiesBytes: string;
      temporaryWorkingCopiesBytes: string;
      signatureArtifactsBytes: string;
      filesystem: {
        documentStorage: FilesystemHealth;
        signatureStorage: FilesystemHealth;
        sameStorageRoot: boolean;
      };
    };
  };
  security: {
    accountsWithFailedLoginAttempts: number;
    totalRecordedFailedLoginAttempts: number;
    currentlyLockedAccounts: number;
  };
  audit: {
    totalEvents: number;
    eventsToday: number;
    recentActivities: RecentAuditActivity[];
  };
  generatedAt: string;
}

interface SuperAdminControlCenterResponse {
  message?: string;
  data?: SuperAdminControlCenterData;
}

function getErrorMessage(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null && "message" in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
    if (Array.isArray(message) && message.length > 0) {
      return message.join(", ");
    }
  }
  return fallback;
}

export const SuperAdminDashboardService = {
  async getControlCenter(): Promise<SuperAdminControlCenterData> {
    const response = await apiFetch(
      `${API_URL}/dashboard/super-admin-control-center`,
      {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
        },
      },
    );

    const body = (await response
      .json()
      .catch(() => null)) as SuperAdminControlCenterResponse | null;

    if (!response.ok) {
      throw new Error(
        getErrorMessage(
          body,
          "Gagal memuat data Super Admin Control Center.",
        ),
      );
    }

    if (!body?.data) {
      throw new Error("Format respons Super Admin Control Center tidak valid.");
    }

    return body.data;
  },
};
