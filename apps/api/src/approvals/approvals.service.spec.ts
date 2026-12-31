import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalsService } from './approvals.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuditLogService } from '../audit/audit-log.service.js';
import type { DocumentsService } from '../documents/documents.service.js';
import type { SettingsService } from '../settings/settings.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { ApprovalWhatsappNotificationService } from './approval-whatsapp-notification.service.js';
import {
  ApprovalActionType,
  DocumentClassification,
} from '../generated/prisma/enums.js';

function createService() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'wf-1' }]),
    approvalWorkflow: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    documentType: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    user: {
      findMany: vi.fn(),
    },
    role: {
      findMany: vi.fn(),
    },
    department: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };

  const prisma = {
    approvalWorkflow: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaService;

  const auditLog = {
    log: vi.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;

  const documentsService = {} as unknown as DocumentsService;
  const settingsService = {} as unknown as SettingsService;
  const notificationsService = {} as unknown as NotificationsService;
  const approvalNotificationService = {
    notifyEvent: vi.fn().mockResolvedValue({
      inAppCreated: 0,
      inAppSkipped: 0,
      whatsappSent: 0,
      whatsappSkipped: 0,
      whatsappFailed: 0,
    }),
  } as unknown as ApprovalWhatsappNotificationService;

  const service = new ApprovalsService(
    prisma,
    auditLog,
    documentsService,
    settingsService,
    notificationsService,
    approvalNotificationService,
  );

  return { service, tx, prisma, auditLog };
}

const baseCreateDto = {
  name: 'SOP Approval',
  description: 'Alur persetujuan SOP',
  appliesToAllDocumentTypes: true,
  classifications: [DocumentClassification.INTERNAL],
  documentTypeIds: [],
};

describe('ApprovalsService - Workflow user-based approver (Tahap 1)', () => {
  it('saves assignedUserId and derives approverRoleId for active MANAGEMENT user with approval.execute', async () => {
    const { service, tx, auditLog } = createService();
    const userId = '11111111-1111-4111-8111-111111111111';
    const roleId = '22222222-2222-4222-8222-222222222222';

    tx.user.findMany.mockResolvedValue([
      {
        id: userId,
        isActive: true,
        userRoles: [
          {
            role: {
              id: roleId,
              code: 'MANAGEMENT',
              rolePermissions: [{ permission: { code: 'approval.execute' } }],
            },
          },
        ],
      },
    ]);

    tx.approvalWorkflow.create.mockImplementation(async ({ data }) => ({
      id: 'wf-1',
      ...data,
      classificationMappings: [{ classification: DocumentClassification.INTERNAL }],
      documentTypeMappings: [],
      steps: data.steps.create.map(
        (step: Record<string, unknown>, index: number) => ({
          id: `step-${index + 1}`,
          ...step,
          approverRole: { id: roleId, code: 'MANAGEMENT', name: 'Management' },
          assignedUser: {
            id: userId,
            fullName: 'Budi Manager',
            email: 'budi@example.com',
            department: null,
          },
          specificDepartment: null,
        }),
      ),
    }));

    const result = await service.createWorkflow(
      {
        ...baseCreateDto,
        steps: [
          {
            stepOrder: 1,
            name: 'Review Management',
            actionType: ApprovalActionType.APPROVAL,
            assignedUserId: userId,
          },
        ],
      },
      'actor-1',
    );

    expect(tx.approvalWorkflow.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          steps: {
            create: [
              expect.objectContaining({
                assignedUserId: userId,
                approverRoleId: roleId,
              }),
            ],
          },
        }),
      }),
    );
    expect(result.data.steps[0].assignedUserId).toBe(userId);
    expect(result.data.steps[0].approverRoleId).toBe(roleId);
    expect(auditLog.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'APPROVAL_WORKFLOW_CREATED',
        metadata: expect.objectContaining({
          steps: [
            expect.objectContaining({
              assignedUserId: userId,
              approverRoleId: roleId,
            }),
          ],
        }),
      }),
    );
  });

  it('rejects inactive approver user', async () => {
    const { service, tx } = createService();
    const userId = '11111111-1111-4111-8111-111111111111';

    tx.user.findMany.mockResolvedValue([
      {
        id: userId,
        isActive: false,
        userRoles: [
          {
            role: {
              id: 'role-dc',
              code: 'DOCUMENT_CONTROL',
              rolePermissions: [{ permission: { code: 'approval.execute' } }],
            },
          },
        ],
      },
    ]);

    await expect(
      service.createWorkflow(
        {
          ...baseCreateDto,
          steps: [
            {
              stepOrder: 1,
              name: 'Review DC',
              actionType: ApprovalActionType.APPROVAL,
              assignedUserId: userId,
            },
          ],
        },
        'actor-1',
      ),
    ).rejects.toThrow(BadRequestException);
    expect(tx.approvalWorkflow.create).not.toHaveBeenCalled();
  });

  it('rejects approver user without approval.execute permission', async () => {
    const { service, tx } = createService();
    const userId = '11111111-1111-4111-8111-111111111111';

    tx.user.findMany.mockResolvedValue([
      {
        id: userId,
        isActive: true,
        userRoles: [
          {
            role: {
              id: 'role-mgmt',
              code: 'MANAGEMENT',
              rolePermissions: [{ permission: { code: 'approval.read' } }],
            },
          },
        ],
      },
    ]);

    await expect(
      service.createWorkflow(
        {
          ...baseCreateDto,
          steps: [
            {
              stepOrder: 1,
              name: 'Review Management',
              actionType: ApprovalActionType.APPROVAL,
              assignedUserId: userId,
            },
          ],
        },
        'actor-1',
      ),
    ).rejects.toThrow(/approval\.execute/);
    expect(tx.approvalWorkflow.create).not.toHaveBeenCalled();
  });

  it('rejects approver user whose role is neither MANAGEMENT nor DOCUMENT_CONTROL', async () => {
    const { service, tx } = createService();
    const userId = '11111111-1111-4111-8111-111111111111';

    tx.user.findMany.mockResolvedValue([
      {
        id: userId,
        isActive: true,
        userRoles: [
          {
            role: {
              id: 'role-staff',
              code: 'STAFF',
              rolePermissions: [{ permission: { code: 'approval.execute' } }],
            },
          },
        ],
      },
    ]);

    await expect(
      service.createWorkflow(
        {
          ...baseCreateDto,
          steps: [
            {
              stepOrder: 1,
              name: 'Review Staff',
              actionType: ApprovalActionType.APPROVAL,
              assignedUserId: userId,
            },
          ],
        },
        'actor-1',
      ),
    ).rejects.toThrow(/MANAGEMENT atau DOCUMENT_CONTROL/);
    expect(tx.approvalWorkflow.create).not.toHaveBeenCalled();
  });

  it('reads legacy workflow with assignedUserId = null without losing approverRoleId', async () => {
    const { service, prisma } = createService();
    const roleId = '22222222-2222-4222-8222-222222222222';
    const workflow = {
      id: 'wf-legacy',
      name: 'Legacy Workflow',
      description: null,
      version: 1,
      isActive: true,
      appliesToAllDocumentTypes: true,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      classificationMappings: [{ classification: DocumentClassification.INTERNAL }],
      documentTypeMappings: [],
      steps: [
        {
          id: 'step-1',
          stepOrder: 1,
          name: 'Legacy Review',
          actionType: ApprovalActionType.APPROVAL,
          approverRoleId: roleId,
          approverRole: {
            id: roleId,
            code: 'DOCUMENT_CONTROL',
            name: 'Document Control',
          },
          assignedUserId: null,
          assignedUser: null,
          departmentScope: 'ANY_DEPARTMENT',
          specificDepartment: null,
        },
      ],
      _count: { requests: 3 },
    };

    vi.mocked(prisma.approvalWorkflow.findMany).mockResolvedValue([workflow] as never);
    vi.mocked(prisma.approvalWorkflow.findUnique).mockResolvedValue(workflow as never);

    const listResult = await service.getWorkflows();
    expect(listResult.data[0].steps[0]).toMatchObject({
      approverRoleId: roleId,
      assignedUserId: null,
      assignedUser: null,
    });

    const detailResult = await service.getWorkflowDetail('wf-legacy');
    expect(detailResult.data.steps[0]).toMatchObject({
      approverRoleId: roleId,
      assignedUserId: null,
      assignedUser: null,
    });
  });
});
