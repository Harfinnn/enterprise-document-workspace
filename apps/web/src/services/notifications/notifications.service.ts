import { API_URL, apiFetch } from "../api";

export const SIGNATURE_NOTIFICATION_TYPES = [
  "SIGNATURE_REQUEST_SUBMITTED",
  "SIGNATURE_REQUEST_RETURNED",
  "SIGNATURE_REQUEST_FORWARDED",
  "SIGNATURE_REQUEST_DECISION",
  "SIGNATURE_REQUEST_COMPLETED",
  "SIGNATURE_REQUEST_CANCELLED",
  "SIGNATURE_REQUEST_UPDATED",
] as const;

export const APPROVAL_NOTIFICATION_TYPES = [
  "DOCUMENT_APPROVAL_REQUEST",
  "DOCUMENT_APPROVAL_RESULT",
] as const;

export function isSignatureNotificationType(type?: string): boolean {
  if (!type) return false;
  return (SIGNATURE_NOTIFICATION_TYPES as readonly string[]).includes(type);
}

export function isApprovalNotificationType(type?: string): boolean {
  if (!type) return false;
  return (APPROVAL_NOTIFICATION_TYPES as readonly string[]).includes(type);
}

export interface NotificationItem {
  id: string;
  recipientId: string;
  type: string;
  title: string;
  message: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationListResponse {
  data: NotificationItem[];
  meta: {
    page: number;
    limit: number;
    total: number;
    unreadCount: number;
    totalPages: number;
  };
}

function getErrorMessage(body: unknown): string {
  if (typeof body === "object" && body !== null && "message" in body) {
    const message = (body as { message: unknown }).message;

    if (typeof message === "string") return message;
    if (Array.isArray(message)) return message.join(", ");
  }

  return "Terjadi kesalahan saat memproses notifikasi.";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(getErrorMessage(body));
  }

  return body as T;
}

export const NotificationsService = {
  getNotifications(page = 1, limit = 10) {
    return request<NotificationListResponse>(
      `/notifications?page=${page}&limit=${limit}`,
    );
  },

  getUnreadCount() {
    return request<number>("/notifications/unread-count");
  },

  markAsRead(id: string) {
    return request<{ count: number }>(`/notifications/${id}/read`, {
      method: "PATCH",
    });
  },

  markAllAsRead() {
    return request<{ count: number }>("/notifications/read-all", {
      method: "PATCH",
    });
  },

  getApprovalUnreadCount() {
    return request<number>("/notifications/approval-unread-count");
  },

  getSignatureUnreadCount() {
    return request<number>("/notifications/signature-unread-count");
  },
};

export function getNotificationsSocketUrl() {
  return API_URL.replace(/\/api\/?$/, "");
}
