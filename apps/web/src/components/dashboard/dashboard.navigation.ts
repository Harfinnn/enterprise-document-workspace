import {
  LayoutDashboard,
  Users,
  ShieldCheck,
  Building2,
  Files,
  ClipboardList,
  Settings,
  ClipboardCheck,
  FileText,
  Share2,
  Clock,
  Star,
  ChartNoAxesCombined,
  Inbox,
  FileCog,
  Workflow,
  GitCompareArrows,
  FileX,
  Network,
  History,
  FileSignature,
  Stamp,
} from "lucide-react";

import type { NavigationItem } from "./dashboard.types";
import { normalizeRoleCode } from "./role-code";

const navigation: NavigationItem[] = [
  // =========================
  // SHARED WORKSPACES
  // =========================
  {
    label: "Dashboard",
    icon: LayoutDashboard,
    key: "overview",
    allowedRoles: ["SUPERADMIN"],
  },
  {
    label: "Dashboard",
    icon: LayoutDashboard,
    key: "department-dashboard",
    allowedRoles: ["DEPARTMENT_HEAD"],
    requiredPermissions: ["department-reports.read"],
  },
  {
    label: "Dashboard",
    icon: LayoutDashboard,
    key: "document-control-dashboard",
    allowedRoles: ["DOCUMENT_CONTROL"],
    requiredPermissions: ["document.read"],
  },
  {
    label: "Dashboard",
    icon: LayoutDashboard,
    key: "management-dashboard",
    allowedRoles: ["MANAGEMENT"],
    requiredPermissions: ["organizational-insights.read"],
  },
  {
    label: "Document Management",
    icon: Files,
    key: "documents",
  },

  // =========================
  // SUPERADMIN
  // =========================
  {
    label: "Registration Management",
    icon: ClipboardCheck,
    key: "registrations",
    allowedRoles: ["SUPERADMIN"],
  },
  {
    label: "User Management",
    icon: Users,
    key: "users",
    allowedRoles: ["SUPERADMIN"],
    requiredPermissions: ["user.read"],
  },
  {
    label: "Role Management",
    icon: ShieldCheck,
    key: "roles",
    requiredPermissions: [
      "role.read",
      "permission.read",
      "role.permission.assign",
    ],
  },
  {
    label: "Departments",
    icon: Building2,
    key: "departments",
    allowedRoles: ["SUPERADMIN"],
    requiredPermissions: ["department.read"],
  },
  {
    label: "Document Types",
    icon: FileCog,
    key: "document-types",
    allowedRoles: ["SUPERADMIN"],
    requiredPermissions: ["document-type.read"],
  },
  {
    label: "Master Workflow",
    icon: Workflow,
    key: "master-workflow",
    allowedRoles: ["SUPERADMIN", "DOCUMENT_CONTROL"],
    requiredPermissions: ["approval.workflow.manage"],
  },
  {
    label: "Master Watermark",
    icon: Stamp,
    key: "watermark-management",
    requiredPermissions: ["watermark.template.read"],
  },
  {
    label: "Audit Log",
    icon: ClipboardList,
    key: "audit",
    allowedRoles: ["SUPERADMIN", "DOCUMENT_CONTROL"],
    requiredPermissions: ["audit.read"],
  },
  {
    label: "System Settings",
    icon: Settings,
    key: "settings",
    allowedRoles: ["SUPERADMIN"],
    requiredPermissions: ["system.config.read"],
  },

  // =========================
  // DOCUMENT CONTROL
  // =========================
  {
    label: "Document Comparison",
    icon: GitCompareArrows,
    key: "document-comparison",
    allowedRoles: ["SUPERADMIN", "DOCUMENT_CONTROL", "DEPARTMENT_HEAD"],
    requiredPermissions: ["document.version.read"],
  },
  {
    label: "Approval Inbox",
    icon: Inbox,
    key: "approval-inbox",
    allowedRoles: ["DOCUMENT_CONTROL", "MANAGEMENT"],
  },
  {
    label: "Approval History",
    icon: History,
    key: "approval-history",
    allowedRoles: ["DOCUMENT_CONTROL", "MANAGEMENT"],
    requiredPermissions: ["workflow.history.read"],
  },
  {
    label: "Obsolete Documents",
    icon: FileX,
    key: "obsolete-documents",
    allowedRoles: ["DOCUMENT_CONTROL"],
  },
  {
    label: "Signature Management",
    icon: FileSignature,
    key: "signature-management",
    allowedRoles: ["SUPERADMIN", "DOCUMENT_CONTROL", "MANAGEMENT", "DEPARTMENT_HEAD"],
    requiredPermissions: ["signature.read"],
  },

  // =========================
  // MANAGEMENT
  // =========================
  {
    label: "Organizational Insights",
    icon: Network,
    key: "organizational-insights",
    allowedRoles: ["MANAGEMENT"],
  },
  {
    label: "Executive Reports",
    icon: ChartNoAxesCombined,
    key: "executive-reports",
    allowedRoles: ["MANAGEMENT"],
  },
  {
    label: "Document Monitoring",
    icon: FileText,
    key: "document-monitoring",
    allowedRoles: ["MANAGEMENT"],
    requiredPermissions: ["organizational-insights.read"],
  },
  // =========================
  // DEPARTMENT HEAD
  // =========================
  {
    label: "Review Requests",
    icon: Inbox,
    key: "review-requests",
    allowedRoles: ["DEPARTMENT_HEAD"],
  },
  {
    label: "Team Documents",
    icon: Share2,
    key: "team-documents",
    allowedRoles: ["DEPARTMENT_HEAD"],
  },
  {
    label: "Department Reports",
    icon: ChartNoAxesCombined,
    key: "department-reports",
    allowedRoles: ["DEPARTMENT_HEAD"],
  },

  // =========================
  // USER
  // =========================
  {
    label: "Shared With Me",
    icon: Share2,
    key: "shared-documents",
    allowedRoles: ["USER"],
  },
  {
    label: "Recent Documents",
    icon: Clock,
    key: "recent-documents",
    allowedRoles: ["USER"],
  },
  {
    label: "Favorites",
    icon: Star,
    key: "favorites",
    allowedRoles: ["USER"],
  },
];

export function getNavigationForUser(
  roles: readonly string[],
  permissions: string[] = [],
): NavigationItem[] {
  const normalizedRoles = roles.map(normalizeRoleCode);
  return navigation.filter(
    (item) =>
      (!item.allowedRoles ||
        item.allowedRoles.some((role) => normalizedRoles.includes(role))) &&
      (!item.requiredPermissions ||
        item.requiredPermissions.every((permission) =>
          permissions.includes(permission),
        )),
  );
}

export default navigation;
