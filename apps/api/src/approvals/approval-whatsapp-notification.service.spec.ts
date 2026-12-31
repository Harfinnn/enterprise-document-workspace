import { describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';

import {
  ApprovalWhatsappNotificationService,
  type ApprovalNotificationEvent,
} from './approval-whatsapp-notification.service.js';
import { ApprovalsService } from './approvals.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { WhatsAppService } from '../whatsapp/whatsapp.service.js';
import type { AuditLogService } from '../audit/audit-log.service.js';
import type { DocumentsService } from '../documents/documents.service.js';
import {
  ApprovalActionType,
  NotificationType,
} from '../generated/prisma/enums.js';

function createWaHarness(options?: {
  approvalEnabled?: boolean;
  webUrl?: string;
  user?: {
    id: string;
    fullName: string;
    isActive: boolean;
    phoneNumber: string | null;
    phoneNumberVerifiedAt: Date | null;
  } | null;
  created?: boolean;
  sendMessageError?: Error;
}) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue(
        options?.user !== undefined
          ? options.user
          : {
              id: 'user-1',
              fullName: 'Budi Approver',
              isActive: true,
              phoneNumber: '081234567890',
              phoneNumberVerifiedAt: new Date('2026-01-01T00:00:00Z'),
            },
      ),
    },
  } as unknown as PrismaService;

  const configService = {
    get: vi.fn((key: string) => {
      if (key === 'EDW_WEB_URL') {
        return options?.webUrl !== undefined
          ? options.webUrl
          : 'https://edw.example.com/';
      }
      return undefined;
    }),
  } as unknown as ConfigService;

  const settingsService = {
    getBooleanSetting: vi
      .fn()
      .mockResolvedValue(options?.approvalEnabled ?? true),
  } as unknown as SettingsService;

  const notificationsService = {
    createNotificationWithResult: vi.fn().mockResolvedValue({
      notification: { id: 'notif-1' },
      created: options?.created ?? true,
    }),
  } as unknown as NotificationsService;

  const whatsAppService = {
    sendMessage: options?.sendMessageError
      ? vi.fn().mockRejectedValue(options.sendMessageError)
      : vi.fn().mockResolvedValue({ success: true, statusCode: 200 }),
  } as unknown as WhatsAppService;

  const service = new ApprovalWhatsappNotificationService(
    prisma,
    configService,
    settingsService,
    notificationsService,
    whatsAppService,
  );

  return {
    service,
    prisma,
    configService,
    settingsService,
    notificationsService,
    whatsAppService,
  };
}

