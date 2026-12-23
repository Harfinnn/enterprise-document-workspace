
export type SettingCategory =
  | 'GENERAL'
  | 'DOCUMENT'
  | 'VERSION_CONTROL'
  | 'SECURITY'
  | 'NOTIFICATION';

export interface SettingDefinition {
  key: string;
  category: SettingCategory;
  defaultValue: unknown;
  description: string;
  isSensitive?: boolean;
}

export const SETTING_REGISTRY: readonly SettingDefinition[] = [
  {
    key: 'app.name',
    category: 'GENERAL',
    defaultValue: 'Enterprise Document Workspace',
    description: 'Nama aplikasi EDW.',
  },
  {
    key: 'app.timezone',
    category: 'GENERAL',
    defaultValue: 'Asia/Jakarta',
    description: 'Zona waktu default aplikasi.',
  },
  {
    key: 'app.company_name',
    category: 'GENERAL',
    defaultValue: '',
    description: 'Nama organisasi atau perusahaan.',
  },
  {
    key: 'document.max_file_size_mb',
    category: 'DOCUMENT',
    defaultValue: 25,
    description: 'Batas ukuran file dokumen dalam MB.',
  },
  {
    key: 'document.versioning_enabled',
    category: 'VERSION_CONTROL',
    defaultValue: true,
    description: 'Mengaktifkan pengelolaan versi dokumen.',
  },
  {
    key: 'security.session_timeout_minutes',
    category: 'SECURITY',
    defaultValue: 30,
    description: 'Durasi sesi pengguna dalam menit.',
  },
  {
    key: 'notification.approval_enabled',
    category: 'NOTIFICATION',
    defaultValue: true,
    description: 'Mengaktifkan notifikasi proses approval.',
  },
] as const;
