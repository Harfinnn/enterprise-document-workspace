
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  PERMISSIONS_KEY,
  ANY_PERMISSIONS_KEY,
} from "../decorators/permissions.decorator.js";
import type {
  AuthenticatedUser,
} from "../decorators/current-user.decorator.js";
import { PermissionService } from "../../authorization/services/permission.service.js";

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionService: PermissionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermissions =
      this.reflector.getAllAndOverride<string[]>(
        PERMISSIONS_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? [];

    const anyPermissions =
      this.reflector.getAllAndOverride<string[]>(
        ANY_PERMISSIONS_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? [];

    if (
      requiredPermissions.length === 0 &&
      anyPermissions.length === 0
    ) {
      return true;
    }

    const request = context.switchToHttp().getRequest<{
      user?: AuthenticatedUser;
    }>();

    const user = request.user;

    if (!user) {
      throw new ForbiddenException(
        "Informasi pengguna tidak tersedia.",
      );
    }

    // Semua permission wajib dimiliki (AND).
    if (requiredPermissions.length > 0) {
      const hasAll =
        await this.permissionService.hasAllPermissions(
          user.id,
          requiredPermissions,
        );

      if (!hasAll) {
        throw new ForbiddenException(
          "Anda tidak memiliki permission untuk melakukan tindakan ini.",
        );
      }
    }

    // Minimal satu permission harus dimiliki (OR).
    if (anyPermissions.length > 0) {
      const permissionChecks = await Promise.all(
        anyPermissions.map((permission) =>
          this.permissionService.hasAllPermissions(
            user.id,
            [permission],
          ),
        ),
      );

      if (!permissionChecks.some(Boolean)) {
        throw new ForbiddenException(
          "Anda tidak memiliki permission untuk melakukan tindakan ini.",
        );
      }
    }

    return true;
  }
}
