import { AntiLockoutService } from '../src/authorization/services/anti-lockout.service.js';
import { ConflictException } from '@nestjs/common';
import { AccessControlService } from '../src/access-control/access-control.service.js';
import { UsersService } from '../src/users/users.service.js';

const bundle = ['role.read', 'permission.read', 'role.permission.assign'];

function txFor(
  users: Array<{
    id: string;
    isActive: boolean;
    roleIds: string[];
  }>,
  roles: Record<string, string[]>,
) {
  return {
    user: {
      findMany: vi.fn(async ({ where }: any) =>
        users
          .filter((user) =>
            where?.OR
              ? user.isActive ||
                where.OR.some((clause: any) => clause.id === user.id)
              : where?.isActive === true
                ? user.isActive
                : true,
          )
          .map((user) => ({
            id: user.id,
            isActive: user.isActive,
            userRoles: user.roleIds.map((roleId) => ({ roleId })),
          })),
      ),
    },
    role: {
      findMany: vi.fn(async () =>
        Object.entries(roles).map(([id, permissions]) => ({
          id,
          rolePermissions: permissions.map((code) => ({
            permission: { code },
          })),
        })),
      ),
    },
  } as any;
}

describe('AntiLockoutService', () => {
  const service = new AntiLockoutService();

  it('rejects removing the recovery bundle from the only active administrator', async () => {
    const tx = txFor(
      [{ id: 'admin-1', isActive: true, roleIds: ['admin-role'] }],
      {
        'admin-role': bundle,
      },
    );

    const state = await service.project(
      tx,
      {
        kind: 'ROLE_PERMISSIONS_REPLACED',
        roleId: 'admin-role',
        permissionCodes: [],
      },
      'admin-1',
    );

    expect(state.currentPrincipalIds).toEqual(['admin-1']);
    expect(state.projectedPrincipalIds).toEqual([]);
    expect(state.actorIsPrincipalAfter).toBe(false);
  });

  it('keeps the only administrator RolePermission mapping unchanged on denial', async () => {
    const deleteMany = vi.fn();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      role: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'admin-role',
          code: 'CUSTOM_ACCESS_ADMIN',
          name: 'Access Admin',
        }),
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'admin-role',
            rolePermissions: bundle.map((code) => ({ permission: { code } })),
          },
        ]),
      },
      permission: { findMany: vi.fn().mockResolvedValue([]) },
      rolePermission: {
        findMany: vi
          .fn()
          .mockResolvedValue(bundle.map((code) => ({ permission: { code } }))),
        deleteMany,
        createMany: vi.fn(),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'admin-1',
            isActive: true,
            userRoles: [{ roleId: 'admin-role' }],
          },
        ]),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (callback: any) => callback(tx)),
    };
    const audit = {
      logInTransaction: vi.fn(),
      logOrThrow: vi.fn().mockResolvedValue(undefined),
    };
    const accessControl = new AccessControlService(
      prisma as any,
      audit as any,
      service,
    );

    await expect(
      accessControl.assignRolePermissions('admin-role', [], 'admin-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(audit.logOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ROLE_PERMISSIONS_UPDATE_DENIED_ANTI_LOCKOUT',
      }),
    );
  });

  it('unions recovery permissions from all roles on the same user', async () => {
    const tx = txFor(
      [
        {
          id: 'admin-1',
          isActive: true,
          roleIds: ['role-read', 'permission-admin'],
        },
      ],
      {
        'role-read': bundle,
        'permission-admin': ['permission.read', 'role.permission.assign'],
      },
    );

    const state = await service.project(
      tx,
      {
        kind: 'ROLE_PERMISSIONS_REPLACED',
        roleId: 'permission-admin',
        permissionCodes: [],
      },
      'admin-1',
    );

    expect(state.currentPrincipalIds).toEqual(['admin-1']);
    expect(state.projectedPrincipalIds).toEqual(['admin-1']);
  });

  it('does not count inactive users as recovery administrators', async () => {
    const tx = txFor(
      [{ id: 'inactive-admin', isActive: false, roleIds: ['admin-role'] }],
      {
        'admin-role': bundle,
      },
    );

    const state = await service.project(
      tx,
      {
        kind: 'ROLE_PERMISSIONS_REPLACED',
        roleId: 'admin-role',
        permissionCodes: [],
      },
      'inactive-admin',
    );

    expect(state.currentPrincipalIds).toEqual([]);
    expect(state.projectedPrincipalIds).toEqual([]);
  });

  it('counts two distinct users with the recovery bundle as two principals', async () => {
    const tx = txFor(
      [
        { id: 'admin-1', isActive: true, roleIds: ['admin-role'] },
        { id: 'admin-2', isActive: true, roleIds: ['admin-role'] },
      ],
      { 'admin-role': bundle },
    );

    const state = await service.project(
      tx,
      {
        kind: 'ROLE_PERMISSIONS_REPLACED',
        roleId: 'admin-role',
        permissionCodes: bundle,
      },
      'admin-1',
    );

    expect(state.currentPrincipalIds).toEqual(['admin-1', 'admin-2']);
    expect(state.projectedPrincipalIds).toHaveLength(2);
  });

  it('projects a role removal and refuses to deactivate the last active principal', async () => {
    const tx = txFor(
      [{ id: 'admin-1', isActive: true, roleIds: ['admin-role'] }],
      {
        'admin-role': bundle,
      },
    );

    const roleChange = await service.project(
      tx,
      { kind: 'USER_ROLES_REPLACED', userId: 'admin-1', roleIds: [] },
      'admin-1',
    );
    const statusChange = await service.project(
      tx,
      { kind: 'USER_STATUS_CHANGED', userId: 'admin-1', isActive: false },
      'admin-1',
    );

    expect(roleChange.projectedPrincipalIds).toEqual([]);
    expect(statusChange.projectedPrincipalIds).toEqual([]);
  });

  it('rejects replacing the last principal user role before writing UserRole rows', async () => {
    const deleteMany = vi.fn();
    const createMany = vi.fn();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'admin-1',
          userRoles: [
            { roleId: 'admin-role', role: { code: 'CUSTOM_ACCESS_ADMIN' } },
          ],
        }),
        findMany: vi
          .fn()
          .mockResolvedValue([
            {
              id: 'admin-1',
              isActive: true,
              userRoles: [{ roleId: 'admin-role' }],
            },
          ]),
      },
      role: {
        findMany: vi.fn(async ({ select }: any) =>
          select?.rolePermissions
            ? [
                {
                  id: 'admin-role',
                  rolePermissions: bundle.map((code) => ({
                    permission: { code },
                  })),
                },
                { id: 'ordinary-role', rolePermissions: [] },
              ]
            : [{ id: 'ordinary-role', code: 'USER' }],
        ),
      },
      userRole: { deleteMany, createMany },
    };
    const prisma = {
      $transaction: vi.fn(async (callback: any) => callback(tx)),
    };
    const audit = {
      logInTransaction: vi.fn(),
      logOrThrow: vi.fn().mockResolvedValue(undefined),
    };
    const users = new UsersService(
      prisma as any,
      audit as any,
      {} as any,
      {} as any,
      service,
    );

    await expect(
      users.updateRoles('admin-1', { roleIds: ['ordinary-role'] } as any, {
        actorUserId: 'admin-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(deleteMany).not.toHaveBeenCalled();
    expect(createMany).not.toHaveBeenCalled();
    expect(audit.logOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'USER_ROLES_UPDATE_DENIED_ANTI_LOCKOUT',
      }),
    );
  });

  it('rejects deactivating the last principal without changing status', async () => {
    const update = vi.fn();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockResolvedValue(1),
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'admin-1',
          isActive: true,
          emailVerifiedAt: new Date(),
          userRoles: [{ role: { code: 'CUSTOM_ACCESS_ADMIN' } }],
        }),
        findMany: vi
          .fn()
          .mockResolvedValue([
            {
              id: 'admin-1',
              isActive: true,
              userRoles: [{ roleId: 'admin-role' }],
            },
          ]),
        update,
      },
      role: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'admin-role',
            rolePermissions: bundle.map((code) => ({ permission: { code } })),
          },
        ]),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (callback: any) => callback(tx)),
    };
    const audit = {
      logInTransaction: vi.fn(),
      logOrThrow: vi.fn().mockResolvedValue(undefined),
    };
    const users = new UsersService(
      prisma as any,
      audit as any,
      {} as any,
      {} as any,
      service,
    );

    await expect(
      users.updateStatus('admin-1', { isActive: false } as any, {
        actorUserId: 'operator-1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(update).not.toHaveBeenCalled();
    expect(audit.logOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'USER_STATUS_CHANGE_DENIED_ANTI_LOCKOUT',
      }),
    );
  });

  it('counts a newly activated principal in the projected state', async () => {
    const tx = txFor(
      [{ id: 'pending-admin', isActive: false, roleIds: ['admin-role'] }],
      {
        'admin-role': bundle,
      },
    );

    const state = await service.project(
      tx,
      { kind: 'USER_STATUS_CHANGED', userId: 'pending-admin', isActive: true },
      'pending-admin',
    );

    expect(state.currentPrincipalIds).toEqual([]);
    expect(state.projectedPrincipalIds).toEqual(['pending-admin']);
  });
});
