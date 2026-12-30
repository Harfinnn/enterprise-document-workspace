import { Inject, Injectable } from '@nestjs/common';
import { access, statfs } from 'node:fs/promises';
import { Redis } from 'ioredis';
import { resolve } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service.js';
import { REDIS_CLIENT } from '../redis/redis.constants.js';
import { SignatureFinalizationQueue } from '../signature-finalization/signature-finalization-queue.service.js';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finalizationQueue: SignatureFinalizationQueue,
    @Inject(REDIS_CLIENT)
    private readonly redis: Redis,
    private readonly configService: ConfigService,
  ) {}

  async getOverview() {
    const [
      totalUsers,
      activeUsers,
      inactiveUsers,
      totalDepartments,
      pendingRegistrations,
      recentActivities,
    ] = await Promise.all([
      this.prisma.user.count(),

      this.prisma.user.count({
        where: { isActive: true },
      }),

      this.prisma.user.count({
        where: { isActive: false },
      }),

      this.prisma.department.count({
        where: { isActive: true },
      }),

      this.prisma.registrationRequest.count({
        where: { status: 'PENDING' },
      }),

      this.prisma.auditLog.findMany({
        take: 8,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
          actor: {
            select: {
              id: true,
              fullName: true,
              email: true,
            },
          },
        },
      }),
    ]);

    return {
      statistics: {
        totalUsers,
        activeUsers,
        inactiveUsers,
        totalDepartments,
        pendingRegistrations,
      },
      recentActivities,
      generatedAt: new Date(),
    };
  }

  async getSuperAdminControlCenter() {
    const now = new Date();

    const [
      totalUsers,
      activeUsers,
      inactiveUsers,
      lockedUsers,
      verifiedEmailUsers,
      totalDepartments,
      activeDepartments,
      inactiveDepartments,
      usersWithoutDepartment,
      pendingRegistrations,
      documentStatusCounts,
      totalDocumentVersions,
      workingCopyStatusCounts,
      activeApprovalWorkflows,
      approvalStatusCounts,
      signatureStatusCounts,
      activeEditLocks,
      expiredEditLocks,
      activeTemporaryCopies,
      expiredTemporaryCopies,
      outboxStatusCounts,
      artifactStatusCounts,
      revokedArtifacts,
      documentVersionStorage,
      workingCopyStorage,
      temporaryCopyStorage,
      signatureArtifactStorage,
      usersWithFailedLoginAttempts,
      totalFailedLoginAttempts,
      auditEventsToday,
      totalAuditEvents,
      recentSecurityActivities,
    ] = await Promise.all([
      this.prisma.user.count(),

      this.prisma.user.count({
        where: { isActive: true },
      }),

      this.prisma.user.count({
        where: { isActive: false },
      }),

      this.prisma.user.count({
        where: {
          lockedUntil: { gt: now },
        },
      }),

      this.prisma.user.count({
        where: {
          emailVerifiedAt: { not: null },
        },
      }),

      this.prisma.department.count(),

      this.prisma.department.count({
        where: { isActive: true },
      }),

      this.prisma.department.count({
        where: { isActive: false },
      }),

      this.prisma.user.count({
        where: {
          departmentId: null,
        },
      }),

      this.prisma.registrationRequest.count({
        where: { status: 'PENDING' },
      }),

      // Ekosistem dokumen.
      this.prisma.document.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),

      this.prisma.documentVersion.count(),

      this.prisma.workingCopy.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),

      // Approval workflow.
      this.prisma.approvalWorkflow.count({
        where: {
          isActive: true,
          archivedAt: null,
        },
      }),

      this.prisma.approvalRequest.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),

      // Signature workflow.
      this.prisma.signatureRequest.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),

      // Edit locks.
      this.prisma.documentEditLock.count({
        where: { expiresAt: { gt: now } },
      }),

      this.prisma.documentEditLock.count({
        where: { expiresAt: { lte: now } },
      }),

      // Temporary working copies.
      this.prisma.temporaryWorkingCopy.count({
        where: { expiresAt: { gt: now } },
      }),

      this.prisma.temporaryWorkingCopy.count({
        where: { expiresAt: { lte: now } },
      }),

      // Transactional outbox.
      this.prisma.transactionalOutboxEvent.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),

      // Signature artifacts.
      this.prisma.signatureDocumentArtifact.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),

      this.prisma.signatureDocumentArtifact.count({
        where: { revokedAt: { not: null } },
      }),

      // Storage aggregation.
      this.prisma.documentVersion.aggregate({
        _sum: { fileSize: true },
      }),

      this.prisma.workingCopy.aggregate({
        _sum: { fileSize: true },
      }),

      this.prisma.temporaryWorkingCopy.aggregate({
        _sum: { fileSize: true },
      }),

      this.prisma.signatureDocumentArtifact.aggregate({
        _sum: { fileSize: true },
      }),

      // Security monitoring.
      this.prisma.user.count({
        where: {
          failedLoginAttempts: { gt: 0 },
        },
      }),

      this.prisma.user.aggregate({
        _sum: {
          failedLoginAttempts: true,
        },
      }),

      // Audit activity.
      this.prisma.auditLog.count({
        where: {
          createdAt: {
            gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()),
            lt: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
          },
        },
      }),

      this.prisma.auditLog.count(),

      // Recent administrative and security activities.
      this.prisma.auditLog.findMany({
        take: 12,
        orderBy: {
          createdAt: 'desc',
        },
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          ipAddress: true,
          createdAt: true,
          actor: {
            select: {
              id: true,
              fullName: true,
              email: true,
            },
          },
        },
      }),
    ]);

    let finalizationQueueHealth:
      | {
          available: true;
          counts: Awaited<
            ReturnType<SignatureFinalizationQueue['getQueueHealth']>
          >;
        }
      | {
          available: false;
          counts: null;
        };

    try {
      finalizationQueueHealth = {
        available: true,
        counts: await this.finalizationQueue.getQueueHealth(),
      };
    } catch {
      finalizationQueueHealth = {
        available: false,
        counts: null,
      };
    }

    let redisHealth:
      | {
          available: true;
          latencyMs: number;
          status: string;
        }
      | {
          available: false;
          latencyMs: null;
          status: string;
        };

    const redisStartedAt = Date.now();

    try {
      await this.redis.ping();

      redisHealth = {
        available: true,
        latencyMs: Date.now() - redisStartedAt,
        status: this.redis.status,
      };
    } catch {
      redisHealth = {
        available: false,
        latencyMs: null,
        status: this.redis.status,
      };
    }

    const documentStorageRoot = resolve(process.cwd(), 'storage');

    const signatureStorageRoot = resolve(
      this.configService.get<string>('SIGNATURE_PRIVATE_STORAGE_ROOT') ??
        documentStorageRoot,
    );

    const sameStorageRoot =
      process.platform === 'win32'
        ? documentStorageRoot.toLowerCase() ===
          signatureStorageRoot.toLowerCase()
        : documentStorageRoot === signatureStorageRoot;

    const documentFilesystem =
      await this.getFilesystemHealth(documentStorageRoot);

    const signatureFilesystem = sameStorageRoot
      ? documentFilesystem
      : await this.getFilesystemHealth(signatureStorageRoot);

    let databaseHealth:
      | {
          available: true;
          latencyMs: number;
          status: 'connected';
        }
      | {
          available: false;
          latencyMs: null;
          status: 'unavailable';
        };

    const databaseStartedAt = Date.now();

    try {
      await this.prisma.$queryRaw`SELECT 1`;

      databaseHealth = {
        available: true,
        latencyMs: Date.now() - databaseStartedAt,
        status: 'connected',
      };
    } catch {
      databaseHealth = {
        available: false,
        latencyMs: null,
        status: 'unavailable',
      };
    }

    type OperationalAlert = {
      code: string;
      severity: 'critical' | 'warning' | 'info';
      title: string;
      message: string;
      count?: number;
    };

    const operationalAlerts: OperationalAlert[] = [];

    const getStatusCount = (
      items: Array<{ status: string; _count: { _all: number } }>,
      status: string,
    ) => items.find((item) => item.status === status)?._count._all ?? 0;

    const failedOutbox = getStatusCount(outboxStatusCounts, 'FAILED');
    const failedArtifacts = getStatusCount(artifactStatusCounts, 'FAILED');
    const failedQueueJobs = finalizationQueueHealth.available
      ? finalizationQueueHealth.counts.failed
      : null;

    if (!databaseHealth.available) {
      operationalAlerts.push({
        code: 'DATABASE_UNAVAILABLE',
        severity: 'critical',
        title: 'Database tidak tersedia',
        message: 'Probe PostgreSQL gagal dijalankan.',
      });
    }

    if (!redisHealth.available) {
      operationalAlerts.push({
        code: 'REDIS_UNAVAILABLE',
        severity: 'critical',
        title: 'Redis tidak tersedia',
        message: 'Redis PING gagal mendapatkan respons.',
      });
    }

    if (!finalizationQueueHealth.available) {
      operationalAlerts.push({
        code: 'FINALIZATION_QUEUE_UNAVAILABLE',
        severity: 'warning',
        title: 'Queue tidak dapat dipantau',
        message: 'Status BullMQ Signature Finalization tidak berhasil dibaca.',
      });
    } else if (failedQueueJobs !== null && failedQueueJobs > 0) {
      operationalAlerts.push({
        code: 'FINALIZATION_JOBS_FAILED',
        severity: 'warning',
        title: 'Finalization job gagal',
        message: 'Terdapat job finalisasi dengan status failed.',
        count: failedQueueJobs,
      });
    }

    if (failedOutbox > 0) {
      operationalAlerts.push({
        code: 'OUTBOX_FAILED',
        severity: 'warning',
        title: 'Transactional Outbox gagal',
        message: 'Terdapat event outbox berstatus FAILED.',
        count: failedOutbox,
      });
    }

    if (failedArtifacts > 0) {
      operationalAlerts.push({
        code: 'SIGNATURE_ARTIFACT_FAILED',
        severity: 'warning',
        title: 'Signature artifact gagal',
        message: 'Terdapat signature artifact berstatus FAILED.',
        count: failedArtifacts,
      });
    }

    if (lockedUsers > 0) {
      operationalAlerts.push({
        code: 'ACCOUNTS_LOCKED',
        severity: 'warning',
        title: 'Akun terkunci',
        message: 'Terdapat akun yang sedang dalam masa penguncian.',
        count: lockedUsers,
      });
    }

    if (expiredEditLocks > 0) {
      operationalAlerts.push({
        code: 'EXPIRED_EDIT_LOCKS',
        severity: 'info',
        title: 'Edit lock kedaluwarsa',
        message: 'Terdapat record edit lock yang sudah melewati masa berlaku.',
        count: expiredEditLocks,
      });
    }

    if (expiredTemporaryCopies > 0) {
      operationalAlerts.push({
        code: 'EXPIRED_TEMPORARY_COPIES',
        severity: 'info',
        title: 'Temporary copy kedaluwarsa',
        message: 'Terdapat temporary working copy yang melewati masa berlaku.',
        count: expiredTemporaryCopies,
      });
    }

    const filesystemChecks = [
      {
        name: 'Document storage',
        result: documentFilesystem,
      },
      ...(sameStorageRoot
        ? []
        : [{ name: 'Signature storage', result: signatureFilesystem }]),
    ];

    for (const filesystem of filesystemChecks) {
      if (!filesystem.result.available) {
        operationalAlerts.push({
          code: 'STORAGE_UNAVAILABLE',
          severity: 'critical',
          title: `${filesystem.name} tidak tersedia`,
          message: 'Filesystem tidak dapat diakses.',
        });
        continue;
      }

      const usagePercent = filesystem.result.usagePercent;

      if (usagePercent === null) {
        continue;
      }

      if (usagePercent >= 95) {
        operationalAlerts.push({
          code: 'STORAGE_CRITICAL',
          severity: 'critical',
          title: `${filesystem.name} hampir penuh`,
          message: 'Penggunaan filesystem sudah mencapai minimal 95%.',
        });
      } else if (usagePercent >= 90) {
        operationalAlerts.push({
          code: 'STORAGE_WARNING',
          severity: 'warning',
          title: `${filesystem.name} perlu diperhatikan`,
          message: 'Penggunaan filesystem sudah mencapai minimal 90%.',
        });
      }
    }

    return {
      organization: {
        users: {
          total: totalUsers,
          active: activeUsers,
          inactive: inactiveUsers,
          currentlyLocked: lockedUsers,
          emailVerified: verifiedEmailUsers,
          withoutDepartment: usersWithoutDepartment,
        },
        departments: {
          total: totalDepartments,
          active: activeDepartments,
          inactive: inactiveDepartments,
        },
        registrations: {
          pending: pendingRegistrations,
        },
      },

      documents: {
        total: documentStatusCounts.reduce(
          (total, item) => total + item._count._all,
          0,
        ),
        byStatus: documentStatusCounts.map((item) => ({
          status: item.status,
          count: item._count._all,
        })),
        totalVersions: totalDocumentVersions,
        workingCopies: workingCopyStatusCounts.map((item) => ({
          status: item.status,
          count: item._count._all,
        })),
      },

      approvals: {
        activeWorkflows: activeApprovalWorkflows,
        requests: approvalStatusCounts.map((item) => ({
          status: item.status,
          count: item._count._all,
        })),
      },

      signatures: {
        requests: signatureStatusCounts.map((item) => ({
          status: item.status,
          count: item._count._all,
        })),
      },

      systemOperations: {
        database: databaseHealth,

        redis: redisHealth,

        signatureFinalizationQueue: finalizationQueueHealth,

        operationalAlerts: {
          total: operationalAlerts.length,
          critical: operationalAlerts.filter(
            (alert) => alert.severity === 'critical',
          ).length,
          warning: operationalAlerts.filter(
            (alert) => alert.severity === 'warning',
          ).length,
          info: operationalAlerts.filter((alert) => alert.severity === 'info')
            .length,
          items: operationalAlerts,
        },

        editLocks: {
          active: activeEditLocks,
          expired: expiredEditLocks,
        },

        temporaryWorkingCopies: {
          active: activeTemporaryCopies,
          expired: expiredTemporaryCopies,
        },

        transactionalOutbox: outboxStatusCounts.map((item) => ({
          status: item.status,
          count: item._count._all,
        })),

        signatureArtifacts: {
          byStatus: artifactStatusCounts.map((item) => ({
            status: item.status,
            count: item._count._all,
          })),
          revoked: revokedArtifacts,
        },

        storage: {
          documentVersionsBytes:
            documentVersionStorage._sum.fileSize?.toString() ?? '0',

          workingCopiesBytes:
            workingCopyStorage._sum.fileSize?.toString() ?? '0',

          temporaryWorkingCopiesBytes:
            temporaryCopyStorage._sum.fileSize?.toString() ?? '0',

          signatureArtifactsBytes:
            signatureArtifactStorage._sum.fileSize?.toString() ?? '0',

          filesystem: {
            documentStorage: documentFilesystem,
            signatureStorage: signatureFilesystem,
            sameStorageRoot,
          },
        },
      },

      security: {
        accountsWithFailedLoginAttempts: usersWithFailedLoginAttempts,
        totalRecordedFailedLoginAttempts:
          totalFailedLoginAttempts._sum.failedLoginAttempts ?? 0,

        currentlyLockedAccounts: lockedUsers,
      },

      audit: {
        totalEvents: totalAuditEvents,
        eventsToday: auditEventsToday,
        recentActivities: recentSecurityActivities,
      },
      generatedAt: now,
    };
  }

  private async getFilesystemHealth(root: string) {
    try {
      await access(root);

      const filesystem = await statfs(root, { bigint: true });

      const totalBytes = filesystem.blocks * filesystem.bsize;
      const freeBytes = filesystem.bfree * filesystem.bsize;
      const availableBytes = filesystem.bavail * filesystem.bsize;
      const usedBytes = totalBytes - freeBytes;

      const usagePercent =
        totalBytes > 0n ? Number((usedBytes * 10000n) / totalBytes) / 100 : 0;

      return {
        available: true,
        totalBytes: totalBytes.toString(),
        usedBytes: usedBytes.toString(),
        freeBytes: freeBytes.toString(),
        availableBytes: availableBytes.toString(),
        usagePercent,
      };
    } catch (error) {
      return {
        available: false,
        totalBytes: null,
        usedBytes: null,
        freeBytes: null,
        availableBytes: null,
        usagePercent: null,
        error:
          error instanceof Error ? error.message : 'Filesystem probe failed',
      };
    }
  }
}
