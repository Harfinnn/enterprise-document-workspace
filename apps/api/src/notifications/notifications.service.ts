import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotificationsGateway } from './notifications.gateway.js';

import type { NotificationType, Prisma } from '../generated/prisma/client.js';

export const SIGNATURE_NOTIFICATION_TYPES: readonly NotificationType[] = [
  'SIGNATURE_REQUEST_SUBMITTED',
  'SIGNATURE_REQUEST_RETURNED',
  'SIGNATURE_REQUEST_FORWARDED',
  'SIGNATURE_REQUEST_DECISION',
  'SIGNATURE_REQUEST_COMPLETED',
  'SIGNATURE_REQUEST_CANCELLED',
  'SIGNATURE_REQUEST_UPDATED',
];

export interface CreateNotificationParams {
  recipientId: string;
  type: NotificationType;
  title: string;
  message: string;
  data?: Prisma.InputJsonValue;
  idempotencyKey?: string;
}

export interface CreateNotificationsBatchResult {
  createdCount: number;
  skippedCount: number;
  failedCount: number;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: NotificationsGateway,
  ) {}

  async createNotification(params: CreateNotificationParams) {
    const { notification } = await this.createNotificationWithStatus(params);
    return notification;
  }

  async createNotificationWithResult(params: CreateNotificationParams) {
    return this.createNotificationWithStatus(params);
  }

  async createNotificationsMany(
    items: CreateNotificationParams[],
  ): Promise<CreateNotificationsBatchResult> {
    const dedupedItems = deduplicateNotificationParams(items);
    let createdCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    const results = await Promise.allSettled(
      dedupedItems.map((item) => this.createNotificationWithStatus(item)),
    );

    for (const result of results) {
      if (result.status === 'fulfilled') {
        if (result.value.created) {
          createdCount += 1;
        } else {
          skippedCount += 1;
        }
      } else {
        failedCount += 1;
        this.logger.warn(
          `Failed to persist notification: ${
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason)
          }`,
        );
      }
    }

    return { createdCount, skippedCount, failedCount };
  }

  private async createNotificationWithStatus(params: CreateNotificationParams) {
    const idempotencyKey = params.idempotencyKey?.trim() || undefined;

    try {
      const notification = await this.prisma.notification.create({
        data: {
          recipientId: params.recipientId,
          type: params.type,
          title: params.title,
          message: params.message,
          data: params.data,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        },
      });

      this.emitBestEffort(params.recipientId, notification);

      return { notification, created: true };
    } catch (error) {
      if (idempotencyKey && isPrismaUniqueConstraintError(error)) {
        const existing = await this.prisma.notification.findUnique({
          where: { idempotencyKey },
        });
        if (existing) {
          return { notification: existing, created: false };
        }
      }
      throw error;
    }
  }

  private emitBestEffort(recipientId: string, notification: unknown): void {
    try {
      this.gateway.emitToUser(recipientId, notification);
    } catch (error) {
      this.logger.warn(
        `Notification socket emit failed for user ${recipientId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async getUserNotifications(userId: string, page = 1, limit = 10) {
    const skip = (page - 1) * limit;

    const [notifications, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where: { recipientId: userId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),

      this.prisma.notification.count({
        where: { recipientId: userId },
      }),

      this.prisma.notification.count({
        where: {
          recipientId: userId,
          readAt: null,
        },
      }),
    ]);

    return {
      data: notifications,
      meta: {
        page,
        limit,
        total,
        unreadCount,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getUnreadCount(userId: string) {
    return this.prisma.notification.count({
      where: {
        recipientId: userId,
        readAt: null,
      },
    });
  }

  async markAsRead(notificationId: string, userId: string) {
    return this.prisma.notification.updateMany({
      where: {
        id: notificationId,
        recipientId: userId,
        readAt: null,
      },
      data: {
        readAt: new Date(),
      },
    });
  }

  async markAllAsRead(userId: string) {
    return this.prisma.notification.updateMany({
      where: {
        recipientId: userId,
        readAt: null,
      },
      data: {
        readAt: new Date(),
      },
    });
  }

  async getApprovalUnreadCount(userId: string) {
    return this.prisma.notification.count({
      where: {
        recipientId: userId,
        type: 'DOCUMENT_APPROVAL_REQUEST',
        readAt: null,
      },
    });
  }

  async getSignatureUnreadCount(userId: string) {
    return this.prisma.notification.count({
      where: {
        recipientId: userId,
        type: { in: [...SIGNATURE_NOTIFICATION_TYPES] },
        readAt: null,
      },
    });
  }
}

function deduplicateNotificationParams(
  items: CreateNotificationParams[],
): CreateNotificationParams[] {
  const seenRecipients = new Set<string>();
  const seenKeys = new Set<string>();
  const result: CreateNotificationParams[] = [];

  for (const item of items) {
    const recipientId = item.recipientId?.trim();
    if (!recipientId) continue;

    const idempotencyKey = item.idempotencyKey?.trim();
    if (idempotencyKey) {
      if (seenKeys.has(idempotencyKey)) continue;
      seenKeys.add(idempotencyKey);
    } else {
      const signature = `${recipientId}:${item.type}:${item.title}:${item.message}`;
      if (seenRecipients.has(signature)) continue;
      seenRecipients.add(signature);
    }

    result.push({
      ...item,
      recipientId,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    });
  }

  return result;
}

function isPrismaUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
