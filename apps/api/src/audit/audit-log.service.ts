import { Injectable, Logger, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';

import { CreateAuditLogInput } from './audit-log.types.js';
import { AuditLogsQueryDto } from './dto/audit-logs-query.dto.js';

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ==========================================
  // CREATE AUDIT LOG
  // ==========================================

  async log(input: CreateAuditLogInput): Promise<void> {
    try {
      await this.logOrThrow(input);
    } catch (error) {
      this.logger.error(
        `Failed to record audit event: ${input.action}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async logInTransaction(
    tx: Prisma.TransactionClient,
    input: CreateAuditLogInput,
  ): Promise<void> {
    await tx.auditLog.create({
      data: {
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadata: this.cleanMetadata(input.metadata),
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      },
    });
  }

  async logOrThrow(input: CreateAuditLogInput): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId ?? null,
        metadata: this.cleanMetadata(input.metadata),
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
      },
    });
  }

  private cleanMetadata(metadata: CreateAuditLogInput['metadata']) {
    if (
      metadata &&
      typeof metadata === 'object' &&
      !Array.isArray(metadata)
    ) {
      return Object.fromEntries(
        Object.entries(metadata).filter(([, value]) => value !== undefined),
      ) as Prisma.InputJsonObject;
    }
    return metadata;
  }

  // ==========================================
  // BUILD FILTER
  // ==========================================

  private buildWhere(query: AuditLogsQueryDto): Prisma.AuditLogWhereInput {
    const where: Prisma.AuditLogWhereInput = {};

    if (query.action) {
      where.action = {
        contains: query.action,
        mode: 'insensitive',
      };
    }

    if (query.entityType) {
      where.entityType = {
        equals: query.entityType,
        mode: 'insensitive',
      };
    }

    if (query.startDate || query.endDate) {
      where.createdAt = {};

      if (query.startDate) {
        where.createdAt.gte = new Date(query.startDate);
      }

      if (query.endDate) {
        const endDate = new Date(query.endDate);

        // Jika hanya tanggal, sertakan seluruh hari tersebut.
        if (/^\d{4}-\d{2}-\d{2}$/.test(query.endDate)) {
          endDate.setUTCHours(23, 59, 59, 999);
        }

        where.createdAt.lte = endDate;
      }
    }

    if (query.search?.trim()) {
      const search = query.search.trim();

      where.OR = [
        {
          action: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          entityType: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          entityId: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          ipAddress: {
            contains: search,
            mode: 'insensitive',
          },
        },
        {
          actor: {
            is: {
              fullName: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
        {
          actor: {
            is: {
              email: {
                contains: search,
                mode: 'insensitive',
              },
            },
          },
        },
      ];
    }

    return where;
  }

  // ==========================================
  // GET AUDIT LOG LIST
  // ==========================================

  async findAll(query: AuditLogsQueryDto) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 10));

    const skip = (page - 1) * limit;
    const where = this.buildWhere(query);

    const [data, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          actor: {
            select: {
              id: true,
              fullName: true,
              email: true,
              employeeNo: true,
              department: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                },
              },
              userRoles: {
                select: {
                  role: {
                    select: {
                      code: true,
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),

      this.prisma.auditLog.count({ where }),
    ]);

    return {
      data,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: skip + data.length < total,
        hasPreviousPage: page > 1,
      },
    };
  }

  // ==========================================
  // GET AUDIT LOG STATISTICS
  // ==========================================

  async getStatistics() {
    const now = new Date();

    const startOfDay = new Date(now);
    startOfDay.setUTCHours(0, 0, 0, 0);

    const endOfDay = new Date(now);
    endOfDay.setUTCHours(23, 59, 59, 999);

    const securityWhere: Prisma.AuditLogWhereInput = {
      OR: [
        { action: { contains: 'FAILED', mode: 'insensitive' } },
        { action: { contains: 'LOCK', mode: 'insensitive' } },
        { action: { contains: 'SECURITY', mode: 'insensitive' } },
        { action: { contains: 'UNAUTHORIZED', mode: 'insensitive' } },
      ],
    };

    const [totalActivities, todayActivities, uniqueActors, securityEvents] =
      await Promise.all([
        this.prisma.auditLog.count(),

        this.prisma.auditLog.count({
          where: {
            createdAt: {
              gte: startOfDay,
              lte: endOfDay,
            },
          },
        }),

        this.prisma.auditLog.groupBy({
          by: ['actorUserId'],
          where: {
            actorUserId: {
              not: null,
            },
          },
        }),

        this.prisma.auditLog.count({
          where: securityWhere,
        }),
      ]);

    return {
      totalActivities,
      todayActivities,
      uniqueUsers: uniqueActors.length,
      securityEvents,
    };
  }

  // ==========================================
  // GET AUDIT LOG DETAIL
  // ==========================================

  async findById(id: string) {
    const auditLog = await this.prisma.auditLog.findUnique({
      where: { id },
      include: {
        actor: {
          select: {
            id: true,
            fullName: true,
            email: true,
            employeeNo: true,
            department: {
              select: {
                id: true,
                name: true,
                code: true,
              },
            },
            userRoles: {
              select: {
                role: {
                  select: {
                    code: true,
                    name: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!auditLog) {
      throw new NotFoundException('Audit log not found');
    }

    return auditLog;
  }
}
