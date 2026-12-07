import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

export const RECOVERY_PERMISSION_BUNDLE = [
  'role.read',
  'permission.read',
  'role.permission.assign',
] as const;

export type AuthorizationProjection =
  | {
      kind: 'ROLE_PERMISSIONS_REPLACED';
      roleId: string;
      permissionCodes: readonly string[];
    }
  | {
      kind: 'USER_ROLES_REPLACED';
      userId: string;
      roleIds: readonly string[];
    }
  | {
      kind: 'USER_STATUS_CHANGED';
      userId: string;
      isActive: boolean;
    }
  | {
      kind: 'ROLE_DELETED';
      roleId: string;
    };

export interface RecoveryPrincipalProjection {
  currentPrincipalIds: string[];
  projectedPrincipalIds: string[];
  actorIsPrincipalBefore: boolean;
  actorIsPrincipalAfter: boolean;
}

@Injectable()
export class AntiLockoutService {
  async project(
    tx: Prisma.TransactionClient,
    projection: AuthorizationProjection,
    actorUserId: string,
  ): Promise<RecoveryPrincipalProjection> {
    const userWhere =
      projection.kind === 'USER_STATUS_CHANGED'
        ? { OR: [{ isActive: true }, { id: projection.userId }] }
        : { isActive: true };

    const [users, roles] = await Promise.all([
      tx.user.findMany({
        where: userWhere,
        select: {
          id: true,
          isActive: true,
          userRoles: { select: { roleId: true } },
        },
      }),
      tx.role.findMany({
        select: {
          id: true,
          rolePermissions: {
            select: { permission: { select: { code: true } } },
          },
        },
      }),
    ]);

    const permissionsByRole = new Map(
      roles.map((role) => [
        role.id,
        role.rolePermissions.map(({ permission }) => permission.code),
      ]),
    );
    const currentPrincipalIds: string[] = [];
    const projectedPrincipalIds: string[] = [];

    for (const user of users) {
      const currentRoleIds = user.userRoles.map(({ roleId }) => roleId);
      const projectedRoleIds =
        projection.kind === 'USER_ROLES_REPLACED' &&
        projection.userId === user.id
          ? [...projection.roleIds]
          : currentRoleIds;
      const activeAfter =
        projection.kind === 'USER_STATUS_CHANGED' &&
        projection.userId === user.id
          ? projection.isActive
          : user.isActive;

      const currentPermissions = this.resolvePermissions(
        currentRoleIds,
        permissionsByRole,
      );
      if (user.isActive && this.hasRecoveryBundle(currentPermissions)) {
        currentPrincipalIds.push(user.id);
      }

      const projectedPermissions = this.resolveProjectedPermissions(
        projectedRoleIds,
        permissionsByRole,
        projection,
      );
      if (activeAfter && this.hasRecoveryBundle(projectedPermissions)) {
        projectedPrincipalIds.push(user.id);
      }
    }

    return {
      currentPrincipalIds,
      projectedPrincipalIds,
      actorIsPrincipalBefore: currentPrincipalIds.includes(actorUserId),
      actorIsPrincipalAfter: projectedPrincipalIds.includes(actorUserId),
    };
  }

  async countActiveRecoveryPrincipals(
    tx: Prisma.TransactionClient,
  ): Promise<number> {
    const users = await tx.user.findMany({
      where: { isActive: true },
      select: {
        id: true,
        userRoles: {
          select: {
            role: {
              select: {
                rolePermissions: {
                  select: { permission: { select: { code: true } } },
                },
              },
            },
          },
        },
      },
    });

    return users.filter((user) => {
      const permissions = new Set(
        user.userRoles.flatMap(({ role }) =>
          role.rolePermissions.map(({ permission }) => permission.code),
        ),
      );
      return RECOVERY_PERMISSION_BUNDLE.every((permission) =>
        permissions.has(permission),
      );
    }).length;
  }

  private resolvePermissions(
    roleIds: readonly string[],
    permissionsByRole: Map<string, string[]>,
  ): Set<string> {
    return new Set(
      roleIds.flatMap((roleId) => permissionsByRole.get(roleId) ?? []),
    );
  }

  private resolveProjectedPermissions(
    roleIds: readonly string[],
    permissionsByRole: Map<string, string[]>,
    projection: AuthorizationProjection,
  ): Set<string> {
    return new Set(
      roleIds.flatMap((roleId) => {
        if (
          projection.kind === 'ROLE_DELETED' &&
          projection.roleId === roleId
        ) {
          return [];
        }
        if (
          projection.kind === 'ROLE_PERMISSIONS_REPLACED' &&
          projection.roleId === roleId
        ) {
          return [...projection.permissionCodes];
        }
        return permissionsByRole.get(roleId) ?? [];
      }),
    );
  }

  private hasRecoveryBundle(permissions: Set<string>): boolean {
    return RECOVERY_PERMISSION_BUNDLE.every((permission) =>
      permissions.has(permission),
    );
  }
}
