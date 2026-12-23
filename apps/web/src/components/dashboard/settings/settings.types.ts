
export type SettingCategory =
  | "GENERAL"
  | "DOCUMENT"
  | "VERSION_CONTROL"
  | "SECURITY"
  | "NOTIFICATION";

export type SettingValue = string | number | boolean | null;

export interface SystemSetting {
  id: string;
  key: string;
  category: SettingCategory;
  value: SettingValue;
  description: string | null;
  isSensitive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateSettingItem {
  key: string;
  value: SettingValue;
}

export interface UpdateSettingsPayload {
  settings: UpdateSettingItem[];
}
