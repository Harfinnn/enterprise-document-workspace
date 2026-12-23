export const SUPERADMIN_ROLE_CODE = 'SUPERADMIN' as const;
export const LEGACY_SUPERADMIN_ROLE_CODE = 'IT_SUPERADMIN' as const;
export const SUPERADMIN_ROLE_CODE_ALIASES = [
  SUPERADMIN_ROLE_CODE,
  LEGACY_SUPERADMIN_ROLE_CODE,
] as const;

export function normalizeRoleCode(code: string): string {
  return code === LEGACY_SUPERADMIN_ROLE_CODE
    ? SUPERADMIN_ROLE_CODE
    : code;
}

export function isSuperadminRoleCode(code: string): boolean {
  return normalizeRoleCode(code) === SUPERADMIN_ROLE_CODE;
}
