import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalsService } from '../src/approvals/approvals.service.js';

const mgmt = { id: 'runtime-management-role-id', code: 'MANAGEMENT' };
const dc = {
  id: 'runtime-document-control-role-id',
  code: 'DOCUMENT_CONTROL',
};
const otherRole = { id: 'runtime-user-role-id', code: 'USER' };
const visibleDocuments = {
  deletedAt: null,
  OR: [{ ownerId: 'management-user' }],
};

function makeService({
  roleCodes = ['MANAGEMENT'],
  requests = [] as any[],
  detail = null as any,
} = {}) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue({
        isActive: true,
        userRoles: roleCodes.map((code) => ({ role: { code } })),
      }),
    },
    role: { findMany: vi.fn().mockResolvedValue([mgmt, dc]) },
    approvalRequest: {
      findMany: vi.fn().mockResolvedValue(requests),
      findFirst: vi.fn().mockResolvedValue(detail),
    },
  };
  const documentsService = {
    getVisibleDocumentWhere: vi.fn().mockResolvedValue(visibleDocuments),
  };
  const service = new ApprovalsService(
    prisma as any,
    {} as any,
    documentsService as any,
  );
  return { service, prisma, documentsService };
}

function request({
  id = 'request-1',
  status = 'APPROVED',
  revisionType = null,
  steps = [],
  actionLogs = [],
}: any = {}) {
  return {
    id,
    status,
    revisionType,
    completedAt: new Date('2026-12-07T02:00:00Z'),
    document: { id: 'document-1', documentNumber: 'EDW-001', title: 'Policy' },
    steps,
    actionLogs,
  };
}

const step = (
  stepOrder: number,
  roleId: string,
  status = 'APPROVED',
  stepName = `Step ${stepOrder}`,
) => ({
  approverRoleId: roleId,
  stepOrder,
  stepName,
  status,
  actedAt: status === 'PENDING' ? null : new Date('2026-12-07T02:00:00Z'),
  approverRole: {
    id: roleId,
    code:
      roleId === mgmt.id
        ? 'MANAGEMENT'
        : roleId === dc.id
          ? 'DOCUMENT_CONTROL'
          : 'USER',
    name:
      roleId === mgmt.id
        ? 'Management'
        : roleId === dc.id
          ? 'Document Control'
          : 'User',
  },
});
const action = (
  id: string,
  fromStepOrder: number,
  actionName: string,
  actorUserId = 'another-management-user',
) => ({
  id,
  action: actionName,
  fromStepOrder,
  createdAt: new Date('2026-12-07T02:00:00Z'),
  actorUserId,
});

