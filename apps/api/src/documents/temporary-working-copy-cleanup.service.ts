
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { resolve, sep } from 'node:path';
import { unlink } from 'node:fs/promises';

import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class TemporaryWorkingCopyCleanupService {
  private readonly logger = new Logger(
    TemporaryWorkingCopyCleanupService.name,
  );

  constructor(private readonly prisma: PrismaService) {}

  // Jalankan setiap satu jam
  @Cron(CronExpression.EVERY_HOUR)
  async cleanupExpiredTemporaryCopies() {
    const now = new Date();

    this.logger.log('Memulai cleanup Temporary Working Copy...');

    let deletedFiles = 0;
    let deletedRecords = 0;
    let failedFiles = 0;

    const expiredCopies =
      await this.prisma.temporaryWorkingCopy.findMany({
        where: {
          expiresAt: {
            lte: now,
          },
        },
        select: {
          id: true,
          storageKey: true,
        },
      });

    const storageRoot = resolve(process.cwd(), 'storage');

    for (const copy of expiredCopies) {
      const filePath = resolve(storageRoot, copy.storageKey);

      // Pastikan file berada di dalam storage root
      if (
        filePath === storageRoot ||
        !filePath.startsWith(storageRoot + sep)
      ) {
        this.logger.error(
          `Lokasi file tidak valid untuk temporary copy ${copy.id}`,
        );
        failedFiles++;
        continue;
      }

      try {
        // File tidak ada juga dianggap sudah bersih
        try {
          await unlink(filePath);
          deletedFiles++;
        } catch (error) {
          const fsError = error as NodeJS.ErrnoException;

          if (fsError.code !== 'ENOENT') {
            throw error;
          }
        }

        // Hapus record setelah file berhasil dibersihkan
        await this.prisma.temporaryWorkingCopy.delete({
          where: {
            id: copy.id,
          },
        });

        deletedRecords++;
      } catch (error) {
        failedFiles++;

        this.logger.error(
          `Gagal membersihkan temporary copy ${copy.id}: ${String(error)}`,
        );
      }
    }

    // Bersihkan Edit Lock yang sudah kedaluwarsa
    const expiredLocks =
      await this.prisma.documentEditLock.deleteMany({
        where: {
          expiresAt: {
            lte: now,
          },
        },
      });

    this.logger.log(
      [
        'Cleanup selesai.',
        `Temporary ditemukan: ${expiredCopies.length}`,
        `File dihapus: ${deletedFiles}`,
        `Record dihapus: ${deletedRecords}`,
        `Gagal: ${failedFiles}`,
        `Edit Lock dibersihkan: ${expiredLocks.count}`,
      ].join(' | '),
    );
  }
}
