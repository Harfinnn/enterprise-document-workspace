import { BadRequestException } from '@nestjs/common';
import { ApprovalsService } from '../src/approvals/approvals.service.js';

function makeActivationHarness(
  workflow: object,
  activeWorkflows: object[] = [],
) {
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: 'workflow-id' }]),
    approvalWorkflow: {
      findUnique: vi.fn().mockResolvedValue(workflow),
      findMany: vi.fn().mockResolvedValue(activeWorkflows),
      update: vi.fn().mockResolvedValue({ ...workflow, isActive: true }),
    },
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

  return { service, tx, auditLog };
}

function workflow({
  name,
  classifications = ['INTERNAL'],
  appliesToAllDocumentTypes = true,
  documentTypeIds = [],
  isActive = false,
}: {
  name: string;
  classifications?: string[];
  appliesToAllDocumentTypes?: boolean;
  documentTypeIds?: string[];
  isActive?: boolean;
}) {
  return {
    id: name,
    name,
    version: 1,
    isActive,
    appliesToAllDocumentTypes,
    classificationMappings: classifications.map((classification) => ({
      classification,
    })),
    documentTypeMappings: documentTypeIds.map((documentTypeId) => ({
      documentTypeId,
      documentType: { code: documentTypeId, name: documentTypeId },
    })),
    steps: [{ id: `${name}-step` }],
  };
}

