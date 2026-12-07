import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ApprovalsService } from '../src/approvals/approvals.service.js';

const roleIds: Record<string, string> = {
  MANAGEMENT: 'role-management',
  DOCUMENT_CONTROL: 'role-document-control',
  USER: 'role-user',
};

function makeStep(stepOrder: number, approverRoleCode: string, overrides = {}) {
  return {
    id: `step-${stepOrder}`,
    approvalRequestId: 'approval-request-1',
    stepOrder,
    stepName: `${approverRoleCode} approval`,
    actionType: 'APPROVAL',
    approverRoleId: roleIds[approverRoleCode],
    assignedUserId: null,
    actedById: null,
    departmentScope: 'ANY_DEPARTMENT',
    specificDepartmentId: null,
    status: 'PENDING',
    comments: null,
    actedAt: null,
    ...overrides,
  };
}

function makeHarness({
  roleCodes = ['MANAGEMENT'],
  revision = true,
  currentStepOrder = 2,
  requestStatus = 'IN_PROGRESS',
  currentStepStatus = 'PENDING',
  workingCopyStatus = 'SUBMITTED',
  sourceVersionObsolete = false,
  assignedUserId = null,
  departmentScope = 'ANY_DEPARTMENT',
  userDepartmentId = 'department-1',
  documentDepartmentId = 'department-1',
} = {}) {
  const steps = [
    makeStep(1, 'DOCUMENT_CONTROL'),
    makeStep(2, 'MANAGEMENT'),
  ].map((step) => {
    if (step.stepOrder < currentStepOrder) {
      return { ...step, status: 'APPROVED' };
    }
    return step.stepOrder === currentStepOrder
      ? {
          ...step,
          status: currentStepStatus,
          assignedUserId,
          departmentScope,
          ...(departmentScope === 'SPECIFIC_DEPARTMENT'
            ? { specificDepartmentId: 'department-1' }
            : {}),
        }
      : step;
  });
  const user = {
    id: 'approver-1',
    fullName: 'Test Approver',
    isActive: true,
    departmentId: userDepartmentId,
    userRoles: roleCodes.map((code) => ({ role: { id: roleIds[code], code } })),
  };
  const approvalRequest = {
    id: 'approval-request-1',
    documentId: 'document-1',
    status: requestStatus,
    currentStepOrder,
    revisionType: revision ? 'MINOR' : null,
    publishedVersionId: null,
    documentDate: new Date('2026-01-01T00:00:00.000Z'),
    expiredAt: null,
    changeNotes: 'Changes for approval',
    document: { id: 'document-1', departmentId: documentDepartmentId },
    steps,
    workingCopy: revision
      ? {
          id: 'working-copy-1',
          documentId: 'document-1',
          status: workingCopyStatus,
          sourceVersion: { isObsolete: sourceVersionObsolete },
        }
      : null,
  };

  const tx = {
    user: { findUnique: vi.fn().mockResolvedValue(user) },
    approvalRequest: {
      findUnique: vi.fn().mockResolvedValue(approvalRequest),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    approvalStepInstance: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    workingCopy: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    approvalActionLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const auditLog = { log: vi.fn().mockResolvedValue(undefined) };
  const documentsService = {
    publishWorkingCopyInTransaction: vi
      .fn()
      .mockResolvedValue({ version: { id: 'published-version-1' } }),
  };
  const service = new ApprovalsService(
    prisma as never,
    auditLog as never,
    documentsService as never,
  );

  return {
    service,
    tx,
    auditLog,
    documentsService,
  };
}

describe('ApprovalsService.approveStep role validation', () => {
  it('allows a MANAGEMENT-only approver to approve the configured MANAGEMENT revision step and publish it', async () => {
    const { service, tx, auditLog, documentsService } = makeHarness({
      roleCodes: ['MANAGEMENT'],
    });

    const result = await service.approveStep(
      'approval-request-1',
      { comments: 'Approved' },
      'approver-1',
    );

    expect(result.data.stepOrder).toBe(2);
    expect(result.data.status).toBe('APPROVED');
    expect(tx.approvalStepInstance.updateMany).toHaveBeenCalledOnce();
    expect(tx.workingCopy.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'working-copy-1',
        documentId: 'document-1',
        status: 'SUBMITTED',
      },
      data: { status: 'PUBLISHED' },
    });
    expect(
      documentsService.publishWorkingCopyInTransaction,
    ).toHaveBeenCalledOnce();
    expect(auditLog.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'APPROVAL_STEP_APPROVED' }),
    );
  });

  it('rejects a DOCUMENT_CONTROL-only user at a MANAGEMENT revision step', async () => {
    const { service, tx } = makeHarness({ roleCodes: ['DOCUMENT_CONTROL'] });

    await expect(
      service.approveStep('approval-request-1', {}, 'approver-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.approvalStepInstance.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a MANAGEMENT-only user at a DOCUMENT_CONTROL revision step', async () => {
    const { service, tx } = makeHarness({
      roleCodes: ['MANAGEMENT'],
      currentStepOrder: 1,
    });

    await expect(
      service.approveStep('approval-request-1', {}, 'approver-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.approvalStepInstance.updateMany).not.toHaveBeenCalled();
  });

  it('allows DOCUMENT_CONTROL to approve a revision step assigned to DOCUMENT_CONTROL', async () => {
    const { service, tx, documentsService } = makeHarness({
      roleCodes: ['DOCUMENT_CONTROL'],
      currentStepOrder: 1,
    });

    const result = await service.approveStep(
      'approval-request-1',
      {},
      'approver-1',
    );

    expect(result.data.stepOrder).toBe(1);
    expect(result.data.nextStep).toEqual({
      stepOrder: 2,
      stepName: 'MANAGEMENT approval',
    });
    expect(tx.approvalStepInstance.updateMany).toHaveBeenCalledOnce();
    expect(
      documentsService.publishWorkingCopyInTransaction,
    ).not.toHaveBeenCalled();
  });

  it('checks every assigned role, including users with multiple roles', async () => {
    const { service, tx } = makeHarness({ roleCodes: ['USER', 'MANAGEMENT'] });

    await expect(
      service.approveStep('approval-request-1', {}, 'approver-1'),
    ).resolves.toMatchObject({ data: { stepOrder: 2 } });
    expect(tx.approvalStepInstance.updateMany).toHaveBeenCalledOnce();
  });

  it('still rejects a matching approver when the request is not IN_PROGRESS', async () => {
    const { service, tx } = makeHarness({ requestStatus: 'APPROVED' });

    await expect(
      service.approveStep('approval-request-1', {}, 'approver-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.approvalStepInstance.updateMany).not.toHaveBeenCalled();
  });

  it('still rejects a matching approver when the current step is not PENDING', async () => {
    const { service, tx } = makeHarness({ currentStepStatus: 'APPROVED' });

    await expect(
      service.approveStep('approval-request-1', {}, 'approver-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.approvalStepInstance.updateMany).not.toHaveBeenCalled();
  });

  it('keeps ordinary approval authorization tied to approverRoleId', async () => {
    const allowed = makeHarness({ revision: false, roleCodes: ['MANAGEMENT'] });
    await expect(
      allowed.service.approveStep('approval-request-1', {}, 'approver-1'),
    ).resolves.toMatchObject({ data: { stepOrder: 2 } });

    const denied = makeHarness({
      revision: false,
      roleCodes: ['DOCUMENT_CONTROL'],
    });
    await expect(
      denied.service.approveStep('approval-request-1', {}, 'approver-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(denied.tx.approvalStepInstance.updateMany).not.toHaveBeenCalled();
  });

  it('continues to validate revision Working Copy integrity after role authorization', async () => {
    const { service, tx, documentsService } = makeHarness({
      roleCodes: ['MANAGEMENT'],
      workingCopyStatus: 'PUBLISHED',
    });

    await expect(
      service.approveStep('approval-request-1', {}, 'approver-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.approvalStepInstance.updateMany).not.toHaveBeenCalled();
    expect(
      documentsService.publishWorkingCopyInTransaction,
    ).not.toHaveBeenCalled();
  });

  it('keeps assignment and department-scope checks on ordinary approvals', async () => {
    const assignedElsewhere = makeHarness({
      revision: false,
      roleCodes: ['MANAGEMENT'],
      assignedUserId: 'another-user',
    });
    await expect(
      assignedElsewhere.service.approveStep(
        'approval-request-1',
        {},
        'approver-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const wrongDepartment = makeHarness({
      revision: false,
      roleCodes: ['MANAGEMENT'],
      departmentScope: 'DOCUMENT_DEPARTMENT',
      userDepartmentId: 'department-2',
      documentDepartmentId: 'department-1',
    });
    await expect(
      wrongDepartment.service.approveStep(
        'approval-request-1',
        {},
        'approver-1',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