describe('MANAGEMENT approval history', () => {
  it('includes DOCUMENT_CONTROL history for a MANAGEMENT reader', async () => {
    const { service } = makeService({
      requests: [
        request({
          steps: [step(1, dc.id)],
          actionLogs: [action('dc-history', 1, 'APPROVE')],
        }),
      ],
    });
    const result = await service.getManagementApprovalHistory(
      'management-user',
      {},
    );
    expect(result.data[0]).toMatchObject({
      id: 'dc-history',
      step: {
        approverRole: 'Document Control',
        approverRoleCode: 'DOCUMENT_CONTROL',
      },
    });
  });

  it('includes MANAGEMENT history for a MANAGEMENT reader', async () => {
    const { service } = makeService({
      requests: [
        request({
          steps: [step(1, mgmt.id)],
          actionLogs: [action('management-history', 1, 'APPROVE')],
        }),
      ],
    });
    const result = await service.getManagementApprovalHistory(
      'management-user',
      {},
    );
    expect(result.data[0]).toMatchObject({
      id: 'management-history',
      step: { approverRole: 'Management', approverRoleCode: 'MANAGEMENT' },
    });
  });

  it('returns both role timelines together for one request without dropping other actors', async () => {
    const item = request({
      steps: [step(1, dc.id), step(2, mgmt.id)],
      actionLogs: [
        action('dc-by-other-actor', 1, 'APPROVE', 'dc-user'),
        action('management-by-other-actor', 2, 'APPROVE', 'management-peer'),
      ],
    });
    const { service, prisma } = makeService({ requests: [item] });
    const result = await service.getManagementApprovalHistory(
      'management-user',
      {},
    );
    expect(result.data).toHaveLength(2);
    expect(result.data.map(({ step }) => step.approverRoleCode)).toEqual(
      expect.arrayContaining(['DOCUMENT_CONTROL', 'MANAGEMENT']),
    );
    expect(result.data.map(({ id }) => id)).toEqual(
      expect.arrayContaining([
        'dc-by-other-actor',
        'management-by-other-actor',
      ]),
    );
    expect(prisma.role.findMany.mock.calls[0][0].where.code.in).toEqual([
      'MANAGEMENT',
      'DOCUMENT_CONTROL',
    ]);
    expect(
      JSON.stringify(prisma.approvalRequest.findMany.mock.calls[0][0].where),
    ).not.toContain('actorUserId');
  });

  it('includes final, in-progress, ordinary, and revision requests', async () => {
    const requests = [
      request({
        id: 'final-ordinary',
        status: 'APPROVED',
        revisionType: null,
        steps: [step(1, dc.id)],
        actionLogs: [action('final-log', 1, 'APPROVE')],
      }),
      request({
        id: 'active-revision',
        status: 'IN_PROGRESS',
        revisionType: 'MINOR',
        steps: [step(1, mgmt.id)],
        actionLogs: [action('active-log', 1, 'ROLLBACK_TO_PREVIOUS')],
      }),
    ];
    const { service, prisma } = makeService({ requests });
    const result = await service.getManagementApprovalHistory(
      'management-user',
      {},
    );
    expect(result.data.map(({ id }) => id)).toEqual([
      'final-log',
      'active-log',
    ]);
    const where = prisma.approvalRequest.findMany.mock.calls[0][0].where;
    expect(where).not.toHaveProperty('revisionType');
    expect(where).not.toHaveProperty('status');
  });

  it('returns actions made by other MANAGEMENT users without filtering to current actor', async () => {
    const item = request({
      steps: [step(1, mgmt.id)],
      actionLogs: [action('log-other', 1, 'APPROVE')],
    });
    const { service, prisma } = makeService({ requests: [item] });
    const result = await service.getManagementApprovalHistory(
      'management-user',
      {},
    );
    expect(result.data.map(({ id }) => id)).toEqual(['log-other']);
    expect(
      JSON.stringify(prisma.approvalRequest.findMany.mock.calls[0][0].where),
    ).not.toContain('actorUserId');
  });

  it('excludes a pending MANAGEMENT stage with no action log', async () => {
    const item = request({
      status: 'IN_PROGRESS',
      steps: [step(1, mgmt.id, 'PENDING')],
      actionLogs: [],
    });
    const { service } = makeService({ requests: [item] });
    expect(
      (await service.getManagementApprovalHistory('management-user', {})).data,
    ).toEqual([]);
  });

  it.each(['APPROVE', 'REJECT', 'RETURN_TO_SUBMITTER'])(
    'includes %s from a MANAGEMENT stage',
    async (actionName) => {
      const { service } = makeService({
        requests: [
          request({
            steps: [step(1, mgmt.id)],
            actionLogs: [action('log-action', 1, actionName)],
          }),
        ],
      });
      const result = await service.getManagementApprovalHistory(
        'management-user',
        {},
      );
      expect(result.data[0]?.action).toBe(actionName);
    },
  );

  it('excludes roles other than DOCUMENT_CONTROL and MANAGEMENT while preserving multiple matching stages', async () => {
    const item = request({
      steps: [step(1, otherRole.id), step(2, mgmt.id), step(3, mgmt.id)],
      actionLogs: [
        action('user-log', 1, 'APPROVE'),
        action('mgmt-log-1', 2, 'APPROVE'),
        action('mgmt-log-2', 3, 'ROLLBACK_TO_PREVIOUS'),
      ],
    });
    const { service } = makeService({ requests: [item] });
    const result = await service.getManagementApprovalHistory(
      'management-user',
      {},
    );
    expect(result.data.map(({ id }) => id)).toEqual([
      'mgmt-log-2',
      'mgmt-log-1',
    ]);
    expect(result.data.map(({ step }) => step.order)).toEqual([3, 2]);
  });

  it('applies document visibility, action/status filters, and action-level pagination consistently', async () => {
    const item = request({
      steps: [step(1, mgmt.id)],
      actionLogs: [action('a1', 1, 'APPROVE'), action('a2', 1, 'REJECT')],
    });
    const { service, prisma, documentsService } = makeService({
      requests: [item],
    });
    const result = await service.getManagementApprovalHistory(
      'management-user',
      { action: 'REJECT', status: 'APPROVED', page: '1', limit: '1' },
    );
    expect(result.total).toBe(1);
    expect(result.data.map(({ id }) => id)).toEqual(['a2']);
    expect(
      prisma.approvalRequest.findMany.mock.calls[0][0].where.document.is,
    ).toMatchObject(visibleDocuments);
    expect(documentsService.getVisibleDocumentWhere).toHaveBeenCalledWith(
      'management-user',
    );
  });

  it('paginates action rows without losing separate actions from one request', async () => {
    const item = request({
      steps: [step(1, mgmt.id)],
      actionLogs: [
        action('page-log-1', 1, 'APPROVE'),
        action('page-log-2', 1, 'ROLLBACK_TO_PREVIOUS'),
      ],
    });
    const { service } = makeService({ requests: [item] });
    const firstPage = await service.getManagementApprovalHistory(
      'management-user',
      { page: '1', limit: '1' },
    );
    const secondPage = await service.getManagementApprovalHistory(
      'management-user',
      { page: '2', limit: '1' },
    );
    expect(firstPage.total).toBe(2);
    expect(secondPage.total).toBe(2);
    expect(firstPage.data).toHaveLength(1);
    expect(secondPage.data).toHaveLength(1);
    expect(firstPage.data[0].id).not.toBe(secondPage.data[0].id);
  });

  it('rejects non-MANAGEMENT callers at the service layer', async () => {
    const { service } = makeService({ roleCodes: ['DOCUMENT_CONTROL'] });
    await expect(
      service.getManagementApprovalHistory('dc-user', {}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('detail independently requires a visible document and a matching role stage action', async () => {
    const row = request({
      steps: [step(1, mgmt.id)],
      actionLogs: [action('requested-log', 1, 'APPROVE')],
    });
    const { service, prisma } = makeService({ detail: row });
    const result = await service.getManagementApprovalHistoryDetail(
      'management-user',
      'requested-log',
    );
    expect(result.id).toBe('requested-log');
    expect(
      prisma.approvalRequest.findFirst.mock.calls[0][0].where,
    ).toMatchObject({
      document: { is: visibleDocuments },
      steps: { some: { approverRoleId: { in: [mgmt.id, dc.id] } } },
      actionLogs: { some: { id: 'requested-log' } },
    });
  });

  it('detail also resolves DOCUMENT_CONTROL actions for a MANAGEMENT reader', async () => {
    const row = request({
      steps: [step(1, dc.id)],
      actionLogs: [action('dc-detail-log', 1, 'APPROVE')],
    });
    const { service } = makeService({ detail: row });
    const result = await service.getManagementApprovalHistoryDetail(
      'management-user',
      'dc-detail-log',
    );
    expect(result.step).toMatchObject({
      approverRole: 'Document Control',
      approverRoleCode: 'DOCUMENT_CONTROL',
    });
  });

  it('returns not found when detail is outside the authorized history scope', async () => {
    const { service } = makeService({ detail: null });
    await expect(
      service.getManagementApprovalHistoryDetail(
        'management-user',
        'outside-log',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
