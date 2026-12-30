import { describe, expect, it, vi } from 'vitest';

import { AccessControlService } from './access-control.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuditLogService } from '../audit/audit-log.service.js';

describe('AccessControlService - findWorkflowApproverOptions', () => {
  it('filters active MANAGEMENT and DOCUMENT_CONTROL users with approval.execute and maps minimal fields', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'user-1',
        fullName: 'Siti DC',
        email: 'siti@example.com',
        department: { id: 'dept-1', code: 'QA', name: 'Quality Assurance' },
        userRoles: [
          {
            role: {
              id: 'role-dc',
              code: 'DOCUMENT_CONTROL',
              name: 'Document Control',
            },
          },
        ],
      },
    ]);

    const prisma = {
      user: { findMany },
    } as unknown as PrismaService;
    const auditLog = {} as unknown as AuditLogService;

    const service = new AccessControlService(prisma, auditLog);
    const result = await service.findWorkflowApproverOptions();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isActive: true,
          userRoles: {
            some: {
              role: {
                code: { in: ['MANAGEMENT', 'DOCUMENT_CONTROL'] },
                rolePermissions: {
                  some: {
                    permission: { code: 'approval.execute' },
                  },
                },
              },
            },
          },
        },
        orderBy: { fullName: 'asc' },
      }),
    );

    expect(result).toEqual([
      {
        id: 'user-1',
        name: 'Siti DC',
        email: 'siti@example.com',
        roles: [
          {
            id: 'role-dc',
            code: 'DOCUMENT_CONTROL',
            name: 'Document Control',
          },
        ],
        department: { id: 'dept-1', code: 'QA', name: 'Quality Assurance' },
      },
    ]);
  });
});
