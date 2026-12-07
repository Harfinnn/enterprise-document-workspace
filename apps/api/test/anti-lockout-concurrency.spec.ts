import { AccessControlService } from '../src/access-control/access-control.service.js';
import { AntiLockoutService } from '../src/authorization/services/anti-lockout.service.js';
import { UsersService } from '../src/users/users.service.js';

const recovery = ['role.read', 'permission.read', 'role.permission.assign'];

interface State {
  users: Array<{
    id: string;
    isActive: boolean;
    emailVerifiedAt: Date;
    roles: string[];
  }>;
  roles: Array<{ id: string; code: string; permissions: string[] }>;
  audit: Array<Record<string, unknown>>;
}

function coordinatedPrisma(initial: State) {
  let state = structuredClone(initial);
  let held = false;
  const waiters: Array<() => void> = [];

  const lock = () =>
    new Promise<() => void>((resolve) => {
      const enter = () => {
        held = true;
        resolve(() => {
          const next = waiters.shift();
          if (next) next();
          else held = false;
        });
      };
      if (held) waiters.push(enter);
      else enter();
    });

  const roleResult = (role: State['roles'][number]) => ({
    id: role.id,
    code: role.code,
    name: role.code,
    description: null,
    isSystem: false,
    rolePermissions: role.permissions.map((code) => ({
      permission: {
        id: code,
        code,
        name: code,
        module: 'test',
        description: null,
      },
    })),
  });

  const prisma: any = {
    $transaction: async (callback: (tx: any) => Promise<unknown>) => {
      let local: State | undefined;
      let release: (() => void) | undefined;
      const current = () => {
        if (!local)
          throw new Error('Transaction accessed before advisory lock.');
        return local;
      };
      const tx: any = {
        $queryRaw: async () => {
          return [];
        },
        $executeRaw: async () => {
          release = await lock();
          local = structuredClone(state);
          return 1;
        },
        user: {
          findMany: async ({ where }: any) =>
            current()
              .users.filter((user) =>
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
                userRoles: user.roles.map((roleId) => ({ roleId })),
              })),
          findUnique: async ({ where }: any) => {
            const user = current().users.find((item) => item.id === where.id);
            if (!user) return null;
            return {
              id: user.id,
              isActive: user.isActive,
              emailVerifiedAt: user.emailVerifiedAt,
              userRoles: user.roles.map((roleId) => ({
                role: {
                  code: current().roles.find((role) => role.id === roleId)
                    ?.code,
                },
              })),
            };
          },
          update: async ({ where, data }: any) => {
            const user = current().users.find((item) => item.id === where.id)!;
            Object.assign(user, data);
            return user;
          },
        },
        role: {
          findMany: async () =>
            current().roles.map((role) => ({
              id: role.id,
              rolePermissions: role.permissions.map((code) => ({
                permission: { code },
              })),
            })),
          findUnique: async ({ where }: any) => {
            const role = current().roles.find((item) => item.id === where.id);
            return role
              ? { id: role.id, code: role.code, name: role.code }
              : null;
          },
        },
        permission: {
          findMany: async ({ where }: any) =>
            where.id.in.map((code: string) => ({ id: code, code })),
        },
        rolePermission: {
          findMany: async ({ where }: any) => {
            const role = current().roles.find(
              (item) => item.id === where.roleId,
            );
            return (role?.permissions ?? []).map((code) => ({
              permission: { code },
            }));
          },
          deleteMany: async ({ where }: any) => {
            const role = current().roles.find(
              (item) => item.id === where.roleId,
            );
            if (role) role.permissions = [];
          },
          createMany: async ({ data }: any) => {
            for (const row of data) {
              const role = current().roles.find(
                (item) => item.id === row.roleId,
              );
              const permission = current().roles.find(
                (item) => item.id === row.permissionId,
              );
              if (role && permission) role.permissions.push(permission.code);
            }
          },
        },
        auditLog: {
          create: async ({ data }: any) => {
            current().audit.push(data);
            return data;
          },
        },
      };

      try {
        const result = await callback(tx);
        state = current();
        return result;
      } finally {
        release?.();
      }
    },
    role: {
      findUnique: async ({ where }: any) => {
        const role = state.roles.find((item) => item.id === where.id);
        return role ? roleResult(role) : null;
      },
    },
  };

  const audit = {
    logInTransaction: async (tx: any, input: any) =>
      tx.auditLog.create({ data: input }),
    logOrThrow: async (input: any) => {
      state.audit.push(input);
    },
  };

  return {
    prisma,
    audit,
    snapshot: () => structuredClone(state),
  };
}

describe('authorization state writer concurrency', () => {
  it('serializes permission replacement with account deactivation so the last principal remains', async () => {
    const db = coordinatedPrisma({
      users: [
        {
          id: 'admin-1',
          isActive: true,
          emailVerifiedAt: new Date(),
          roles: ['role-1'],
        },
        {
          id: 'admin-2',
          isActive: true,
          emailVerifiedAt: new Date(),
          roles: ['role-2'],
        },
      ],
      roles: [
        { id: 'role-1', code: 'CUSTOM_ACCESS_ADMIN_1', permissions: recovery },
        { id: 'role-2', code: 'CUSTOM_ACCESS_ADMIN_2', permissions: recovery },
      ],
      audit: [],
    });
    const antiLockout = new AntiLockoutService();
    const accessControl = new AccessControlService(
      db.prisma,
      db.audit as any,
      antiLockout,
    );
    const users = new UsersService(
      db.prisma,
      db.audit as any,
      {} as any,
      {} as any,
      antiLockout,
    );

    const outcomes = await Promise.allSettled([
      accessControl.assignRolePermissions('role-1', [], 'admin-1'),
      users.updateStatus('admin-2', { isActive: false } as any, {
        actorUserId: 'admin-1',
      }),
    ]);

    expect(outcomes[0].status).toBe('fulfilled');
    expect(outcomes[1].status).toBe('rejected');
    const finalState = db.snapshot();
    const activePrincipals = finalState.users.filter((user) => {
      if (!user.isActive) return false;
      const permissions = new Set(
        user.roles.flatMap(
          (roleId) =>
            finalState.roles.find((role) => role.id === roleId)?.permissions ??
            [],
        ),
      );
      return recovery.every((permission) => permissions.has(permission));
    });
    expect(activePrincipals.map(({ id }) => id)).toEqual(['admin-2']);
    expect(finalState.audit).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'ROLE_PERMISSIONS_UPDATED' }),
        expect.objectContaining({
          action: 'USER_STATUS_CHANGE_DENIED_ANTI_LOCKOUT',
        }),
      ]),
    );
  });
});
