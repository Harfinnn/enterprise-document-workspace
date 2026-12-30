import { useEffect, useMemo, useState } from "react";

import DashboardSidebar from "./dashboard/DashboardSidebar";
import DashboardHeader from "./dashboard/DashboardHeader";
import type { NotificationNavigationTarget } from "./dashboard/notifications/notification-navigation";
import { getNavigationForUser } from "./dashboard/dashboard.navigation";
import { getWorkspaceConfig } from "./dashboard/dashboard.workspace";
import DashboardOverview from "./dashboard/DashboardOverview";
import UserManagement from "./dashboard/user-management/UserManagement";
import RegistrationManagement from "./dashboard/registration-management/RegistrationManagement";
import type { DashboardUser, WorkspaceRole } from "./dashboard/dashboard.types";
import DocumentWorkspace from "./dashboard/document-workspace/DocumentWorkspace";
import UserProfile from "./dashboard/user-profile/UserProfile";
import RolesManagement from "./dashboard/role-management/RolesManagement";
import DepartmentManagement from "./dashboard/department-management/DepartmentManagement";
import DocumentTypesManagement from "./dashboard/document-types/DocumentTypesManagement";
import ObsoleteDocuments from "./dashboard/obsolete-documents/ObsoleteDocuments";
import AuditLog from "./dashboard/audit-log/AuditLog";
import DocumentMonitoring from "./dashboard/document-monitoring/DocumentMonitoring";
import ApprovalInbox from "./dashboard/approvals/ApprovalInbox";
import MasterWorkflow from "./dashboard/approvals/MasterWorkflow";
import WatermarkManagement from "./dashboard/watermark-management/WatermarkManagement";
import DocumentComparison from "./dashboard/document-comparison/DocumentComparison";
import ReviewRequests from "./dashboard/approvals/ReviewRequests";
import OrganizationalInsights from "./dashboard/organizational-insights/OrganizationalInsights";
import ApprovalHistory from "./dashboard/approvals/ApprovalHistory";
import SystemSettings from "./dashboard/settings/SystemSettings";
import { normalizeRoleCode } from "./dashboard/role-code";
import SignatureManagement from "./dashboard/signature-management/SignatureManagement";
import DepartmentReports from "./dashboard/department-reports/DepartmentReports";
import DepartmentHeadDashboard from "./dashboard/department-dashboard/DepartmentHeadDashboard";
import DocumentControlDashboard from "./dashboard/document-control-dashboard/DocumentControlDashboard";
import ManagementDashboard from "./dashboard/management-dashboard/ManagementDashboard";
import SuperAdminDashboard from "./dashboard/super-admin-dashboard/SuperAdminDashboard";
import SharedWithMe from "./dashboard/shared-documents/SharedWithMe";

interface DashboardLayoutProps {
  user: DashboardUser;
  onLogout: () => void;
  onUserUpdate: (updatedUser: Partial<DashboardUser>) => void;
}

const rolePriority: WorkspaceRole[] = [
  "SUPERADMIN",
  "DOCUMENT_CONTROL",
  "MANAGEMENT",
  "DEPARTMENT_HEAD",
  "USER",
];

function getPrimaryRole(user: DashboardUser): WorkspaceRole {
  return (
    rolePriority.find((role) =>
      user.roles.some((userRole) => userRole.code === role),
    ) ?? "USER"
  );
}

