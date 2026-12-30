import { useEffect, useRef } from "react";

import {
  LogOut,
  Menu,
  ChevronDown,
  UserRound,
  ShieldCheck,
} from "lucide-react";

import type { DashboardUser, WorkspaceRole } from "./dashboard.types";

import { UserProfileService } from "../dashboard/user-profile/UserProfile.service";

import { getWorkspaceConfig } from "./dashboard.workspace";
import { normalizeRoleCode } from "./role-code";

import NotificationCenter from "./notifications/NotificationCenter";
import type { NotificationNavigationTarget } from "./notifications/notification-navigation";

import HeaderWave3D from "../ui/HeaderWave3D";

interface DashboardHeaderProps {
  user: DashboardUser;
  pageTitle: string;
  profileOpen: boolean;
  notificationOpen: boolean;
  onNotificationOpenChange: (open: boolean) => void;
  allowedMenus?: readonly string[];
  onNotificationNavigate?: (target: NotificationNavigationTarget) => void;
  onOpenSidebar: () => void;
  onToggleProfile: () => void;
  onLogout: () => void;
  onOpenProfile: () => void;
}

const rolePriority: WorkspaceRole[] = [
  "SUPERADMIN",
  "DOCUMENT_CONTROL",
  "MANAGEMENT",
  "DEPARTMENT_HEAD",
  "USER",
];

const roleLabels: Record<WorkspaceRole, string> = {
  SUPERADMIN: "Super Administrator",
  DOCUMENT_CONTROL: "Document Control",
  MANAGEMENT: "Management",
  DEPARTMENT_HEAD: "Department Head",
  USER: "Employee",
};

function getPrimaryRole(user: DashboardUser): WorkspaceRole {
  return (
    rolePriority.find((role) =>
      user.roles.some((userRole) => normalizeRoleCode(userRole.code) === role),
    ) ?? "USER"
  );
}

