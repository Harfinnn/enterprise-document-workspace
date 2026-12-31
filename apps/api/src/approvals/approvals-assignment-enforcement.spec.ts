import { ForbiddenException } from '@nestjs/common';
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
  RevisionType,
} from '../generated/prisma/enums.js';

const ROLE_MGMT = { id: 'role-mgmt', code: 'MANAGEMENT', name: 'Management' };
const ROLE_DC = {
  id: 'role-dc',
  code: 'DOCUMENT_CONTROL',
  name: 'Document Control',
};

function createTestHarness() {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'locked-1' }]),
    user: { findUnique: vi.fn() },
    approvalRequest: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      findUnique: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    approvalStepInstance: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    approvalActionLog: {
      create: vi.fn().mockResolvedValue({ id: 'log-1' }),
    },
    workingCopy: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };

  const prisma = {
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    role: {
      findMany: vi.fn(),
    },
    workingCopy: {
      findFirst: vi.fn(),
    },
    approvalWorkflow: {
      findMany: vi.fn(),
    },
    approvalRequest: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaService;

  const auditLog = {
    log: vi.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;

  const documentsService = {
    publishWorkingCopyInTransaction: vi.fn().mockResolvedValue({
      version: { id: 'ver-1' },
    }),
  } as unknown as DocumentsService;

  const settingsService = {
    getBooleanSetting: vi.fn().mockResolvedValue(true),
  } as unknown as SettingsService;

  const notificationsService = {
    createNotification: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsService;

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

  return {
    service,
    tx,
    prisma,
    auditLog,
    notificationsService,
    approvalNotificationService,
  };
}

function makeStepInstance(overrides: Record<string, unknown> = {}) {
  return {
    id: 'step-inst-1',
    stepOrder: 1,
    stepName: 'Review Management',
    actionType: ApprovalActionType.APPROVAL,
    approverRoleId: ROLE_MGMT.id,
    approverRole: ROLE_MGMT,
    assignedUserId: 'user-assigned',
    assignedUser: { id: 'user-assigned', fullName: 'Assigned Manager' },
    actedById: null,
    actedBy: null,
    departmentScope: 'DOCUMENT_DEPARTMENT',
    specificDepartmentId: null,
    status: 'PENDING',
    comments: null,
    actedAt: null,
    ...overrides,
  };
}

function makeRequest(overrides: Record<string, unknown> = {}) {
  return {
    id: 'req-1',
    status: 'IN_PROGRESS',
    submittedAt: new Date(),
    completedAt: null,
    documentDate: new Date(),
    expiredAt: null,
    revisionType: RevisionType.MINOR,
    changeNotes: 'Update SOP',
    currentStepOrder: 1,
    workflowName: 'SOP Approval',
    workflowVersion: 1,
    documentId: 'doc-1',
    document: {
      id: 'doc-1',
      documentNumber: 'SOP-001',
      title: 'SOP Utama',
      workspaceType: 'DEPARTMENT',
      departmentId: 'dept-a',
      department: { id: 'dept-a', name: 'Dept A' },
      documentType: { id: 'dt-1', name: 'SOP', code: 'SOP' },
    },
    submittedById: 'submitter-1',
    submittedBy: {
      id: 'submitter-1',
      fullName: 'Dept Head',
      email: 'head@example.com',
    },
    workflow: { id: 'wf-1', name: 'SOP Approval', version: 1 },
    workingCopy: {
      id: 'wc-1',
      originalFileName: 'sop.docx',
      status: 'SUBMITTED',
      createdById: 'submitter-1',
      documentId: 'doc-1',
      sourceVersion: { isObsolete: false },
    },
    publishedVersionId: null,
    steps: [makeStepInstance()],
    actionLogs: [],
    ...overrides,
  };
}

describe('ApprovalsService - Tahap 2 assignment & scope enforcement', () => {
  it('snapshots ApprovalStep.assignedUserId to ApprovalStepInstance and notifies only the assigned user', async () => {
    const { service, tx, prisma, approvalNotificationService } =
      createTestHarness();

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'submitter-1',
      isActive: true,
      departmentId: 'dept-a',
      userRoles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
    } as never);

    vi.mocked(prisma.workingCopy.findFirst).mockResolvedValue({
      id: 'wc-1',
      documentId: 'doc-1',
      createdById: 'submitter-1',
      status: 'DRAFT',
      document: {
        id: 'doc-1',
        documentNumber: 'SOP-001',
        title: 'SOP Utama',
        status: 'ACTIVE',
        workspaceType: 'DEPARTMENT',
        classification: DocumentClassification.INTERNAL,
        ownerId: 'submitter-1',
        departmentId: 'dept-a',
        documentTypeId: 'dt-1',
      },
    } as never);

    vi.mocked(prisma.approvalWorkflow.findMany).mockResolvedValue([
      {
        id: 'wf-1',
        name: 'SOP Approval',
        version: 1,
        steps: [
          {
            stepOrder: 1,
            name: 'Review Management',
            actionType: ApprovalActionType.APPROVAL,
            approverRoleId: ROLE_MGMT.id,
            assignedUserId: 'user-assigned',
            departmentScope: 'DOCUMENT_DEPARTMENT',
            specificDepartmentId: null,
          },
        ],
      },
    ] as never);

    tx.approvalRequest.create.mockResolvedValue({
      id: 'req-1',
      status: 'IN_PROGRESS',
      submittedAt: new Date(),
      documentDate: new Date('2026-12-30'),
      expiredAt: null,
      revisionType: RevisionType.MINOR,
      changeNotes: 'Perubahan minor',
    });

    vi.mocked(prisma.user.findMany).mockResolvedValue([
      {
        id: 'user-assigned',
        departmentId: 'dept-b',
        userRoles: [{ role: ROLE_MGMT }],
      },
    ] as never);

    await service.submitApproval(
      'doc-1',
      'wc-1',
      {
        documentDate: '2026-12-30',
        revisionType: RevisionType.MINOR,
        changeNotes: 'Perubahan minor',
      },
      'submitter-1',
    );

    expect(tx.approvalStepInstance.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          approverRoleId: ROLE_MGMT.id,
          assignedUserId: 'user-assigned',
          departmentScope: 'DOCUMENT_DEPARTMENT',
          specificDepartmentId: null,
        }),
      ],
    });

    expect(prisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isActive: true, id: 'user-assigned' },
      }),
    );

    expect(approvalNotificationService.notifyEvent).toHaveBeenCalledTimes(1);
    expect(approvalNotificationService.notifyEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'APPROVAL_ASSIGNED',
        recipientIds: ['user-assigned'],
      }),
    );
  });

  it('shows revision task in inbox ONLY to assignedUserId and hides it from other users with the same role', async () => {
    const { service, prisma } = createTestHarness();
    const request = makeRequest();

    vi.mocked(prisma.approvalRequest.findMany)
      .mockResolvedValueOnce([request] as never)
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([request] as never)
      .mockResolvedValueOnce([] as never);

    // Assigned user (even from another department) can see task
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'user-assigned',
      isActive: true,
      departmentId: 'dept-b',
      userRoles: [{ role: ROLE_MGMT }],
    } as never);

    const assignedInbox = await service.getInbox('user-assigned');
    expect(assignedInbox.total).toBe(1);
    expect(assignedInbox.data[0].id).toBe('req-1');

    // Other user with same MANAGEMENT role cannot see task
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'user-other',
      isActive: true,
      departmentId: 'dept-a',
      userRoles: [{ role: ROLE_MGMT }],
    } as never);

    const otherInbox = await service.getInbox('user-other');
    expect(otherInbox.total).toBe(0);
  });

  it('blocks other user with same role from approve, reject, return, and rollback on assigned revision request', async () => {
    const { service, tx } = createTestHarness();

    tx.user.findUnique.mockResolvedValue({
      id: 'user-other',
      fullName: 'Other Manager',
      isActive: true,
      departmentId: 'dept-a',
      userRoles: [{ role: ROLE_MGMT }],
    });

    tx.approvalRequest.findUnique.mockResolvedValue(
      makeRequest({
        currentStepOrder: 2,
        steps: [
          makeStepInstance({
            id: 'step-1',
            stepOrder: 1,
            status: 'APPROVED',
            assignedUserId: 'user-dc',
            approverRoleId: ROLE_DC.id,
            approverRole: ROLE_DC,
          }),
          makeStepInstance({
            id: 'step-2',
            stepOrder: 2,
            status: 'PENDING',
            assignedUserId: 'user-assigned',
          }),
        ],
      }),
    );

    await expect(
      service.approveStep('req-1', { comments: 'ok' }, 'user-other'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.rejectStep('req-1', { comments: 'no' }, 'user-other'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.returnToSubmitter('req-1', { comments: 'fix' }, 'user-other'),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.rollbackToPreviousStep(
        'req-1',
        { targetStepOrder: 1, comments: 'back' },
        'user-other',
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows assigned MANAGEMENT user to reject revision request without DOCUMENT_CONTROL role', async () => {
    const { service, tx, prisma } = createTestHarness();

    tx.user.findUnique.mockResolvedValue({
      id: 'user-assigned',
      fullName: 'Assigned Manager',
      isActive: true,
      departmentId: 'dept-b',
      userRoles: [{ role: ROLE_MGMT }],
    });
    tx.approvalRequest.findUnique.mockResolvedValue(makeRequest());
    vi.mocked(prisma.approvalRequest.findUnique).mockResolvedValue({
      submittedById: 'submitter-1',
      document: { id: 'doc-1', documentNumber: 'SOP-001', title: 'SOP Utama' },
    } as never);

    const result = await service.rejectStep(
      'req-1',
      { comments: 'Perlu revisi besar' },
      'user-assigned',
    );
    expect(result.data.status).toBe('REJECTED');
  });

  it('enforces departmentScope consistently on legacy role-based MANAGEMENT revision step', async () => {
    const { service, prisma, tx } = createTestHarness();
    const legacyRequest = makeRequest({
      steps: [
        makeStepInstance({
          assignedUserId: null,
          assignedUser: null,
          departmentScope: 'DOCUMENT_DEPARTMENT',
          approverRoleId: ROLE_MGMT.id,
          approverRole: ROLE_MGMT,
        }),
      ],
    });

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'mgmt-other-dept',
      isActive: true,
      departmentId: 'dept-b',
      userRoles: [{ role: ROLE_MGMT }],
    } as never);
    vi.mocked(prisma.approvalRequest.findMany)
      .mockResolvedValueOnce([legacyRequest] as never)
      .mockResolvedValueOnce([] as never);

    const inbox = await service.getInbox('mgmt-other-dept');
    expect(inbox.total).toBe(0);

    tx.user.findUnique.mockResolvedValue({
      id: 'mgmt-other-dept',
      fullName: 'Mgmt Dept B',
      isActive: true,
      departmentId: 'dept-b',
      userRoles: [{ role: ROLE_MGMT }],
    });
    tx.approvalRequest.findUnique.mockResolvedValue(legacyRequest);

    await expect(
      service.approveStep('req-1', { comments: 'ok' }, 'mgmt-other-dept'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('fails closed (no notification fallback) when assigned user becomes inactive', async () => {
    const { service, prisma, notificationsService } = createTestHarness();

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'submitter-1',
      isActive: true,
      departmentId: 'dept-a',
      userRoles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
    } as never);

    vi.mocked(prisma.workingCopy.findFirst).mockResolvedValue({
      id: 'wc-1',
      documentId: 'doc-1',
      createdById: 'submitter-1',
      status: 'DRAFT',
      document: {
        id: 'doc-1',
        documentNumber: 'SOP-001',
        title: 'SOP Utama',
        status: 'ACTIVE',
        workspaceType: 'DEPARTMENT',
        classification: DocumentClassification.INTERNAL,
        ownerId: 'submitter-1',
        departmentId: 'dept-a',
        documentTypeId: 'dt-1',
      },
    } as never);

    vi.mocked(prisma.approvalWorkflow.findMany).mockResolvedValue([
      {
        id: 'wf-1',
        name: 'SOP Approval',
        version: 1,
        steps: [
          {
            stepOrder: 1,
            name: 'Review Management',
            actionType: ApprovalActionType.APPROVAL,
            approverRoleId: ROLE_MGMT.id,
            assignedUserId: 'user-inactive',
            departmentScope: 'ANY_DEPARTMENT',
            specificDepartmentId: null,
          },
        ],
      },
    ] as never);

    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'locked-1' }]),
      approvalRequest: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn().mockResolvedValue({
          id: 'req-2',
          status: 'IN_PROGRESS',
          submittedAt: new Date(),
          documentDate: new Date('2026-12-30'),
          expiredAt: null,
          revisionType: RevisionType.MINOR,
          changeNotes: null,
        }),
      },
      workingCopy: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      approvalStepInstance: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    vi.mocked(prisma.$transaction).mockImplementationOnce(
      async (fn: (client: unknown) => unknown) => fn(tx),
    );

    // Query for active assigned user returns empty (inactive user)
    vi.mocked(prisma.user.findMany).mockResolvedValueOnce([] as never);

    await service.submitApproval(
      'doc-1',
      'wc-1',
      {
        documentDate: '2026-12-30',
        revisionType: RevisionType.MINOR,
      },
      'submitter-1',
    );

    expect(notificationsService.createNotification).not.toHaveBeenCalled();
  });

  it('keeps getManagementApprovalHistory working via approverRoleId', async () => {
    const { service, prisma } = createTestHarness();

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      isActive: true,
      userRoles: [{ role: ROLE_MGMT }],
    } as never);
    vi.mocked(prisma.role.findMany).mockResolvedValue([
      ROLE_DC,
      ROLE_MGMT,
    ] as never);
    vi.mocked(prisma.approvalRequest.findMany).mockResolvedValue([
      {
        id: 'req-hist',
        status: 'APPROVED',
        completedAt: new Date('2026-12-30T02:00:00Z'),
        workflowName: 'SOP Approval',
        workflowVersion: 1,
        document: { id: 'doc-1', documentNumber: 'SOP-001', title: 'SOP Utama' },
        steps: [
          {
            approverRoleId: ROLE_DC.id,
            stepOrder: 1,
            stepName: 'DC Review',
            status: 'APPROVED',
            actedAt: new Date('2026-12-30T01:00:00Z'),
            approverRole: ROLE_DC,
          },
          {
            approverRoleId: ROLE_MGMT.id,
            stepOrder: 2,
            stepName: 'Mgmt Review',
            status: 'APPROVED',
            actedAt: new Date('2026-12-30T02:00:00Z'),
            approverRole: ROLE_MGMT,
          },
        ],
        actionLogs: [
          {
            id: 'log-2',
            action: 'APPROVE',
            fromStepOrder: 2,
            createdAt: new Date('2026-12-30T02:00:00Z'),
          },
          {
            id: 'log-1',
            action: 'APPROVE',
            fromStepOrder: 1,
            createdAt: new Date('2026-12-30T01:00:00Z'),
          },
        ],
      },
    ] as never);

    const history = await service.getManagementApprovalHistory('user-assigned', {});
    expect(history.total).toBe(2);
    expect(history.data.map((item) => item.step.approverRoleCode)).toEqual([
      'MANAGEMENT',
      'DOCUMENT_CONTROL',
    ]);
  });
});