export default function DashboardLayout({
  user,
  onLogout,
  onUserUpdate,
}: DashboardLayoutProps) {
  const dashboardUser = useMemo(
    () => ({
      ...user,
      roles: user.roles.map((userRole) => ({
        ...userRole,
        code: normalizeRoleCode(userRole.code),
      })),
    }),
    [user],
  );
  const role = getPrimaryRole(dashboardUser);
  const workspaceConfig = useMemo(() => getWorkspaceConfig(role), [role]);
  const navigation = useMemo(
    () =>
      getNavigationForUser(
        dashboardUser.roles.map((userRole) => userRole.code),
        dashboardUser.permissions,
      ),
    [dashboardUser.roles, dashboardUser.permissions],
  );
  const defaultMenu = navigation.some(
    (item) => item.key === workspaceConfig.defaultMenu,
  )
    ? workspaceConfig.defaultMenu
    : "documents";

  const menuStorageKey = `edw-active-menu-${role}`;

  const [activeMenu, setActiveMenu] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const requestedDashboard = query.get("dashboard");
    if (
      requestedDashboard &&
      navigation.some((item) => item.key === requestedDashboard)
    ) {
      return requestedDashboard;
    }
    if (
      query.has("roleSection") &&
      navigation.some((item) => item.key === "roles")
    ) {
      return "roles";
    }
    if (query.has("versionManagement") || query.has("documentDetail")) {
      return "documents";
    }
    if (query.has("reviewRequest"))
      return role === "DOCUMENT_CONTROL"
        ? "review-requests-dc"
        : "review-requests";
    if (query.has("approvalRequest")) return "approval-inbox";
    const savedMenu = localStorage.getItem(menuStorageKey);

    const validMenuKeys = navigation.map((item) => item.key);

    if (
      savedMenu &&
      (validMenuKeys.includes(savedMenu) || savedMenu === "profile")
    ) {
      return savedMenu;
    }

    return defaultMenu;
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    return localStorage.getItem("edw-sidebar-collapsed") === "true";
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);

  const isMenuAvailable =
    activeMenu === "profile" ||
    navigation.some((item) => item.key === activeMenu);
  const visibleMenu = isMenuAvailable ? activeMenu : defaultMenu;
  const currentMenu = navigation.find((item) => item.key === visibleMenu);

  const handleMenuChange = (menu: string) => {
    if (menu !== "profile" && !navigation.some((item) => item.key === menu)) {
      return;
    }

    setProfileOpen(false);
    setNotificationOpen(false);

    const url = new URL(window.location.href);
    const currentState =
      window.history.state && typeof window.history.state === "object"
        ? window.history.state
        : {};

    window.history.replaceState(
      { ...currentState, dashboardMenu: activeMenu },
      "",
      url,
    );

    if (menu === "organizational-insights")
      url.searchParams.set("dashboard", menu);
    else url.searchParams.delete("dashboard");

    window.history.pushState({ dashboardMenu: menu }, "", url);
    setActiveMenu(menu);
  };

  const handleNotificationNavigate = (target: NotificationNavigationTarget) => {
    if (!navigation.some((item) => item.key === target.menu)) {
      return;
    }

    const url = new URL(window.location.href);
    if (target.menu === "signature-management") {
      if (target.tab) {
        url.searchParams.set("signatureTab", target.tab);
      } else {
        url.searchParams.delete("signatureTab");
      }
      if (target.requestId) {
        url.searchParams.set("signatureRequestId", target.requestId);
      } else {
        url.searchParams.delete("signatureRequestId");
      }
      window.history.replaceState(
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {},
        "",
        url,
      );
      window.dispatchEvent(
        new CustomEvent("edw:signature-navigation", {
          detail: { tab: target.tab, requestId: target.requestId },
        }),
      );
    } else if (target.menu === "approval-inbox" && target.requestId) {
      url.searchParams.set("approvalRequest", target.requestId);
      window.history.replaceState(
        window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {},
        "",
        url,
      );
    }

    handleMenuChange(target.menu);
  };

  const openProfile = () => {
    setActiveMenu("profile");
    setProfileOpen(false);
    setNotificationOpen(false);
    setSidebarOpen(false);
  };

  useEffect(() => {
    localStorage.setItem("edw-sidebar-collapsed", String(sidebarCollapsed));
  }, [sidebarCollapsed]);

  useEffect(() => {
    localStorage.setItem(menuStorageKey, visibleMenu);

    const currentState =
      window.history.state && typeof window.history.state === "object"
        ? window.history.state
        : {};

    window.history.replaceState(
      { ...currentState, dashboardMenu: visibleMenu },
      "",
      window.location.href,
    );
  }, [visibleMenu, menuStorageKey]);

  useEffect(() => {
    const syncDashboardNavigation = (event: PopStateEvent) => {
      setProfileOpen(false);
      setNotificationOpen(false);

      const stateMenu = (event.state as { dashboardMenu?: string } | null)
        ?.dashboardMenu;
      const queryMenu = new URLSearchParams(window.location.search).get(
        "dashboard",
      );
      const requestedMenu = stateMenu || queryMenu;
      if (requestedMenu === "profile") {
        setActiveMenu("profile");
        return;
      }
      if (
        requestedMenu &&
        navigation.some((item) => item.key === requestedMenu)
      ) {
        setActiveMenu(requestedMenu);
        return;
      }
      setActiveMenu(defaultMenu);
    };
    window.addEventListener("popstate", syncDashboardNavigation);
    return () =>
      window.removeEventListener("popstate", syncDashboardNavigation);
  }, [navigation, defaultMenu]);

  return (
    <div className="flex h-dvh overflow-hidden bg-slate-50 text-edw-navy">
      <DashboardSidebar
        user={dashboardUser}
        activeMenu={visibleMenu}
        sidebarOpen={sidebarOpen}
        sidebarCollapsed={sidebarCollapsed}
        onMenuChange={handleMenuChange}
        onClose={() => setSidebarOpen(false)}
        onToggleCollapse={() => setSidebarCollapsed((value) => !value)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <DashboardHeader
          user={dashboardUser}
          pageTitle={
            visibleMenu === "profile"
              ? "My Profile"
              : currentMenu?.label || workspaceConfig.workspace.title
          }
          profileOpen={profileOpen}
          notificationOpen={notificationOpen}
          onNotificationOpenChange={setNotificationOpen}
          allowedMenus={navigation.map((item) => item.key)}
          onNotificationNavigate={handleNotificationNavigate}
          onOpenSidebar={() => setSidebarOpen(true)}
          onToggleProfile={() => setProfileOpen((value) => !value)}
          onLogout={onLogout}
          onOpenProfile={openProfile}
        />

        <main className="flex-1 overflow-y-auto p-5 sm:p-8">
          {visibleMenu === "overview" ? (
            role === "SUPERADMIN" ? (
              <SuperAdminDashboard
                user={dashboardUser}
                onNavigate={handleMenuChange}
                allowedMenus={navigation.map((item) => item.key)}
              />
            ) : (
              <DashboardOverview
                user={dashboardUser}
                onNavigate={handleMenuChange}
              />
            )
          ) : visibleMenu === "department-dashboard" ? (
            <DepartmentHeadDashboard
              onNavigate={handleMenuChange}
              allowedMenus={navigation.map((item) => item.key)}
            />
          ) : visibleMenu === "document-control-dashboard" ? (
            <DocumentControlDashboard
              onNavigate={handleMenuChange}
              allowedMenus={navigation.map((item) => item.key)}
            />
          ) : visibleMenu === "management-dashboard" ? (
            <ManagementDashboard
              onNavigate={handleMenuChange}
              allowedMenus={navigation.map((item) => item.key)}
            />
          ) : visibleMenu === "registrations" ? (
            <RegistrationManagement />
          ) : visibleMenu === "users" ? (
            <UserManagement permissions={dashboardUser.permissions} />
          ) : visibleMenu === "roles" ? (
            <RolesManagement permissions={dashboardUser.permissions} />
          ) : visibleMenu === "departments" ? (
            <DepartmentManagement
              roles={dashboardUser.roles.map((userRole) => userRole.code)}
              permissions={dashboardUser.permissions}
            />
          ) : visibleMenu === "document-types" ? (
            <DocumentTypesManagement />
          ) : visibleMenu === "obsolete-documents" ? (
            <ObsoleteDocuments />
          ) : visibleMenu === "documents" ? (
            <DocumentWorkspace user={dashboardUser} activeMenu={visibleMenu} />
          ) : visibleMenu === "shared-documents" ? (
            <SharedWithMe user={dashboardUser} />
          ) : visibleMenu === "document-comparison" ? (
            <DocumentComparison user={dashboardUser} />
          ) : visibleMenu === "document-monitoring" ? (
            <DocumentMonitoring />
          ) : visibleMenu === "organizational-insights" ? (
            <OrganizationalInsights />
          ) : visibleMenu === "department-reports" ? (
            <DepartmentReports />
          ) : visibleMenu === "approval-inbox" ? (
            <ApprovalInbox
              actorName={dashboardUser.fullName}
              roles={dashboardUser.roles.map((role) => role.code)}
              permissions={dashboardUser.permissions}
            />
          ) : visibleMenu === "approval-history" ? (
            <ApprovalHistory />
          ) : visibleMenu === "signature-management" ? (
            <SignatureManagement user={dashboardUser} />
          ) : visibleMenu === "review-requests" ||
            visibleMenu === "review-requests-dc" ? (
            <ReviewRequests />
          ) : visibleMenu === "master-workflow" ? (
            <MasterWorkflow />
          ) : visibleMenu === "watermark-management" ? (
            <WatermarkManagement permissions={dashboardUser.permissions} />
          ) : visibleMenu === "audit" ? (
            <AuditLog />
          ) : visibleMenu === "settings" ? (
            <SystemSettings />
          ) : visibleMenu === "profile" ? (
            <UserProfile user={dashboardUser} onUserUpdate={onUserUpdate} />
          ) : (
            <div className="mx-auto max-w-7xl rounded-2xl border border-slate-200 bg-white p-8">
              <p className="text-sm font-semibold text-edw-teal">
                {workspaceConfig.workspace.title}
              </p>

              <h1 className="mt-2 text-2xl font-bold text-edw-navy">
                {currentMenu?.label || "Workspace"}
              </h1>

              <p className="mt-3 text-sm text-slate-500">
                {workspaceConfig.workspace.description}
              </p>

              <p className="mt-2 text-sm text-slate-500">
                Modul ini akan kita implementasikan pada tahap pengembangan
                berikutnya.
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
