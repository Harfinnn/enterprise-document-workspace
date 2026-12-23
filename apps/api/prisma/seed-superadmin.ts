
import "dotenv/config";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { AuthorizationStateLockService } from "../src/authorization/services/authorization-state-lock.service.js";
import { SUPERADMIN_ROLE_CODE_ALIASES } from "../src/auth/role-code.js";
import * as bcrypt from "bcryptjs";

const connectionString = process.env.DATABASE_URL;
const email = process.env.EDW_ADMIN_EMAIL?.trim().toLowerCase();
const fullName = process.env.EDW_ADMIN_NAME?.trim();
const password = process.env.EDW_ADMIN_PASSWORD;

async function main() {
  // Validasi konfigurasi
  if (!connectionString) {
    throw new Error("DATABASE_URL belum dikonfigurasi.");
  }

  if (!email || !fullName || !password) {
    throw new Error("Konfigurasi Superadmin belum lengkap.");
  }

  if (password.length < 12) {
    throw new Error("Password Superadmin minimal 12 karakter.");
  }

  const adapter = new PrismaPg({ connectionString });
  const prisma = new PrismaClient({ adapter });

  try {
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      throw new Error(
        "Email sudah terdaftar. Bootstrap dihentikan.",
      );
    }

    const roles = await prisma.role.findMany({
      where: { code: { in: [...SUPERADMIN_ROLE_CODE_ALIASES] } },
    });
    if (roles.length > 1) {
      throw new Error("Role SUPERADMIN dan alias lama sama-sama ditemukan.");
    }
    const role = roles[0];

    if (!role) {
      throw new Error("Role SUPERADMIN tidak ditemukan.");
    }

    const passwordHash: string = await bcrypt.hash(password, 12);

    const user = await prisma.$transaction(async (tx) => {
      await AuthorizationStateLockService.acquire(tx, {
        operation: 'seed.create_superadmin',
      });
      const createdUser = await tx.user.create({
        data: {
          fullName,
          email,
          passwordHash,
          isActive: true,
          emailVerifiedAt: null,
          userRoles: {
            create: {
              roleId: role.id,
            },
          },
        },
        select: {
          id: true,
          fullName: true,
          email: true,
          isActive: true,
        },
      });
      await tx.auditLog.create({
        data: {
          action: "ADMIN_BOOTSTRAPPED",
          entityType: "USER",
          entityId: createdUser.id,
          metadata: {
            roleCode: role.code,
            email,
            outcome: "SUCCEEDED",
            source: "seed-superadmin",
          },
        },
      });
      return createdUser;
    });

    console.log("Superadmin berhasil dibuat:");
    console.log(user);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(
    "Bootstrap gagal:",
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
