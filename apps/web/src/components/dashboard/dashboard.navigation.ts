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
  FileClock,
  Workflow,
  GitCompareArrows,
  FileX,
  Network,
  History,
} from "lucide-react";

import type { NavigationItem } from "./dashboard.types";

const navigation: NavigationItem[] = [
  // =========================
  // SHARED WORKSPACES
  // =========================
  {
    label: "Overview",
    icon: LayoutDashboard,
    key: "overview",
    allowedRoles: ["IT_SUPERADMIN"],
  },
  {
    label: "Document Management",
    icon: Files,
    key: "documents",
  },

  // =========================
  // IT SUPERADMIN
  // =========================
  {
    label: "Registration Management",
    icon: ClipboardCheck,
    key: "registrations",
    allowedRoles: ["IT_SUPERADMIN"],
  },
  {
    label: "User Management",
    icon: Users,
    key: "users",
    allowedRoles: ["IT_SUPERADMIN"],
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
    allowedRoles: ["IT_SUPERADMIN"],
    requiredPermissions: ["department.read"],
  },
  {
    label: "Document Types",
    icon: FileCog,
    key: "document-types",
    allowedRoles: ["IT_SUPERADMIN"],
    requiredPermissions: ["document-type.read"],
  },
  {
    label: "Master Workflow",
    icon: Workflow,
    key: "master-workflow",
    allowedRoles: ["IT_SUPERADMIN", "DOCUMENT_CONTROL"],
    requiredPermissions: ["approval.workflow.manage"],
  },
  {
    label: "Audit Log",
    icon: ClipboardList,
    key: "audit",
    allowedRoles: ["IT_SUPERADMIN", "DOCUMENT_CONTROL"],
    requiredPermissions: ["audit.read"],
  },
  {
    label: "System Settings",
    icon: Settings,
    key: "settings",
    allowedRoles: ["IT_SUPERADMIN"],
  },

  // =========================
  // DOCUMENT CONTROL
  // =========================
  {
    label: "Document Comparison",
    icon: GitCompareArrows,
    key: "document-comparison",
    allowedRoles: ["IT_SUPERADMIN", "DOCUMENT_CONTROL", "DEPARTMENT_HEAD"],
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
    label: "Review Requests",
    icon: FileClock,
    key: "review-requests-dc",
    allowedRoles: ["DOCUMENT_CONTROL"],
  },
  {
    label: "Obsolete Documents",
    icon: FileX,
    key: "obsolete-documents",
    allowedRoles: ["DOCUMENT_CONTROL"],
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
  return navigation.filter(
    (item) =>
      (!item.allowedRoles ||
        item.allowedRoles.some((role) => roles.includes(role))) &&
      (!item.requiredPermissions ||
        item.requiredPermissions.every((permission) =>
          permissions.includes(permission),
        )),
  );
}

export default navigation;
