import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { BadRequestException } from '@nestjs/common';

describe('Approval workflow department scope validation', () => {
  it('rejects a specific department that is not an active database department', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'workflow-1' }]),
      documentType: { findMany: vi.fn().mockResolvedValue([{ id: 'type-1' }]) },
      role: { findMany: vi.fn().mockResolvedValue([{ id: 'role-1' }]) },
      department: { findMany: vi.fn().mockResolvedValue([]) },
      approvalWorkflow: { create: vi.fn() },
    };
    const prisma = {
      approvalWorkflow: { findFirst: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const auditLog = { log: vi.fn() };
    const service = new ApprovalsService(
      prisma as never,
      auditLog as never,
      {} as never,
    );

    const result = service.createWorkflow(
      {
        name: 'Specific department workflow',
        appliesToAllDocumentTypes: false,
        documentTypeIds: ['type-1'],
        steps: [
          {
            stepOrder: 1,
            name: 'Review',
            actionType: 'APPROVAL',
            approverRoleId: 'role-1',
            departmentScope: 'SPECIFIC_DEPARTMENT',
            specificDepartmentId: 'department-not-active',
          },
        ],
      } as never,
      'workflow-admin',
    );

    await expect(result).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.department.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['department-not-active'] }, isActive: true },
      select: { id: true },
    });
    expect(tx.approvalWorkflow.create).not.toHaveBeenCalled();
    expect(auditLog.log).not.toHaveBeenCalled();
  });

  it('rejects an untrusted specific department when updating a workflow', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'workflow-1' }]),
      approvalWorkflow: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'workflow-1',
          appliesToAllDocumentTypes: true,
          _count: { requests: 0 },
        }),
        findFirst: vi.fn(),
        update: vi.fn(),
      },
      role: { findMany: vi.fn().mockResolvedValue([{ id: 'role-1' }]) },
      department: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const prisma = {
      $transaction: vi.fn((callback: (transaction: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const auditLog = { log: vi.fn() };
    const service = new ApprovalsService(
      prisma as never,
      auditLog as never,
      {} as never,
    );

    const result = service.updateWorkflow(
      'workflow-1',
      {
        steps: [
          {
            stepOrder: 1,
            name: 'Review',
            actionType: 'APPROVAL',
            approverRoleId: 'role-1',
            departmentScope: 'SPECIFIC_DEPARTMENT',
            specificDepartmentId: 'department-not-active',
          },
        ],
      } as never,
      'workflow-admin',
    );

    await expect(result).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.department.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['department-not-active'] }, isActive: true },
      select: { id: true },
    });
    expect(tx.approvalWorkflow.update).not.toHaveBeenCalled();
    expect(auditLog.log).not.toHaveBeenCalled();
  });
});
