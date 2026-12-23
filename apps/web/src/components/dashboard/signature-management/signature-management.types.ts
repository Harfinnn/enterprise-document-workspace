import type { LucideIcon } from "lucide-react";

import type { DashboardUser } from "../dashboard.types";
import type { SignatureManagementTab } from "./signature.types";

export interface SignatureManagementTabConfig {
  key: SignatureManagementTab;
  label: string;
  description: string;
  permission: string;
  icon: LucideIcon;
}

export interface SignatureManagementProps {
  user: DashboardUser;
}

export interface SignatureManagementState {
  activeTab: SignatureManagementTab;
  loading: boolean;
  error: string | null;
}
