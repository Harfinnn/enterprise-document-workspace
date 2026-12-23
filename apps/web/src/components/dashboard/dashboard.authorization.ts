import type { ReactNode } from "react";
import type { DashboardUser } from "./dashboard.types";
import { normalizeRoleCode } from "./role-code";

const VERSION_MANAGEMENT_ROLES: readonly string[] = [
  "USER",
  "SUPERADMIN",
  "DOCUMENT_CONTROL",
  "DEPARTMENT_HEAD",
  "MANAGEMENT",
] as const;

const VERSION_COMPARISON_ROLES: readonly string[] = [
  "SUPERADMIN",
  "DOCUMENT_CONTROL",
  "DEPARTMENT_HEAD",
] as const;

export function getVersionManagementCapabilities(user: DashboardUser) {
  const roleCodes = user.roles.map(({ code }) => normalizeRoleCode(code));
  const canAccess =
    roleCodes.some((code) => VERSION_MANAGEMENT_ROLES.includes(code)) &&
    user.permissions.includes("document.version.read");
  const hasComparisonRole = roleCodes.some((code) =>
    VERSION_COMPARISON_ROLES.includes(code),
  );

  return {
    canAccess,
    canCompare: canAccess && hasComparisonRole,
    canViewDetails: canAccess && hasComparisonRole,
    isReadOnlyUser:
      canAccess && roleCodes.includes("USER") && !hasComparisonRole,
  };
}

export function canAccessVersionManagement(user: DashboardUser): boolean {
  return getVersionManagementCapabilities(user).canAccess;
}

export function VersionManagementGate({
  user,
  children,
}: {
  user: DashboardUser;
  children: ReactNode;
}) {
  return canAccessVersionManagement(user) ? children : null;
}
