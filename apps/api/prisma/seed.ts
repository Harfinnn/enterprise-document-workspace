import 'dotenv/config';

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { PERMISSION_CATALOG, SYSTEM_ROLES } from './rbac-baseline.js';
import { AuthorizationStateLockService } from '../src/authorization/services/authorization-state-lock.service.js';
import {
  SUPERADMIN_ROLE_CODE,
  SUPERADMIN_ROLE_CODE_ALIASES,
} from '../src/auth/role-code.js';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL belum dikonfigurasi.');
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

const documentTypes = [
  {
    code: 'POLICY',
    name: 'Policy',
    description: 'Dokumen kebijakan dan ketentuan organisasi.',
  },
  {
    code: 'SOP',
    name: 'Standard Operating Procedure',
    description: 'Dokumen prosedur standar pelaksanaan kegiatan.',
  },
  {
    code: 'WORK_INSTRUCTION',
    name: 'Work Instruction',
    description: 'Dokumen instruksi kerja teknis.',
  },
  {
    code: 'FORM',
    name: 'Form',
    description: 'Dokumen formulir untuk pencatatan atau pengajuan.',
  },
  {
    code: 'REPORT',
    name: 'Report',
    description: 'Dokumen laporan kegiatan atau hasil pekerjaan.',
  },
  {
    code: 'MEMO',
    name: 'Memo',
    description: 'Dokumen memo atau komunikasi internal.',
  },
  {
    code: 'GUIDELINE',
    name: 'Guideline',
    description: 'Dokumen pedoman dan panduan pelaksanaan.',
  },
  {
    code: 'OTHER',
    name: 'Other',
    description: 'Dokumen dengan kategori lainnya.',
  },
];

async function main() {
  console.log('========================================');
  console.log('EDW Permission Seeder');
  console.log('========================================');

  // Fail before catalog or document-type upserts if both transition codes exist.
  const existingSuperadminAliases = await prisma.role.findMany({
    where: { code: { in: [...SUPERADMIN_ROLE_CODE_ALIASES] } },
    select: { id: true, code: true },
  });
  if (existingSuperadminAliases.length > 1) {
    throw new Error(
      `Role ${SUPERADMIN_ROLE_CODE} dan alias lamanya sama-sama ada; seed dibatalkan sebelum melakukan perubahan.`,
    );
  }

  // 1. Upsert seluruh katalog permission
  for (const permission of PERMISSION_CATALOG) {
    await prisma.permission.upsert({
      where: { code: permission.code },
      update: {
        name: permission.name,
        module: permission.module,
      },
      create: permission,
    });
  }

  console.log(`Permission catalog tersedia: ${PERMISSION_CATALOG.length}`);

  // 2. Upsert Document Types
  for (const documentType of documentTypes) {
    await prisma.documentType.upsert({
      where: { code: documentType.code },
      update: {
        name: documentType.name,
        description: documentType.description,
        isActive: true,
      },
      create: documentType,
    });
  }

  console.log(`Document Types tersedia: ${documentTypes.length}`);

  // 3. Buat baseline permission hanya saat system role baru dibuat.
  // Mapping role yang sudah ada dikelola melalui Role Management.
  await prisma.$transaction(async (tx) => {
    await AuthorizationStateLockService.acquire(tx, {
      operation: 'seed.rbac_baseline',
    });
    for (const roleData of SYSTEM_ROLES) {
      const lookupCodes = roleData.code === SUPERADMIN_ROLE_CODE
        ? [...SUPERADMIN_ROLE_CODE_ALIASES]
        : [roleData.code];
      const matchingRoles = await tx.role.findMany({
        where: { code: { in: lookupCodes } },
        select: { id: true, isSystem: true },
      });
      if (matchingRoles.length > 1) {
        throw new Error(
          `Role ${SUPERADMIN_ROLE_CODE} dan alias lamanya sama-sama ada; seed dibatalkan karena role ambigu.`,
        );
      }
      const existingRole = matchingRoles[0];

      if (existingRole && !existingRole.isSystem) {
        throw new Error(
          `Kode ${roleData.code} sudah digunakan oleh custom role; seed dibatalkan tanpa mengubah role tersebut.`,
        );
      }

      if (existingRole) {
        await tx.role.update({
          where: { id: existingRole.id },
          data: roleData.code === SUPERADMIN_ROLE_CODE
            ? { code: SUPERADMIN_ROLE_CODE }
            : { name: roleData.name, description: roleData.description },
        });
        console.log(
          `System role tersedia: ${roleData.code} (mapping dipertahankan)`,
        );
        continue;
      }

      const role = await tx.role.create({
        data: {
          code: roleData.code,
          name: roleData.name,
          description: roleData.description,
          isSystem: true,
          rolePermissions: {
            create: roleData.permissions.map((code) => ({
              permission: { connect: { code } },
            })),
          },
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'RBAC_BASELINE_ROLE_CREATED',
          entityType: 'ROLE',
          entityId: role.id,
          metadata: {
            roleCode: roleData.code,
            previousPermissionCodes: [],
            newPermissionCodes: roleData.permissions,
            outcome: 'SUCCEEDED',
            source: 'seed',
          },
        },
      });

      console.log(
        `System role dibuat: ${roleData.code} | Permission baseline: ${roleData.permissions.length}`,
      );
    }
  });

  console.log('----------------------------------------');
  console.log('EDW Permission Seeder berhasil.');
  console.log(`Total permission catalog: ${PERMISSION_CATALOG.length}`);
  console.log(`Total role baseline: ${SYSTEM_ROLES.length}`);
  console.log('----------------------------------------');
}

main()
  .catch((error) => {
    console.error('EDW Permission Seeder gagal:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
