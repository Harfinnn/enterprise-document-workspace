import { useCallback, useEffect, useState } from "react";

import {
  NotificationsService,
  isApprovalNotificationType,
  isSignatureNotificationType,
} from "../../services/notifications/notifications.service";
import {
  APPROVAL_NOTIFICATIONS_UPDATED_EVENT,
  SIGNATURE_NOTIFICATIONS_UPDATED_EVENT,
  notificationSocketManager,
} from "../../services/notifications/notification-socket";
import { X, PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { getNavigationForUser } from "./dashboard.navigation";
import type { DashboardUser, NavigationItem } from "./dashboard.types";

interface DashboardSidebarProps {
  user: DashboardUser;
  activeMenu: string;
  sidebarOpen: boolean;
  sidebarCollapsed: boolean;
  onMenuChange: (menu: string) => void;
  onClose: () => void;
  onToggleCollapse: () => void;
}

interface NavigationGroup {
  label: string;
  keys: string[];
}

const navigationGroups: NavigationGroup[] = [
  {
    label: "Executive Dashboard",
    keys: ["management-dashboard"],
  },
  {
    label: "Workspace",
    keys: [
      "department-dashboard",
      "overview",
      "document-control-dashboard",
      "documents",
    ],
  },
  {
    label: "Administration",
    keys: [
      "registrations",
      "users",
      "roles",
      "departments",
      "audit",
      "settings",
    ],
  },
  {
    label: "Document Governance",
    keys: [
      "master-workflow",
      "document-types",
      "watermark-management",
      "document-comparison",
      "approval-inbox",
      "approval-history",
      "review-requests-dc",
      "obsolete-documents",
    ],
  },
  {
    label: "Signature",
    keys: ["signature-management"],
  },
  {
    label: "Executive Insights",
    keys: [
      "organizational-insights",
      "document-monitoring",
    ],
  },
  {
    label: "Department",
    keys: ["review-requests", "team-documents", "department-reports"],
  },
  {
    label: "Personal Documents",
    keys: ["shared-documents", "recent-documents", "favorites"],
  },
];

export default function DashboardSidebar({
  user,
  activeMenu,
  sidebarOpen,
  sidebarCollapsed,
  onMenuChange,
  onClose,
  onToggleCollapse,
}: DashboardSidebarProps) {
  const navigation = getNavigationForUser(
    user.roles.map((role) => role.code),
    user.permissions,
  );

  const [approvalUnreadCount, setApprovalUnreadCount] = useState(0);
  const [signatureUnreadCount, setSignatureUnreadCount] = useState(0);

  const fetchApprovalUnreadCount = useCallback(async (): Promise<
    number | null
  > => {
    try {
      return await NotificationsService.getApprovalUnreadCount();
    } catch (error) {
      console.error("Failed to load approval unread count:", error);

      return null;
    }
  }, []);

  const fetchSignatureUnreadCount = useCallback(async (): Promise<
    number | null
  > => {
    try {
      return await NotificationsService.getSignatureUnreadCount();
    } catch (error) {
      console.error("Failed to load signature unread count:", error);

      return null;
    }
  }, []);

  useEffect(() => {
    let isMounted = true;

    const updateApprovalCount = () => {
      void fetchApprovalUnreadCount().then((count) => {
        if (isMounted && count !== null) {
          setApprovalUnreadCount(count);
        }
      });
    };

    const updateSignatureCount = () => {
      void fetchSignatureUnreadCount().then((count) => {
        if (isMounted && count !== null) {
          setSignatureUnreadCount(count);
        }
      });
    };

    const updateAllCounts = () => {
      updateApprovalCount();
      updateSignatureCount();
    };

    // Ambil jumlah awal secara asynchronous
    updateAllCounts();

    // Sinkronisasi ketika NotificationCenter mengubah status baca
    window.addEventListener(
      APPROVAL_NOTIFICATIONS_UPDATED_EVENT,
      updateApprovalCount,
    );
    window.addEventListener(
      SIGNATURE_NOTIFICATIONS_UPDATED_EVENT,
      updateSignatureCount,
    );

    const unsubscribeSocket = notificationSocketManager.subscribe({
      onConnect: updateAllCounts,
      onNotification: (notification) => {
        if (isApprovalNotificationType(notification.type)) {
          updateApprovalCount();
        }
        if (isSignatureNotificationType(notification.type)) {
          updateSignatureCount();
        }
      },
    });

    return () => {
      isMounted = false;

      window.removeEventListener(
        APPROVAL_NOTIFICATIONS_UPDATED_EVENT,
        updateApprovalCount,
      );
      window.removeEventListener(
        SIGNATURE_NOTIFICATIONS_UPDATED_EVENT,
        updateSignatureCount,
      );

      unsubscribeSocket();
    };
  }, [fetchApprovalUnreadCount, fetchSignatureUnreadCount]);

  const groupedNavigation = navigationGroups
    .map((group) => ({
      ...group,
      items: group.keys
        .map((key) => navigation.find((item) => item.key === key))
        .filter((item): item is NavigationItem => Boolean(item)),
    }))
    .filter((group) => group.items.length > 0);

  // Tutup sidebar mobile dengan tombol Escape
  useEffect(() => {
    if (!sidebarOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [sidebarOpen, onClose]);

  const renderNavigationItem = (item: NavigationItem) => {
    const Icon = item.icon;
    const active = activeMenu === item.key;

    return (
      <button
        key={item.key}
        type="button"
        onClick={() => {
          onMenuChange(item.key);
          onClose();
        }}
        aria-current={active ? "page" : undefined}
        title={sidebarCollapsed ? item.label : undefined}
        className={`group relative flex w-full items-center rounded-xl py-2.5 text-sm outline-none transition-all duration-200 focus-visible:ring-2 focus-visible:ring-edw-cyan/70 ${
          sidebarCollapsed ? "lg:justify-center lg:px-2" : "gap-3 px-3"
        } ${
          active
            ? "bg-edw-teal font-semibold text-white shadow-md shadow-black/20"
            : "text-slate-300 hover:bg-white/5 hover:text-white"
        }`}
      >
        {/* Indikator aktif */}
        <span
          aria-hidden="true"
          className={`absolute -left-4 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-edw-cyan transition-all duration-200 ${
            active ? "opacity-100" : "opacity-0"
          } ${sidebarCollapsed ? "lg:-left-2" : ""}`}
        />

        <Icon
          size={19}
          className={`shrink-0 transition-transform duration-200 ${
            active ? "" : "group-hover:scale-110"
          }`}
        />

        <span className={sidebarCollapsed ? "truncate lg:hidden" : "truncate"}>
          {item.label}
        </span>

        {item.key === "approval-inbox" && approvalUnreadCount > 0 && (
          <span
            className={`ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold leading-none text-white shadow-sm ${
              sidebarCollapsed
                ? "lg:absolute lg:right-0 lg:top-0 lg:ml-0 lg:-translate-y-1/3 lg:translate-x-1/3"
                : ""
            }`}
            aria-label={`${approvalUnreadCount} notifikasi approval belum dibaca`}
          >
            {approvalUnreadCount > 99 ? "99+" : approvalUnreadCount}
          </span>
        )}

        {item.key === "signature-management" && signatureUnreadCount > 0 && (
          <span
            className={`ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1.5 text-[10px] font-bold leading-none text-white shadow-sm ${
              sidebarCollapsed
                ? "lg:absolute lg:right-0 lg:top-0 lg:ml-0 lg:-translate-y-1/3 lg:translate-x-1/3"
                : ""
            }`}
            aria-label={`${signatureUnreadCount} notifikasi signature belum dibaca`}
          >
            {signatureUnreadCount > 99 ? "99+" : signatureUnreadCount}
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      {/* Mobile Overlay */}
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          onClick={onClose}
          className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[2px] lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        aria-label="Sidebar navigation"
        className={`fixed inset-y-0 left-0 z-40 flex shrink-0 flex-col overflow-hidden bg-edw-navy text-white transition-all duration-300 ease-in-out lg:relative ${
          sidebarCollapsed ? "w-72 lg:w-20" : "w-72"
        } ${
          sidebarOpen
            ? "translate-x-0 shadow-2xl shadow-black/40 lg:shadow-none"
            : "-translate-x-full lg:translate-x-0"
        }`}
      >
        {/* Subtle Three.js Backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -left-16 z-0 h-60 w-60 rounded-full bg-edw-teal/20 blur-3xl"
        />
        {/* Branding */}
        <div
          className={`flex h-20 shrink-0 items-center border-b border-white/10 ${
            sidebarCollapsed
              ? "justify-between px-6 lg:justify-center lg:px-2"
              : "justify-between px-6"
          }`}
        >
          {/* Disembunyikan di desktop saat collapsed */}
          <div className={sidebarCollapsed ? "lg:hidden" : ""}>
            <img
              src="/images/ByALKINDO.svg"
              alt="EDW - Enterprise Document Workspace"
              className="h-auto w-35 max-w-full object-contain"
            />
          </div>

          {/* Collapse Toggle Desktop */}
          <button
            type="button"
            onClick={onToggleCollapse}
            className="group relative hidden h-8 w-8 items-center justify-center rounded-lg text-slate-400 outline-none transition hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-edw-cyan/70 lg:flex"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={
              sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            aria-expanded={!sidebarCollapsed}
          >
            {/* Ikon "Close": tampil saat sidebar terbuka */}
            <PanelLeftClose
              size={19}
              aria-hidden="true"
              className={`absolute transition-all duration-300 ease-in-out ${
                sidebarCollapsed
                  ? "scale-75 -rotate-90 opacity-0"
                  : "scale-100 rotate-0 opacity-100 group-hover:-translate-x-0.5"
              }`}
            />

            {/* Ikon "Open": tampil saat sidebar collapsed */}
            <PanelLeftOpen
              size={19}
              aria-hidden="true"
              className={`absolute transition-all duration-300 ease-in-out ${
                sidebarCollapsed
                  ? "scale-100 rotate-0 opacity-100 group-hover:translate-x-0.5"
                  : "scale-75 rotate-90 opacity-0"
              }`}
            />
          </button>

          {/* Close Mobile */}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 outline-none transition hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-edw-cyan/70 lg:hidden"
            aria-label="Close menu"
          >
            <X size={21} />
          </button>
        </div>

        {/* Navigation */}
        <nav
          aria-label="Main navigation"
          className={`flex-1 overflow-y-auto overflow-x-hidden py-5 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.15)_transparent] ${
            sidebarCollapsed ? "px-4 lg:px-2" : "px-4"
          }`}
        >
          <div className="space-y-5">
            {groupedNavigation.map((group, index) => (
              <section key={group.label} aria-label={group.label}>
                {/* Label grup (expanded) */}
                <p
                  className={`mb-2 px-3 text-[10px] font-semibold uppercase tracking-widest text-slate-500 ${
                    sidebarCollapsed ? "lg:hidden" : ""
                  }`}
                >
                  {group.label}
                </p>

                {/* Pemisah grup (collapsed desktop) */}
                {index > 0 && (
                  <div
                    aria-hidden="true"
                    className={`mx-2 mb-3 hidden h-px bg-white/10 ${
                      sidebarCollapsed ? "lg:block" : ""
                    }`}
                  />
                )}

                <div className="space-y-1">
                  {group.items.map(renderNavigationItem)}
                </div>
              </section>
            ))}
          </div>
        </nav>
      </aside>
    </>
  );
}
