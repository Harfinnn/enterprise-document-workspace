import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PERMISSION_CATALOG, SYSTEM_ROLES } from './rbac-baseline.js';
import { AuthorizationStateLockService } from '../src/authorization/services/authorization-state-lock.service.js';
import {
  normalizeRoleCode,
  SUPERADMIN_ROLE_CODE,
  SUPERADMIN_ROLE_CODE_ALIASES,
} from '../src/auth/role-code.js';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL belum dikonfigurasi.');
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });
const applyMode = process.argv.includes('--apply');

async function main() {
  console.log('==========================================');
  console.log(' EDW RBAC RECONCILIATION');
  console.log('==========================================');
  console.log(`Mode: ${applyMode ? 'APPLY (additive)' : 'DRY RUN'}`);
  console.log();

  const roleCodes = SYSTEM_ROLES.map(({ code }) => code);
  const lookupRoleCodes = [...new Set([
    ...roleCodes,
    ...SUPERADMIN_ROLE_CODE_ALIASES,
  ])];
  const roles = await prisma.role.findMany({
    where: { code: { in: lookupRoleCodes } },
    include: {
      rolePermissions: {
        include: { permission: { select: { id: true, code: true } } },
      },
    },
  });
  const rolesByCode = new Map(roles.map((role) => [normalizeRoleCode(role.code), role]));
  const superadminAliases = roles.filter(({ code }) =>
    SUPERADMIN_ROLE_CODE_ALIASES.includes(code as typeof SUPERADMIN_ROLE_CODE_ALIASES[number]),
  );
  if (superadminAliases.length > 1) {
    throw new Error(
      `Role ${SUPERADMIN_ROLE_CODE} dan alias lamanya sama-sama ditemukan; reconciliation dibatalkan.`,
    );
  }
  const permissions = await prisma.permission.findMany({
    where: {
      code: { in: [...new Set(PERMISSION_CATALOG.map(({ code }) => code))] },
    },
    select: { id: true, code: true },
  });
  const permissionIds = new Map(permissions.map(({ code, id }) => [code, id]));

  const missingCatalog = PERMISSION_CATALOG.map(({ code }) => code).filter(
    (code) => !permissionIds.has(code),
  );
  const missingRoles = roleCodes.filter((code) => !rolesByCode.has(code));
  const nonSystemRoles = roles
    .filter((role) => !role.isSystem)
    .map(({ code }) => code);

  console.log('CATALOG VALIDATION');
  console.log(`  Baseline catalog entries: ${PERMISSION_CATALOG.length}`);
  console.log(`  Missing catalog entries: ${missingCatalog.length}`);
  for (const code of missingCatalog) console.log(`    - ${code}`);
  console.log('\nSYSTEM ROLE VALIDATION');
  for (const code of missingRoles) console.log(`  Missing role: ${code}`);
  for (const code of nonSystemRoles)
    console.log(
      `  Role code belongs to a custom role (will not modify): ${code}`,
    );

  const changes = SYSTEM_ROLES.map((baseline) => {
    const role = rolesByCode.get(baseline.code);
    const actual = new Set(
      role?.rolePermissions.map(({ permission }) => permission.code) ?? [],
    );
    const expected = new Set<string>(baseline.permissions);
    return {
      baseline,
      role,
      actualCount: actual.size,
      missing: baseline.permissions.filter((code) => !actual.has(code)),
      extra: [...actual].filter((code) => !expected.has(code)),
    };
  });

  let totalAdd = 0;
  for (const { baseline, role, actualCount, missing, extra } of changes) {
    totalAdd += missing.length;
    console.log(`\n[${baseline.code}]`);
    if (!role) {
      console.log('  Status: role tidak ditemukan');
      console.log(`  Baseline: ${baseline.permissions.length}; actual: N/A`);
      continue;
    }
    console.log(
      `  Status: ${role.isSystem ? 'system role' : 'custom role (read-only)'}`,
    );
    console.log(
      `  Baseline: ${baseline.permissions.length}; actual: ${actualCount}`,
    );
    console.log(`  Missing baseline mappings: ${missing.length}`);
    for (const code of missing) console.log(`    + ${code}`);
    console.log(`  Extra mappings preserved: ${extra.length}`);
    for (const code of extra) console.log(`    = ${code}`);
  }

  console.log('\n==========================================');
  console.log(`Total missing mappings to add: ${totalAdd}`);
  console.log('Extra mappings to remove: 0 (never deleted)');
  console.log('==========================================');

  if (!applyMode) {
    console.log('\nDRY RUN selesai. Database tidak diubah.');
    console.log(
      'Untuk menambahkan mapping baseline yang hilang: pnpm --filter @edw/api rbac:reconcile -- --apply',
    );
    return;
  }

  if (missingCatalog.length || missingRoles.length || nonSystemRoles.length) {
    throw new Error(
      'Apply dibatalkan: katalog atau system role tidak lengkap/valid.',
    );
  }

  await prisma.$transaction(async (tx) => {
    await AuthorizationStateLockService.acquire(tx, {
      operation: 'rbac.reconcile_apply',
    });
    for (const { baseline } of changes) {
      const roleMatches = await tx.role.findMany({
        where: {
          code: {
            in: baseline.code === SUPERADMIN_ROLE_CODE
              ? [...SUPERADMIN_ROLE_CODE_ALIASES]
              : [baseline.code],
          },
        },
        select: { id: true, isSystem: true },
      });
      if (roleMatches.length > 1) {
        throw new Error(`Role ${SUPERADMIN_ROLE_CODE} ambigu saat apply.`);
      }
      const role = roleMatches[0];
      if (!role?.isSystem)
        throw new Error(
          `System role ${baseline.code} berubah atau tidak ditemukan.`,
        );
      const roleWithCode = await tx.role.findFirst({
        where: {
          id: role.id,
          code: { in: [...SUPERADMIN_ROLE_CODE_ALIASES] },
        },
        select: { code: true },
      });
      if (baseline.code === SUPERADMIN_ROLE_CODE && roleWithCode?.code !== SUPERADMIN_ROLE_CODE) {
        const previousCode = roleWithCode?.code;
        if (!previousCode) {
          throw new Error(
            `Kode role ${SUPERADMIN_ROLE_CODE} tidak dapat dipastikan saat rename.`,
          );
        }
        await tx.role.update({
          where: { id: role.id },
          data: { code: SUPERADMIN_ROLE_CODE },
        });
        await tx.auditLog.create({
          data: {
            action: 'RBAC_ROLE_CODE_RENAMED',
            entityType: 'ROLE',
            entityId: role.id,
            metadata: {
              previousCode,
              newCode: SUPERADMIN_ROLE_CODE,
              outcome: 'SUCCEEDED',
              source: 'rbac:reconcile --apply',
            },
          },
        });
      }

      const current = await tx.rolePermission.findMany({
        where: { roleId: role.id },
        select: { permission: { select: { code: true } } },
      });
      const currentCodes = new Set(
        current.map(({ permission }) => permission.code),
      );
      const stillMissing = baseline.permissions.filter(
        (code) => !currentCodes.has(code),
      );
      if (stillMissing.length) {
        await tx.rolePermission.createMany({
          data: stillMissing.map((code) => {
            const permissionId = permissionIds.get(code);
            if (!permissionId)
              throw new Error(`Permission ${code} hilang saat apply.`);
            return { roleId: role.id, permissionId };
          }),
          skipDuplicates: true,
        });
        await tx.auditLog.create({
          data: {
            action: 'RBAC_BASELINE_RECONCILED',
            entityType: 'ROLE',
            entityId: role.id,
            metadata: {
              roleCode: baseline.code,
              previousPermissionCodes: [...currentCodes].sort(),
              addedPermissionCodes: stillMissing,
              outcome: 'SUCCEEDED',
              source: 'rbac:reconcile --apply',
            },
          },
        });
      }
    }
  });

  console.log(
    '\nRECONCILIATION BERHASIL. Mapping tambahan diterapkan; mapping ekstra dipertahankan.',
  );
}

main()
  .catch((error) => {
    console.error('\nRECONCILIATION ERROR:');
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