describe('Approval workflow classification routing configuration', () => {
  it('creates a classification mapping and defaults document type scope to all', async () => {
    const createdWorkflow = {
      id: 'workflow-1',
      name: 'Internal workflow',
      version: 1,
      isActive: false,
      steps: [
        {
          stepOrder: 1,
          name: 'Review',
          approverRoleId: 'role-1',
          departmentScope: 'DOCUMENT_DEPARTMENT',
        },
      ],
    };
    const tx = {
      documentType: { findMany: vi.fn() },
      role: { findMany: vi.fn().mockResolvedValue([{ id: 'role-1' }]) },
      approvalWorkflow: {
        create: vi.fn().mockResolvedValue(createdWorkflow),
      },
    };
    const prisma = {
      approvalWorkflow: { findFirst: vi.fn().mockResolvedValue(null) },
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

    await service.createWorkflow(
      {
        name: 'Internal workflow',
        classifications: ['INTERNAL'],
        steps: [
          {
            stepOrder: 1,
            name: 'Review',
            actionType: 'APPROVAL',
            approverRoleId: 'role-1',
          },
        ],
      } as never,
      'admin',
    );

    expect(tx.approvalWorkflow.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          appliesToAllDocumentTypes: true,
          classificationMappings: {
            create: [{ classification: 'INTERNAL' }],
          },
          documentTypeMappings: { create: [] },
        }),
      }),
    );
    expect(tx.documentType.findMany).not.toHaveBeenCalled();
  });

  it('clears classification mappings when an empty array is explicitly updated', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'workflow-1' }]),
      approvalWorkflow: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'workflow-1',
          name: 'Internal workflow',
          version: 1,
          appliesToAllDocumentTypes: true,
          _count: { requests: 0 },
        }),
        update: vi.fn().mockResolvedValue({
          id: 'workflow-1',
          name: 'Internal workflow',
          version: 1,
          isActive: false,
          classificationMappings: [],
          documentTypeMappings: [],
          steps: [],
        }),
      },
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

    await service.updateWorkflow(
      'workflow-1',
      { classifications: [] } as never,
      'admin',
    );

    expect(tx.approvalWorkflow.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          classificationMappings: { deleteMany: {}, create: [] },
        }),
      }),
    );
  });

  it('rejects activation when classifications and document type scope overlap', async () => {
    const candidate = workflow({ name: 'Internal all types' });
    const active = workflow({
      name: 'Internal SOP',
      appliesToAllDocumentTypes: false,
      documentTypeIds: ['SOP'],
      isActive: true,
    });
    const { service, tx } = makeActivationHarness(candidate, [active]);

    await expect(
      service.activateWorkflow('Internal all types', 'admin'),
    ).rejects.toThrow(/Internal SOP.*INTERNAL.*SOP/);
    expect(tx.approvalWorkflow.update).not.toHaveBeenCalled();
  });

  it('allows active workflows with separate classifications', async () => {
    const candidate = workflow({ name: 'Internal' });
    const active = workflow({
      name: 'Confidential',
      classifications: ['CONFIDENTIAL'],
      isActive: true,
    });
    const { service, tx, auditLog } = makeActivationHarness(candidate, [
      active,
    ]);

    await expect(
      service.activateWorkflow('Internal', 'admin'),
    ).resolves.toMatchObject({
      message: 'Approval Workflow berhasil diaktifkan.',
    });
    expect(tx.approvalWorkflow.update).toHaveBeenCalledWith({
      where: { id: 'Internal' },
      data: { isActive: true },
    });
    expect(auditLog.log).toHaveBeenCalledOnce();
  });

  it('rejects activation of a legacy workflow with no classification mapping', async () => {
    const candidate = workflow({ name: 'Legacy', classifications: [] });
    const { service, tx } = makeActivationHarness(candidate);

    await expect(service.activateWorkflow('Legacy', 'admin')).rejects.toThrow(
      BadRequestException,
    );
    expect(tx.approvalWorkflow.findMany).not.toHaveBeenCalled();
    expect(tx.approvalWorkflow.update).not.toHaveBeenCalled();
  });

  it('routes a submission using the document classification and type', async () => {
    const steps = [
      {
        stepOrder: 1,
        name: 'Review',
        actionType: 'APPROVAL',
        approverRoleId: 'role-1',
        departmentScope: 'DOCUMENT_DEPARTMENT',
        specificDepartmentId: null,
      },
    ];
    const workflowMatches = [
      { id: 'workflow-1', name: 'Internal workflow', version: 1, steps },
    ];
    const approvalRequest = {
      id: 'request-1',
      status: 'IN_PROGRESS',
      submittedAt: new Date('2026-12-01T00:00:00Z'),
      documentDate: new Date('2026-12-01T00:00:00Z'),
      expiredAt: null,
      revisionType: 'MINOR',
      changeNotes: null,
    };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'workflow-1' }]),
      workingCopy: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      approvalRequest: {
        create: vi.fn().mockResolvedValue(approvalRequest),
      },
      approvalStepInstance: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'submitter-1',
          isActive: true,
          departmentId: 'department-1',
          userRoles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
        }),
      },
      workingCopy: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'copy-1',
          documentId: 'document-1',
          createdById: 'submitter-1',
          status: 'DRAFT',
          document: {
            id: 'document-1',
            documentNumber: 'EDW-001',
            title: 'Internal document',
            status: 'PUBLISHED',
            workspaceType: 'PERSONAL',
            classification: 'INTERNAL',
            ownerId: 'submitter-1',
            departmentId: 'department-1',
            documentTypeId: 'type-sop',
          },
        }),
      },
      approvalWorkflow: {
        findMany: vi.fn().mockResolvedValue(workflowMatches),
      },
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

    await service.submitApproval(
      'document-1',
      'copy-1',
      {
        documentDate: '2026-12-01',
        revisionType: 'MINOR',
      } as never,
      'submitter-1',
    );

    expect(prisma.approvalWorkflow.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          archivedAt: null,
          classificationMappings: { some: { classification: 'INTERNAL' } },
          OR: [
            { appliesToAllDocumentTypes: true },
            {
              documentTypeMappings: {
                some: { documentTypeId: 'type-sop' },
              },
            },
          ],
        }),
      }),
    );
    expect(tx.approvalRequest.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workflowId: 'workflow-1',
          workflowName: expect.any(String),
          workflowVersion: expect.any(Number),
        }),
      }),
    );
    expect(tx.approvalStepInstance.createMany).toHaveBeenCalledWith({
      data: expect.arrayContaining([
        expect.objectContaining({ stepName: 'Review', stepOrder: 1 }),
      ]),
    });
  });
});
