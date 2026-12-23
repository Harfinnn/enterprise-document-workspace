
import { SetMetadata } from "@nestjs/common";

export const PERMISSIONS_KEY = "edw:required-permissions";
export const ANY_PERMISSIONS_KEY = "edw:any-required-permissions";

export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);

export const RequireAnyPermissions = (...permissions: string[]) =>
  SetMetadata(ANY_PERMISSIONS_KEY, permissions);