export default function DashboardHeader({
  user,
  pageTitle,
  profileOpen,
  notificationOpen,
  onNotificationOpenChange,
  allowedMenus = [],
  onNotificationNavigate,
  onOpenSidebar,
  onToggleProfile,
  onLogout,
  onOpenProfile,
}: DashboardHeaderProps) {
  const role = getPrimaryRole(user);
  const workspaceConfig = getWorkspaceConfig(role);
  const profileRef = useRef<HTMLDivElement>(null);

  const initials = user.fullName
    .split(" ")
    .slice(0, 2)
    .map((name) => name[0])
    .join("")
    .toUpperCase();

  const profilePhotoUrl = UserProfileService.getProfilePhotoUrl(
    user.profileImageUrl ?? null,
  );

  useEffect(() => {
    if (!profileOpen) return;

    const handleOutsideClick = (event: PointerEvent) => {
      const target = event.target;

      if (
        target instanceof Node &&
        profileRef.current &&
        !profileRef.current.contains(target)
      ) {
        onToggleProfile();
      }
    };

    document.addEventListener("pointerdown", handleOutsideClick);

    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
    };
  }, [profileOpen, onToggleProfile]);

  return (
    <header className="relative z-30 flex h-20 shrink-0 items-center justify-between border-b border-slate-200/80 bg-white px-5 sm:px-8">

      <HeaderWave3D />

      {/* Page Information */}
      <div className="relative z-10 flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={onOpenSidebar}
          className="rounded-xl p-2 text-slate-600 transition-all duration-200 hover:bg-slate-100 active:scale-95 lg:hidden"
          aria-label="Open menu"
        >
          <Menu size={22} />
        </button>

        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-slate-400">
            EDW / {workspaceConfig.workspace.title}
          </p>

          <h2 className="truncate text-lg font-bold text-edw-navy">
            {pageTitle}
          </h2>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <NotificationCenter
          isOpen={notificationOpen}
          allowedMenus={allowedMenus}
          permissions={user.permissions}
          onNavigate={onNotificationNavigate}
          onOpenChange={(open) => {
            onNotificationOpenChange(open);

            if (open && profileOpen) {
              onToggleProfile();
            }
          }}
        />
        {/* Profile Dropdown */}
        <div ref={profileRef} className="relative">
          {/* Profile Trigger */}
          <button
            type="button"
            onClick={() => {
              if (!profileOpen && notificationOpen) {
                onNotificationOpenChange(false);
              }

              onToggleProfile();
            }}
            aria-expanded={profileOpen}
            aria-haspopup="menu"
            className={`group flex items-center gap-3 rounded-xl p-2 transition-all duration-200 ${
              profileOpen ? "bg-slate-50" : "hover:bg-slate-50"
            }`}
          >
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold text-edw-navy transition-colors group-hover:text-edw-teal">
                {user.fullName}
              </p>

              <p className="mt-0.5 text-xs text-slate-400">
                {roleLabels[role]}
              </p>
            </div>

            {/* Avatar */}
            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-gradient-to-br from-edw-teal to-[#087D83] text-sm font-bold text-white shadow-sm ring-2 ring-white transition-all duration-200 group-hover:shadow-md group-hover:ring-edw-teal/20">
              {profilePhotoUrl ? (
                <img
                  src={profilePhotoUrl}
                  alt="Profile"
                  className="h-full w-full object-cover"
                />
              ) : (
                initials
              )}
            </div>

            <ChevronDown
              size={16}
              className={`text-slate-400 transition-transform duration-300 ${
                profileOpen ? "rotate-180" : "rotate-0"
              }`}
            />
          </button>

          {/* Dropdown Panel */}
          <div
            role="menu"
            aria-hidden={!profileOpen}
            className={`absolute right-0 top-[calc(100%+12px)] w-[290px] origin-top-right rounded-2xl border border-slate-200/80 bg-white p-2 shadow-[0_12px_40px_rgba(15,23,42,0.12)] transition-all duration-200 ease-out ${
              profileOpen
                ? "visible translate-y-0 scale-100 opacity-100"
                : "invisible pointer-events-none translate-y-2 scale-95 opacity-0"
            }`}
          >
            {/* Profile Information */}
            <div className="rounded-xl bg-slate-50/80 p-4">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-edw-teal to-[#087D83] text-base font-bold text-white shadow-sm">
                  {initials}
                </div>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-edw-navy">
                    {user.fullName}
                  </p>

                  <p className="mt-1 break-all text-xs text-slate-500">
                    {user.email}
                  </p>
                </div>
              </div>

              {/* Role Badge */}
              <div className="mt-4 flex items-center gap-2 border-t border-slate-200/80 pt-3">
                <ShieldCheck size={15} className="shrink-0 text-edw-teal" />

                <span className="truncate text-xs font-semibold text-edw-teal">
                  {roleLabels[role]}
                </span>
              </div>

              <p className="mt-2 text-[11px] font-medium text-slate-400">
                {workspaceConfig.workspace.title}
              </p>
            </div>

            {/* Menu Actions */}
            <div className="space-y-1 p-1 pt-2">
              <button
                type="button"
                role="menuitem"
                onClick={onOpenProfile}
                className="group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-slate-600 transition-all duration-200 hover:bg-teal-50 hover:text-edw-teal active:scale-[0.98]"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-slate-500 transition-colors duration-200 group-hover:bg-white group-hover:text-edw-teal">
                  <UserRound size={18} />
                </div>

                <div className="flex-1">
                  <p>My Profile</p>
                  <p className="mt-0.5 text-[11px] font-normal text-slate-400">
                    Manage your personal information
                  </p>
                </div>
              </button>

              <div className="my-1 border-t border-slate-100" />

              <button
                type="button"
                role="menuitem"
                onClick={onLogout}
                className="group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-red-500 transition-all duration-200 hover:bg-red-50 active:scale-[0.98]"
              >
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-50 text-red-500 transition-colors duration-200 group-hover:bg-white">
                  <LogOut size={18} />
                </div>

                <div className="flex-1">
                  <p>Sign Out</p>
                  <p className="mt-0.5 text-[11px] font-normal text-red-400">
                    Safely sign out from your account
                  </p>
                </div>
              </button>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
