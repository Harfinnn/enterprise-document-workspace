import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile, readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';
import type { PublicSignatureVerificationResponseDto } from './dto/public-signature-verification-response.dto.js';

interface AuditContext {
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class SignatureProfileService {
  private readonly maxFileSize = 1 * 1024 * 1024;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  private validateImage(file: Express.Multer.File) {
    if (!file || !file.buffer?.length) {
      throw new BadRequestException('Gambar tanda tangan wajib diunggah.');
    }

    if (file.buffer.length > this.maxFileSize) {
      throw new BadRequestException(
        'Ukuran gambar tanda tangan maksimal 1 MB.',
      );
    }

    const isPng =
      file.mimetype === 'image/png' &&
      file.buffer.length >= 8 &&
      file.buffer
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const isJpeg =
      file.mimetype === 'image/jpeg' &&
      file.buffer.length >= 3 &&
      file.buffer[0] === 0xff &&
      file.buffer[1] === 0xd8 &&
      file.buffer[2] === 0xff;

    if (!isPng && !isJpeg) {
      throw new BadRequestException(
        'Format gambar harus PNG atau JPEG yang valid.',
      );
    }

    return isPng ? '.png' : '.jpg';
  }

  async getMyProfile(userId: string) {
    const profile = await this.prisma.signatureProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        status: true,
        confirmedAt: true,
        createdAt: true,
        updatedAt: true,
        signatureChecksum: true,
        publicVerificationIdentifier: true,
      },
    });

    return {
      data: profile,
    };
  }

  async saveMyProfile(
    userId: string,
    file: Express.Multer.File,
    auditContext: AuditContext = {},
  ) {
    const extension = this.validateImage(file);

    const storageRoot = resolve(process.cwd(), 'storage');
    const now = new Date();

    const year = String(now.getFullYear());
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('signature-profiles', year, month);

    const storageDirectory = resolve(storageRoot, relativeDirectory);

    await mkdir(storageDirectory, {
      recursive: true,
      mode: 0o700,
    });

    const fileName = `${randomUUID()}${extension}`;
    const destinationPath = resolve(storageDirectory, fileName);

    const storageKey = join(relativeDirectory, fileName).replace(/\\/g, '/');

    let signatureChecksum: string;

    const existing = await this.prisma.signatureProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        signatureStorageKey: true,
      },
    });

    try {
      await writeFile(destinationPath, file.buffer, {
        flag: 'wx',
        mode: 0o600,
      });

      // Fingerprint bytes read back from private storage, not client metadata.
      const storedFile = await readFile(destinationPath);
      signatureChecksum = createHash('sha256').update(storedFile).digest('hex');

      const profile = await this.prisma.$transaction(async (tx) => {
        const saved = existing
          ? await tx.signatureProfile.update({
              where: { userId },
              data: {
                signatureStorageKey: storageKey,
                signatureChecksum,
                status: 'ACTIVE',
                confirmedAt: now,
              },
              select: {
                id: true,
                status: true,
                confirmedAt: true,
                signatureChecksum: true,
                publicVerificationIdentifier: true,
              },
            })
          : await tx.signatureProfile.create({
              data: {
                userId,
                signatureStorageKey: storageKey,
                signatureChecksum,
                publicVerificationIdentifier: randomUUID(),
                status: 'ACTIVE',
                confirmedAt: now,
              },
              select: {
                id: true,
                status: true,
                confirmedAt: true,
                signatureChecksum: true,
                publicVerificationIdentifier: true,
              },
            });

        await this.auditLog.logInTransaction(tx, {
          actorUserId: userId,
          action: existing
            ? 'SIGNATURE_PROFILE_UPDATED'
            : 'SIGNATURE_PROFILE_CREATED',
          entityType: 'SIGNATURE_PROFILE',
          entityId: saved.id,
          metadata: {
            status: saved.status,
            signatureChecksum,
            previousStorageKey: existing?.signatureStorageKey,
            newStorageKey: storageKey,
          },
          ipAddress: auditContext.ipAddress,
          userAgent: auditContext.userAgent,
        });

        return saved;
      });

      // Hapus file lama hanya setelah transaksi berhasil.
      if (existing?.signatureStorageKey) {
        const oldPath = resolve(storageRoot, existing.signatureStorageKey);

        if (oldPath !== storageRoot && oldPath.startsWith(storageRoot + sep)) {
          await unlink(oldPath).catch(() => undefined);
        }
      }

      return {
        message: existing
          ? 'Profil tanda tangan berhasil diperbarui.'
          : 'Profil tanda tangan berhasil dibuat.',
        data: profile,
      };
    } catch (error) {
      await unlink(destinationPath).catch(() => undefined);
      throw error;
    }
  }

  async getPublicVerification(
    identifier: string,
  ): Promise<PublicSignatureVerificationResponseDto> {
    const invalid: PublicSignatureVerificationResponseDto = {
      status: 'INVALID',
    };

    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        identifier,
      )
    ) {
      return invalid;
    }

    const profile = await this.prisma.signatureProfile.findUnique({
      where: { publicVerificationIdentifier: identifier.toLowerCase() },
      select: {
        status: true,
        signatureChecksum: true,
        updatedAt: true,
        user: {
          select: {
            fullName: true,
            department: { select: { name: true } },
          },
        },
      },
    });

    if (!profile || !/^[a-f\d]{64}$/i.test(profile.signatureChecksum)) {
      return invalid;
    }

    return {
      status: profile.status,
      owner: {
        name: profile.user.fullName,
        // EDW currently has no persisted job title field.
        position: null,
        department: profile.user.department?.name ?? null,
      },
      fingerprint: profile.signatureChecksum,
      updatedAt: profile.updatedAt,
    };
  }

  async deactivateMyProfile(userId: string, auditContext: AuditContext = {}) {
    const profile = await this.prisma.$transaction(async (tx) => {
      // 1. Pastikan profil tersedia.
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureProfile"
        WHERE "userId" = ${userId}::uuid
        FOR UPDATE
      `;

      const existing = await tx.signatureProfile.findUnique({
        where: { userId },
        select: {
          id: true,
          status: true,
        },
      });

      if (!existing) {
        throw new NotFoundException('Profil tanda tangan belum terdaftar.');
      }

      if (existing.status === 'INACTIVE') {
        throw new ConflictException('Profil tanda tangan sudah tidak aktif.');
      }

      // 2. Periksa apakah pengguna masih mempunyai
      //    tugas tanda tangan yang belum diselesaikan.
      const pendingTask = await tx.signatureSigner.findFirst({
        where: {
          signerUserId: userId,
          status: 'PENDING',
        },
        select: {
          id: true,
        },
      });

      if (pendingTask) {
        throw new ConflictException(
          'Profil tanda tangan tidak dapat dinonaktifkan karena Anda masih memiliki tugas tanda tangan yang belum diselesaikan.',
        );
      }

      // 3. Tidak ada tugas tertunda, lanjutkan deaktivasi.
      const updated = await tx.signatureProfile.update({
        where: { userId },
        data: {
          status: 'INACTIVE',
        },
        select: {
          id: true,
          status: true,
          updatedAt: true,
        },
      });

      // 4. Catat audit log dalam transaksi yang sama.
      await this.auditLog.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_PROFILE_DEACTIVATED',
        entityType: 'SIGNATURE_PROFILE',
        entityId: updated.id,
        metadata: {
          previousStatus: existing.status,
          newStatus: updated.status,
        },
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });

      return updated;
    });

    return {
      message: 'Profil tanda tangan berhasil dinonaktifkan.',
      data: profile,
    };
  }

  async getMySignatureImage(userId: string) {
    const profile = await this.prisma.signatureProfile.findUnique({
      where: { userId },
      select: {
        signatureStorageKey: true,
        signatureChecksum: true,
        status: true,
      },
    });

    if (!profile || profile.status !== 'ACTIVE') {
      throw new NotFoundException('Profil tanda tangan aktif tidak ditemukan.');
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const filePath = resolve(storageRoot, profile.signatureStorageKey);

    if (filePath === storageRoot || !filePath.startsWith(storageRoot + sep)) {
      throw new NotFoundException('File tanda tangan tidak ditemukan.');
    }

    let buffer: Buffer;

    try {
      buffer = await readFile(filePath);
    } catch {
      throw new NotFoundException('File tanda tangan tidak ditemukan.');
    }

    const checksum = createHash('sha256').update(buffer).digest('hex');

    if (checksum !== profile.signatureChecksum) {
      throw new ConflictException('Integritas file tanda tangan tidak valid.');
    }

    // Validasi format gambar berdasarkan magic bytes.
    const isPng =
      buffer.length >= 8 &&
      buffer
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const isJpeg =
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff;

    if (!isPng && !isJpeg) {
      throw new ConflictException('Format file tanda tangan tidak valid.');
    }

    return {
      buffer,
      mimeType: isPng ? 'image/png' : 'image/jpeg',
    };
  }
}
