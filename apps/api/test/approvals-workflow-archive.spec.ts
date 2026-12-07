import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ApprovalsService } from '../src/approvals/approvals.service.js';

const workflowId = 'workflow-archive-test';
const actorId = 'workflow-admin';

function makeArchiveHarness({
  archivedAt = null,
  isActive = true,
  inProgressCount = 0,
  actorActive = true,
} = {}) {
  const workflow = {
    id: workflowId,
    name: 'Trial workflow',
    isActive,
    archivedAt,
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: workflowId }]),
    user: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: actorId, isActive: actorActive }),
    },
    approvalWorkflow: {
      findUnique: vi.fn().mockResolvedValue(workflow),
      update: vi.fn().mockImplementation(({ data }) => ({
        ...workflow,
        ...data,
      })),
    },
    approvalRequest: {
      count: vi.fn().mockResolvedValue(inProgressCount),
    },
    approvalStepInstance: { deleteMany: vi.fn() },
    approvalActionLog: { deleteMany: vi.fn() },
  };
  const prisma = {
    $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const auditLog = { log: vi.fn().mockResolvedValue(undefined) };
  const service = new ApprovalsService(
    prisma as never,
    auditLog as never,
    {} as never,
  );

  return { service, prisma, tx, auditLog };
}

describe('Approval workflow archive', () => {
  it('archives an unused workflow and deactivates it transactionally', async () => {
    const { service, prisma, tx, auditLog } = makeArchiveHarness();

    await expect(
      service.archiveWorkflow(workflowId, actorId),
    ).resolves.toMatchObject({
      message: 'Approval Workflow berhasil diarsipkan.',
      data: { isActive: false, archivedAt: expect.any(Date) },
    });

    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.approvalRequest.count).toHaveBeenCalledWith({
      where: { workflowId, status: 'IN_PROGRESS' },
    });
    expect(tx.approvalWorkflow.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: workflowId },
        data: { archivedAt: expect.any(Date), isActive: false },
      }),
    );
    expect(auditLog.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'APPROVAL_WORKFLOW_ARCHIVED',
        entityId: workflowId,
      }),
    );
  });

  it('allows archiving a workflow with completed approval history without touching snapshots or logs', async () => {
    const { service, tx } = makeArchiveHarness({ inProgressCount: 0 });

    await expect(
      service.archiveWorkflow(workflowId, actorId),
    ).resolves.toMatchObject({
      data: { isActive: false },
    });

    expect(tx.approvalWorkflow.update).toHaveBeenCalledTimes(1);
    expect(tx.approvalStepInstance.deleteMany).not.toHaveBeenCalled();
    expect(tx.approvalActionLog.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects archive while an approval request is in progress', async () => {
    const { service, tx, auditLog } = makeArchiveHarness({
      inProgressCount: 1,
    });

    await expect(
      service.archiveWorkflow(workflowId, actorId),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.approvalWorkflow.update).not.toHaveBeenCalled();
    expect(auditLog.log).not.toHaveBeenCalled();
  });

  it('is idempotent when the workflow is already archived', async () => {
    const archivedAt = new Date('2026-12-07T00:00:00Z');
    const { service, tx, auditLog } = makeArchiveHarness({ archivedAt });

    await expect(
      service.archiveWorkflow(workflowId, actorId),
    ).resolves.toMatchObject({
      message: 'Approval Workflow sudah diarsipkan.',
      data: { archivedAt },
    });
    expect(tx.approvalRequest.count).not.toHaveBeenCalled();
    expect(tx.approvalWorkflow.update).not.toHaveBeenCalled();
    expect(auditLog.log).not.toHaveBeenCalled();
  });

  it('requires an active actor at the service boundary', async () => {
    const { service, tx } = makeArchiveHarness({ actorActive: false });

    await expect(
      service.archiveWorkflow(workflowId, actorId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.approvalWorkflow.update).not.toHaveBeenCalled();
  });

  it('does not return archived workflows in the Master Workflow list', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const service = new ApprovalsService(
      { approvalWorkflow: { findMany } } as never,
      {} as never,
      {} as never,
    );

    await expect(service.getWorkflows()).resolves.toMatchObject({ total: 0 });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { archivedAt: null } }),
    );
  });

  it('does not route submissions to archived workflows', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const service = new ApprovalsService(
      {
        user: {
          findUnique: vi.fn().mockResolvedValue({
            id: actorId,
            isActive: true,
            departmentId: 'department-1',
            userRoles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
          }),
        },
        workingCopy: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'copy-1',
            document: {
              id: 'document-1',
              documentNumber: 'EDW-1',
              workspaceType: 'PERSONAL',
              ownerId: actorId,
              departmentId: null,
              classification: 'INTERNAL',
              documentTypeId: 'type-1',
            },
          }),
        },
        approvalWorkflow: { findMany },
      } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.submitApproval(
        'document-1',
        'copy-1',
        { documentDate: '2026-12-01' } as never,
        actorId,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ archivedAt: null }),
      }),
    );
  });

  it('keeps archived workflow labels readable from approval history', async () => {
    const archivedWorkflow = {
      id: workflowId,
      name: 'Archived trial workflow',
      version: 1,
    };
    const request = {
      id: 'request-1',
      revisionType: 'MINOR',
      workflow: null,
      workflowName: archivedWorkflow.name,
      workflowVersion: archivedWorkflow.version,
    };
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          isActive: true,
          userRoles: [{ role: { code: 'DOCUMENT_CONTROL' } }],
        }),
      },
      approvalRequest: { findFirst: vi.fn().mockResolvedValue(request) },
    };
    const service = new ApprovalsService(
      prisma as never,
      {} as never,
      {} as never,
    );
    vi.spyOn(service, 'getInbox').mockResolvedValue({
      data: [],
      total: 0,
    } as never);

    await expect(
      service.getApprovalInboxRequestDetail('request-1', 'document-control'),
    ).resolves.toMatchObject({
      workflow: {
        id: null,
        name: archivedWorkflow.name,
        version: archivedWorkflow.version,
      },
    });
    expect(prisma.approvalRequest.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'request-1', document: { deletedAt: null } },
        select: expect.objectContaining({
          workflowName: true,
          workflowVersion: true,
          workflow: { select: { id: true, name: true, version: true } },
          steps: expect.any(Object),
          actionLogs: expect.any(Object),
        }),
      }),
    );
  });

  it('cannot edit or activate an archived workflow', async () => {
    const archivedAt = new Date('2026-12-07T00:00:00Z');
    const archivedWorkflow = {
      id: workflowId,
      name: 'Archived trial workflow',
      version: 1,
      isActive: false,
      archivedAt,
      appliesToAllDocumentTypes: true,
      classificationMappings: [{ classification: 'INTERNAL' }],
      documentTypeMappings: [],
      steps: [{ id: 'step-1' }],
      _count: { requests: 0 },
    };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: workflowId }]),
      approvalWorkflow: {
        findUnique: vi.fn().mockResolvedValue(archivedWorkflow),
        update: vi.fn(),
        findMany: vi.fn(),
      },
    };
    const service = new ApprovalsService(
      {
        $transaction: (callback: (transaction: typeof tx) => unknown) =>
          callback(tx),
        approvalWorkflow: {
          findUnique: vi.fn().mockResolvedValue(archivedWorkflow),
        },
      } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.updateWorkflow(workflowId, { name: 'renamed' } as never, actorId),
    ).rejects.toThrow(/tidak dapat diedit/);
    await expect(service.activateWorkflow(workflowId, actorId)).rejects.toThrow(
      /tidak dapat diaktifkan kembali/,
    );
    expect(tx.approvalWorkflow.update).not.toHaveBeenCalled();
    expect(tx.approvalWorkflow.findMany).not.toHaveBeenCalled();
  });
});
