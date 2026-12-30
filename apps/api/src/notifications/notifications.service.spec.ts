import { describe, expect, it, vi } from 'vitest';

import {
  NotificationsService,
  SIGNATURE_NOTIFICATION_TYPES,
} from './notifications.service.js';
import { parseNotificationCorsOrigins } from './notifications.gateway.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { NotificationsGateway } from './notifications.gateway.js';

function createService() {
  const prisma = {
    notification: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
    },
  };
  const gateway = {
    emitToUser: vi.fn(),
  };

  const service = new NotificationsService(
    prisma as unknown as PrismaService,
    gateway as unknown as NotificationsGateway,
  );

  return { service, prisma, gateway };
}

describe('NotificationsService', () => {
  it('persists notification first and then emits via Socket.IO', async () => {
    const { service, prisma, gateway } = createService();
    const saved = {
      id: 'notif-1',
      recipientId: 'user-1',
      type: 'SIGNATURE_REQUEST_SUBMITTED',
      title: 'Pengajuan baru',
      message: 'Ada pengajuan baru',
      data: { requestId: 'req-1' },
      idempotencyKey: 'sig:req-1:submitted:user-1',
      readAt: null,
      createdAt: new Date(),
    };
    const order: string[] = [];
    prisma.notification.create.mockImplementation(async () => {
      order.push('db');
      return saved;
    });
    gateway.emitToUser.mockImplementation(() => {
      order.push('ws');
    });

    const result = await service.createNotification({
      recipientId: 'user-1',
      type: 'SIGNATURE_REQUEST_SUBMITTED',
      title: 'Pengajuan baru',
      message: 'Ada pengajuan baru',
      data: { requestId: 'req-1' },
      idempotencyKey: 'sig:req-1:submitted:user-1',
    });

    expect(order).toEqual(['db', 'ws']);
    expect(result).toEqual(saved);
    expect(gateway.emitToUser).toHaveBeenCalledWith('user-1', saved);
  });

  it('skips duplicate creation and does not re-emit WebSocket on P2002 idempotency conflict', async () => {
    const { service, prisma, gateway } = createService();
    const existing = {
      id: 'notif-existing',
      recipientId: 'user-1',
      idempotencyKey: 'sig:req-1:submitted:user-1',
    };
    prisma.notification.create.mockRejectedValue({ code: 'P2002' });
    prisma.notification.findUnique.mockResolvedValue(existing);

    const result = await service.createNotification({
      recipientId: 'user-1',
      type: 'SIGNATURE_REQUEST_SUBMITTED',
      title: 'Pengajuan baru',
      message: 'Ada pengajuan baru',
      idempotencyKey: 'sig:req-1:submitted:user-1',
    });

    expect(result).toEqual(existing);
    expect(gateway.emitToUser).not.toHaveBeenCalled();
  });

  it('succeeds even when WebSocket emit fails (best-effort delivery)', async () => {
    const { service, prisma, gateway } = createService();
    const saved = { id: 'notif-2', recipientId: 'user-1' };
    prisma.notification.create.mockResolvedValue(saved);
    gateway.emitToUser.mockImplementation(() => {
      throw new Error('socket offline');
    });

    const result = await service.createNotification({
      recipientId: 'user-1',
      type: 'SIGNATURE_REQUEST_SUBMITTED',
      title: 'Pengajuan baru',
      message: 'Ada pengajuan baru',
    });

    expect(result).toEqual(saved);
  });

  it('deduplicates batch notifications and reports created, skipped, and failed counts', async () => {
    const { service, prisma, gateway } = createService();
    prisma.notification.create
      .mockResolvedValueOnce({ id: 'n1', recipientId: 'dc-1' })
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockRejectedValueOnce(new Error('db failure'));
    prisma.notification.findUnique.mockResolvedValueOnce({
      id: 'existing-dc-2',
      recipientId: 'dc-2',
    });

    const summary = await service.createNotificationsMany([
      {
        recipientId: 'dc-1',
        type: 'SIGNATURE_REQUEST_SUBMITTED',
        title: 'Baru',
        message: 'Pesan',
        idempotencyKey: 'k1',
      },
      {
        recipientId: 'dc-1',
        type: 'SIGNATURE_REQUEST_SUBMITTED',
        title: 'Baru',
        message: 'Pesan',
        idempotencyKey: 'k1',
      },
      {
        recipientId: 'dc-2',
        type: 'SIGNATURE_REQUEST_SUBMITTED',
        title: 'Baru',
        message: 'Pesan',
        idempotencyKey: 'k2',
      },
      {
        recipientId: 'dc-3',
        type: 'SIGNATURE_REQUEST_SUBMITTED',
        title: 'Baru',
        message: 'Pesan',
        idempotencyKey: 'k3',
      },
    ]);

    expect(summary).toEqual({
      createdCount: 1,
      skippedCount: 1,
      failedCount: 1,
    });
    expect(gateway.emitToUser).toHaveBeenCalledTimes(1);
    expect(gateway.emitToUser).toHaveBeenCalledWith('dc-1', {
      id: 'n1',
      recipientId: 'dc-1',
    });
  });

  it('counts unread signature notifications scoped strictly to recipientId and signature types', async () => {
    const { service, prisma } = createService();
    prisma.notification.count.mockResolvedValue(4);

    const count = await service.getSignatureUnreadCount('dc-1');

    expect(count).toBe(4);
    expect(prisma.notification.count).toHaveBeenCalledWith({
      where: {
        recipientId: 'dc-1',
        type: { in: [...SIGNATURE_NOTIFICATION_TYPES] },
        readAt: null,
      },
    });
  });

  it('enforces recipient isolation when marking a single notification as read', async () => {
    const { service, prisma } = createService();
    prisma.notification.updateMany.mockResolvedValue({ count: 0 });

    await service.markAsRead('notif-of-other-user', 'user-a');

    expect(prisma.notification.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'notif-of-other-user',
        recipientId: 'user-a',
        readAt: null,
      },
      data: {
        readAt: expect.any(Date),
      },
    });
  });
});

describe('parseNotificationCorsOrigins', () => {
  it('parses comma-separated origins from config and trims whitespace', () => {
    expect(
      parseNotificationCorsOrigins(
        'https://edw.example.com, https://admin.example.com ',
      ),
    ).toEqual(['https://edw.example.com', 'https://admin.example.com']);
  });

  it('falls back to localhost dev origins when unset', () => {
    expect(parseNotificationCorsOrigins(undefined)).toEqual([
      'http://localhost:5173',
      'https://localhost:5173',
    ]);
  });
});
