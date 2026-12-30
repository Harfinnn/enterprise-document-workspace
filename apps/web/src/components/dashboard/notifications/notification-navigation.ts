import type { NotificationItem } from "../../../services/notifications/notifications.service";

export type SignatureTabTarget =
  | "submit"
  | "incoming"
  | "tasks"
  | "history"
  | "profile";

export interface NotificationNavigationTarget {
  menu: string;
  tab?: SignatureTabTarget;
  requestId?: string;
}

const VALID_SIGNATURE_TABS = new Set<SignatureTabTarget>([
  "submit",
  "incoming",
  "tasks",
  "history",
  "profile",
]);

const TAB_PERMISSION_MAP: Record<SignatureTabTarget, string> = {
  submit: "signature.submit",
  incoming: "signature.review",
  tasks: "signature.execute",
  history: "signature.history.read",
  profile: "signature.profile.manage",
};

function getStringField(
  data: Record<string, unknown> | null,
  key: string,
): string | undefined {
  const value = data?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function canUseSignatureTab(
  tab: SignatureTabTarget,
  permissions: Set<string>,
): boolean {
  return permissions.has(TAB_PERMISSION_MAP[tab]);
}

function pickFirstAllowedSignatureTab(
  candidates: SignatureTabTarget[],
  permissions: Set<string>,
): SignatureTabTarget | undefined {
  return candidates.find((tab) => canUseSignatureTab(tab, permissions));
}

export function resolveNotificationNavigation(
  notification: Pick<NotificationItem, "type" | "data">,
  access: {
    allowedMenus: readonly string[];
    permissions: readonly string[];
  },
): NotificationNavigationTarget | null {
  const allowedMenus = new Set(access.allowedMenus);
  const permissions = new Set(access.permissions);
  const data = notification.data;
  const requestId =
    getStringField(data, "requestId") ??
    getStringField(data, "signatureRequestId") ??
    getStringField(data, "approvalRequestId");

  const requestedTabRaw = getStringField(data, "targetTab");
  const requestedTab =
    requestedTabRaw && VALID_SIGNATURE_TABS.has(requestedTabRaw as SignatureTabTarget)
      ? (requestedTabRaw as SignatureTabTarget)
      : undefined;

  switch (notification.type) {
    case "DOCUMENT_APPROVAL_REQUEST": {
      if (allowedMenus.has("approval-inbox")) {
        return { menu: "approval-inbox", requestId };
      }
      return null;
    }

    case "DOCUMENT_APPROVAL_RESULT": {
      if (allowedMenus.has("approval-history")) {
        return { menu: "approval-history", requestId };
      }
      if (allowedMenus.has("approval-inbox")) {
        return { menu: "approval-inbox", requestId };
      }
      return null;
    }

    case "SIGNATURE_REQUEST_SUBMITTED": {
      if (!allowedMenus.has("signature-management")) return null;
      const tab =
        requestedTab && canUseSignatureTab(requestedTab, permissions)
          ? requestedTab
          : pickFirstAllowedSignatureTab(["incoming", "history", "tasks"], permissions);
      return { menu: "signature-management", tab, requestId };
    }

    case "SIGNATURE_REQUEST_FORWARDED": {
      if (!allowedMenus.has("signature-management")) return null;
      const tab =
        requestedTab && canUseSignatureTab(requestedTab, permissions)
          ? requestedTab
          : pickFirstAllowedSignatureTab(["tasks", "history", "incoming"], permissions);
      return { menu: "signature-management", tab, requestId };
    }

    case "SIGNATURE_REQUEST_UPDATED": {
      if (!allowedMenus.has("signature-management")) return null;
      const tab =
        requestedTab && canUseSignatureTab(requestedTab, permissions)
          ? requestedTab
          : pickFirstAllowedSignatureTab(["tasks", "incoming", "history"], permissions);
      return { menu: "signature-management", tab, requestId };
    }

    case "SIGNATURE_REQUEST_RETURNED":
    case "SIGNATURE_REQUEST_DECISION": {
      if (!allowedMenus.has("signature-management")) return null;
      const tab =
        requestedTab && canUseSignatureTab(requestedTab, permissions)
          ? requestedTab
          : pickFirstAllowedSignatureTab(["history", "incoming", "tasks"], permissions);
      return { menu: "signature-management", tab, requestId };
    }

    case "SIGNATURE_REQUEST_COMPLETED":
    case "SIGNATURE_REQUEST_CANCELLED": {
      if (!allowedMenus.has("signature-management")) return null;
      const tab =
        requestedTab && canUseSignatureTab(requestedTab, permissions)
          ? requestedTab
          : pickFirstAllowedSignatureTab(["history", "tasks", "incoming"], permissions);
      return { menu: "signature-management", tab, requestId };
    }

    default:
      return null;
  }
}