describe('ApprovalWhatsappNotificationService', () => {
  it('sends WhatsApp message with recipient name, doc info, actor, and deep link', async () => {
    const { service, notificationsService, whatsAppService } =
      createWaHarness();

    const result = await service.notifyEvent({
      event: 'APPROVAL_ASSIGNED',
      recipientIds: ['user-1'],
      type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
      title: 'Pengajuan Dokumen Baru',
      message: 'Dokumen SOP-001 menunggu persetujuan.',
      approvalRequestId: 'req-123',
      transitionId: 'log-1',
      documentNumber: 'SOP-001',
      documentTitle: 'Prosedur Keselamatan Kerja',
      stepOrder: 1,
      stepName: 'Review Manager',
      actorName: 'Siti Requester',
    });

    expect(result).toEqual({
      inAppCreated: 1,
      inAppSkipped: 0,
      whatsappSent: 1,
      whatsappSkipped: 0,
      whatsappFailed: 0,
    });

    expect(
      notificationsService.createNotificationWithResult,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: 'user-1',
        idempotencyKey: 'approval:APPROVAL_ASSIGNED:req-123:log-1:user-1',
      }),
    );

    expect(whatsAppService.sendMessage).toHaveBeenCalledTimes(1);
    const [phone, message] = vi.mocked(whatsAppService.sendMessage).mock
      .calls[0];
    expect(phone).toBe('081234567890');
    expect(message).toContain('Budi Approver');
    expect(message).toContain('SOP-001');
    expect(message).toContain('Prosedur Keselamatan Kerja');
    expect(message).toContain('Tahap 1 - Review Manager');
    expect(message).toContain('Siti Requester');
    expect(message).toContain(
      'https://edw.example.com/?approvalRequest=req-123',
    );
  });

  it('skips WhatsApp when phoneNumber is missing', async () => {
    const { service, whatsAppService } = createWaHarness({
      user: {
        id: 'user-1',
        fullName: 'Budi Approver',
        isActive: true,
        phoneNumber: null,
        phoneNumberVerifiedAt: new Date('2026-01-01T00:00:00Z'),
      },
    });

    const result = await service.notifyEvent({
      event: 'APPROVAL_ASSIGNED',
      recipientIds: ['user-1'],
      type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
      title: 'Pengajuan Dokumen Baru',
      message: 'Dokumen SOP-001 menunggu persetujuan.',
      approvalRequestId: 'req-123',
      transitionId: 'log-1',
      documentNumber: 'SOP-001',
      documentTitle: 'Prosedur Keselamatan Kerja',
    });

    expect(result.inAppCreated).toBe(1);
    expect(result.whatsappSent).toBe(0);
    expect(result.whatsappSkipped).toBe(1);
    expect(whatsAppService.sendMessage).not.toHaveBeenCalled();
  });

  it('skips WhatsApp when phoneNumber is not verified', async () => {
    const { service, whatsAppService } = createWaHarness({
      user: {
        id: 'user-1',
        fullName: 'Budi Approver',
        isActive: true,
        phoneNumber: '081234567890',
        phoneNumberVerifiedAt: null,
      },
    });

    const result = await service.notifyEvent({
      event: 'APPROVAL_ASSIGNED',
      recipientIds: ['user-1'],
      type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
      title: 'Pengajuan Dokumen Baru',
      message: 'Dokumen SOP-001 menunggu persetujuan.',
      approvalRequestId: 'req-123',
      transitionId: 'log-1',
      documentNumber: 'SOP-001',
      documentTitle: 'Prosedur Keselamatan Kerja',
    });

    expect(result.inAppCreated).toBe(1);
    expect(result.whatsappSent).toBe(0);
    expect(result.whatsappSkipped).toBe(1);
    expect(whatsAppService.sendMessage).not.toHaveBeenCalled();
  });

  it('does not throw when WhatsApp provider fails', async () => {
    const { service, whatsAppService } = createWaHarness({
      sendMessageError: new Error('ITVault timeout'),
    });

    const result = await service.notifyEvent({
      event: 'APPROVAL_REJECTED',
      recipientIds: ['user-1'],
      type: NotificationType.DOCUMENT_APPROVAL_RESULT,
      title: 'Pengajuan Dokumen Ditolak',
      message: 'Dokumen SOP-001 ditolak.',
      approvalRequestId: 'req-123',
      transitionId: 'log-2',
      documentNumber: 'SOP-001',
      documentTitle: 'Prosedur Keselamatan Kerja',
      actorName: 'Manager A',
      comments: 'Mohon perbaiki lampiran.',
    });

    expect(whatsAppService.sendMessage).toHaveBeenCalledTimes(1);
    expect(result.inAppCreated).toBe(1);
    expect(result.whatsappSent).toBe(0);
    expect(result.whatsappFailed).toBe(1);
  });

  it('deduplicates repeated events and does not resend WhatsApp', async () => {
    const seenKeys = new Set<string>();
    const { service, notificationsService, whatsAppService } =
      createWaHarness();

    vi.mocked(
      notificationsService.createNotificationWithResult,
    ).mockImplementation(async (params) => {
      const key = params.idempotencyKey ?? '';
      if (seenKeys.has(key)) {
        return { notification: { id: 'notif-1' } as never, created: false };
      }
      seenKeys.add(key);
      return { notification: { id: 'notif-1' } as never, created: true };
    });

    const payload = {
      event: 'APPROVAL_COMPLETED' as const,
      recipientIds: ['user-1', 'user-1'],
      type: NotificationType.DOCUMENT_APPROVAL_RESULT,
      title: 'Dokumen Disetujui',
      message: 'Dokumen selesai disetujui.',
      approvalRequestId: 'req-123',
      transitionId: 'log-final',
      documentNumber: 'SOP-001',
      documentTitle: 'Prosedur Keselamatan Kerja',
      actorName: 'Director',
    };

    const first = await service.notifyEvent(payload);
    const second = await service.notifyEvent(payload);

    expect(first.inAppCreated).toBe(1);
    expect(first.whatsappSent).toBe(1);
    expect(second.inAppCreated).toBe(0);
    expect(second.inAppSkipped).toBe(1);
    expect(second.whatsappSent).toBe(0);
    expect(whatsAppService.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('skips both in-app and WhatsApp when notification.approval_enabled is false', async () => {
    const { service, notificationsService, whatsAppService } = createWaHarness({
      approvalEnabled: false,
    });

    const result = await service.notifyEvent({
      event: 'APPROVAL_ASSIGNED',
      recipientIds: ['user-1'],
      type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
      title: 'Pengajuan Dokumen Baru',
      message: 'Test',
      approvalRequestId: 'req-123',
      transitionId: 'log-1',
      documentNumber: 'SOP-001',
      documentTitle: 'Dokumen Uji',
    });

    expect(result).toEqual({
      inAppCreated: 0,
      inAppSkipped: 0,
      whatsappSent: 0,
      whatsappSkipped: 0,
      whatsappFailed: 0,
    });
    expect(
      notificationsService.createNotificationWithResult,
    ).not.toHaveBeenCalled();
    expect(whatsAppService.sendMessage).not.toHaveBeenCalled();
  });

  it('formats distinct messages and deep links for all four events', () => {
    const { service } = createWaHarness();
    const events: Array<{ event: ApprovalNotificationEvent; keyword: string }> =
      [
        { event: 'APPROVAL_ASSIGNED', keyword: 'menunggu persetujuan Anda' },
        {
          event: 'APPROVAL_ROLLBACK',
          keyword: 'dikembalikan ke tahap Anda',
        },
        { event: 'APPROVAL_REJECTED', keyword: 'telah ditolak' },
        {
          event: 'APPROVAL_COMPLETED',
          keyword: 'telah selesai dan disetujui',
        },
      ];

    for (const { event, keyword } of events) {
      const approvalUrl = service.buildApprovalUrl('req-xyz');
      const text = service.formatWhatsAppMessage({
        event,
        recipientName: 'Rina',
        documentNumber: 'IK-007',
        documentTitle: 'Instruksi Kerja IT',
        stepOrder: 2,
        stepName: 'Review DC',
        actorName: 'Hendra',
        comments: 'Catatan uji',
        approvalUrl,
      });

      expect(text).toContain('Rina');
      expect(text).toContain('IK-007');
      expect(text).toContain('Instruksi Kerja IT');
      expect(text).toContain('Hendra');
      expect(text).toContain(keyword);
      expect(text).toContain(
        'https://edw.example.com/?approvalRequest=req-xyz',
      );
    }
  });
});

describe('ApprovalsService - WhatsApp notification integration', () => {
  it('succeeds and notifies only assigned approver on rollback even if WA provider fails', async () => {
    const ROLE_MGMT = { id: 'role-mgmt', code: 'MANAGEMENT' };
    const ROLE_DC = { id: 'role-dc', code: 'DOCUMENT_CONTROL' };

    const tx = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'actor-dc',
          fullName: 'DC Reviewer',
          isActive: true,
          departmentId: 'dept-1',
          userRoles: [{ role: ROLE_DC }],
        }),
      },
      approvalRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'req-1',
          status: 'IN_PROGRESS',
          currentStepOrder: 2,
          revisionType: null,
          document: {
            id: 'doc-1',
            documentNumber: 'SOP-101',
            title: 'SOP Pengarsipan',
            departmentId: 'dept-1',
          },
          steps: [
            {
              stepOrder: 1,
              stepName: 'Review Management',
              status: 'APPROVED',
              approverRoleId: ROLE_MGMT.id,
              approverRole: ROLE_MGMT,
              assignedUserId: 'assigned-user-1',
              departmentScope: 'DOCUMENT_DEPARTMENT',
              specificDepartmentId: null,
            },
            {
              stepOrder: 2,
              stepName: 'Verifikasi DC',
              status: 'PENDING',
              approverRoleId: ROLE_DC.id,
              approverRole: ROLE_DC,
              assignedUserId: 'actor-dc',
              departmentScope: 'ANY_DEPARTMENT',
              specificDepartmentId: null,
            },
          ],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      approvalStepInstance: {
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
      },
      approvalActionLog: {
        create: vi.fn().mockResolvedValue({ id: 'log-rollback-1' }),
      },
    };

    const prisma = {
      user: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'assigned-user-1',
            departmentId: 'dept-1',
            userRoles: [{ role: ROLE_MGMT }],
          },
        ]),
        findUnique: vi.fn().mockResolvedValue({
          id: 'assigned-user-1',
          fullName: 'Assigned Manager',
          isActive: true,
          phoneNumber: '081234567890',
          phoneNumberVerifiedAt: new Date('2026-01-01T00:00:00Z'),
        }),
      },
      $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) =>
        fn(tx),
      ),
    } as unknown as PrismaService;

    const auditLog = {
      log: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;

    const configService = {
      get: vi.fn((key: string) =>
        key === 'EDW_WEB_URL' ? 'https://edw.example.com' : undefined,
      ),
    } as unknown as ConfigService;

    const settingsService = {
      getBooleanSetting: vi.fn().mockResolvedValue(true),
    } as unknown as SettingsService;

    const notificationsService = {
      createNotification: vi.fn(),
      createNotificationWithResult: vi.fn().mockResolvedValue({
        notification: { id: 'notif-rollback-1' },
        created: true,
      }),
    } as unknown as NotificationsService;

    const whatsAppService = {
      sendMessage: vi.fn().mockRejectedValue(new Error('Provider down')),
    } as unknown as WhatsAppService;

    const waNotificationService = new ApprovalWhatsappNotificationService(
      prisma,
      configService,
      settingsService,
      notificationsService,
      whatsAppService,
    );

    const approvalsService = new ApprovalsService(
      prisma,
      auditLog,
      {} as DocumentsService,
      settingsService,
      notificationsService,
      waNotificationService,
    );

    const response = await approvalsService.rollbackToPreviousStep(
      'req-1',
      { targetStepOrder: 1, comments: 'Perlu revisi ulang pada tahap 1' },
      'actor-dc',
    );

    expect(response.message).toBe(
      'Approval berhasil dikembalikan ke tahapan sebelumnya.',
    );
    expect(response.data.targetStep.stepOrder).toBe(1);
    expect(
      notificationsService.createNotificationWithResult,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: 'assigned-user-1',
        type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
        idempotencyKey:
          'approval:APPROVAL_ROLLBACK:req-1:log-rollback-1:assigned-user-1',
      }),
    );
    expect(whatsAppService.sendMessage).toHaveBeenCalledTimes(1);
    expect(vi.mocked(whatsAppService.sendMessage).mock.calls[0][1]).toContain(
      'https://edw.example.com/?approvalRequest=req-1',
    );
    expect(vi.mocked(whatsAppService.sendMessage).mock.calls[0][1]).toContain(
      'SOP-101',
    );
    expect(ApprovalActionType.APPROVAL).toBe('APPROVAL');
  });
});
