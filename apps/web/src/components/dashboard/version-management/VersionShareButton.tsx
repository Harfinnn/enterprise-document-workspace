import { Share2 } from "lucide-react";
import type { DashboardUser } from "../dashboard.types";
import { normalizeRoleCode } from "../role-code";
import type {
  ManagedVersion,
  VersionManagementDocument,
} from "./version-management.types";

export function canShareVersion(
  user: DashboardUser,
  document: VersionManagementDocument,
  version: ManagedVersion,
) {
  const roles = user.roles.map(({ code }) => normalizeRoleCode(code));
  if (
    version.isObsolete ||
    document.status === "OBSOLETE" ||
    !user.permissions.includes("document.share")
  )
    return false;
  if (
    roles.some((role) =>
      ["SUPERADMIN", "DOCUMENT_CONTROL", "MANAGEMENT"].includes(role),
    )
  )
    return true;
  const canShareDepartmentDocument =
    roles.includes("DEPARTMENT_HEAD") &&
    document.workspaceType === "DEPARTMENT" &&
    !!user.departmentId &&
    document.departmentId === user.departmentId;
  const canSharePersonalDocument =
    roles.includes("USER") &&
    document.workspaceType === "PERSONAL" &&
    document.ownerId === user.id;
  return canShareDepartmentDocument || canSharePersonalDocument;
}

export function canManageDirectShares(
  user: DashboardUser,
  document: VersionManagementDocument,
) {
  const roles = user.roles.map(({ code }) => normalizeRoleCode(code));
  if (
    roles.some((role) =>
      ["SUPERADMIN", "DOCUMENT_CONTROL", "MANAGEMENT"].includes(role),
    )
  )
    return true;
  return (
    (roles.includes("DEPARTMENT_HEAD") &&
      document.workspaceType === "DEPARTMENT" &&
      !!user.departmentId &&
      document.departmentId === user.departmentId) ||
    (roles.includes("USER") &&
      document.workspaceType === "PERSONAL" &&
      document.ownerId === user.id)
  );
}

export function canShareUsers(
  user: DashboardUser,
  document: VersionManagementDocument,
  version: ManagedVersion,
) {
  return canShareVersion(user, document, version);
}

export function canRevokeAudienceGrant(
  roleCodes: string[],
  userId: string,
  grant: { sharedByUserId: string | null },
) {
  return (
    roleCodes.some((code) =>
      ["SUPERADMIN", "DOCUMENT_CONTROL"].includes(normalizeRoleCode(code)),
    ) || grant.sharedByUserId === userId
  );
}

export function openVersionShare(
  version: ManagedVersion,
  onOpen: (version: ManagedVersion) => void,
) {
  onOpen(version);
}

export default function VersionShareButton({
  user,
  document,
  version,
  onOpen,
}: {
  user: DashboardUser;
  document: VersionManagementDocument;
  version: ManagedVersion;
  onOpen: (version: ManagedVersion) => void;
}) {
  if (!user.permissions.includes("document.share")) return null;
  const canCreateShare = canShareVersion(user, document, version);
  return (
    <button
      type="button"
      title={canCreateShare ? "Bagikan versi" : "Kelola sharing versi"}
      aria-label={`${canCreateShare ? "Bagikan versi" : "Kelola sharing versi"}: ${version.originalFileName}`}
      onClick={() => openVersionShare(version, onOpen)}
      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-edw-teal/20 text-edw-teal hover:bg-edw-teal hover:text-white"
    >
      <Share2 size={16} />
    </button>
  );
}
