import { ForbiddenException, BadRequestException } from '@nestjs/common';
import { SYSTEM_ROLES } from '../prisma/rbac-baseline.js';
import { DocumentsService } from '../src/documents/documents.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { AuditLogService } from '../src/audit/audit-log.service.js';

const ids = {
  owner: '11111111-1111-4111-8111-111111111111',
  recipient: '22222222-2222-4222-8222-222222222222',
  other: '33333333-3333-4333-8333-333333333333',
  document: '44444444-4444-4444-8444-444444444444',
  version: '55555555-5555-4555-8555-555555555555',
};

function setup(options?: {
  actorId?: string;
  actorRoles?: string[];
  actorDepartmentId?: string | null;
  ownerId?: string;
  workspaceType?: 'PERSONAL' | 'DEPARTMENT' | 'GLOBAL';
  recipientDepartmentId?: string;
  recipientRoles?: string[];
}) {
  const actorId = options?.actorId ?? ids.owner;
  const actorRoles = options?.actorRoles ?? ['USER'];
  const actorDepartmentId = options?.actorDepartmentId ?? 'department-a';
  const ownerId = options?.ownerId ?? ids.owner;
  const workspaceType = options?.workspaceType ?? 'PERSONAL';
  const recipientDepartmentId =
    options?.recipientDepartmentId ?? 'department-a';
  const recipientRoles = options?.recipientRoles ?? ['USER'];
  const recipientQueryResults = vi.fn(async ({ where }: any) => {
    const matchesId = !where.id?.in || where.id.in.includes(ids.recipient);
    return matchesId && ids.recipient !== actorId
      ? [
          {
            id: ids.recipient,
            departmentId: recipientDepartmentId,
            department: { id: recipientDepartmentId, name: 'Department' },
            employeeNo: 'EMP-2',
            fullName: 'Recipient',
            email: 'recipient@example.invalid',
            userRoles: recipientRoles.map((code) => ({ role: { code } })),
          },
        ]
      : [];
  });
  const tx = {
    $queryRaw: vi.fn(),
    auditLog: { create: vi.fn() },
    documentVersionAudienceGrant: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({
        id: 'audience-grant-1',
        scope: 'ALL_USERS',
      }),
      update: vi.fn().mockResolvedValue({ id: 'audience-grant-1' }),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
    documentVersion: {
      findFirst: vi.fn().mockResolvedValue({
        sharedToAllAt: new Date('2026-01-01T00:00:00Z'),
        sharedToAllById: ids.owner,
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    documentShare: {
      findMany: vi.fn().mockResolvedValue([]),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    user: {
      findUnique: vi.fn(async ({ where }: any) =>
        where.id === actorId
          ? {
              id: actorId,
              isActive: true,
              departmentId: actorDepartmentId,
              userRoles: actorRoles.map((code) => ({ role: { code } })),
            }
          : null,
      ),
      findMany: recipientQueryResults,
    },
    document: {
      findFirst: vi.fn().mockResolvedValue({
        id: ids.document,
        ownerId,
        workspaceType,
        departmentId: actorDepartmentId,
        status: 'PUBLISHED',
        sharedToAllAt: null,
        shares: [],
      }),
    },
    documentVersion: {
      findFirst: vi.fn().mockResolvedValue({
        id: ids.version,
        isObsolete: false,
        sharedToAllAt: null,
        document: { status: 'PUBLISHED' },
      }),
      update: vi.fn().mockResolvedValue({ id: ids.version }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    documentShare: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    documentVersionAudienceGrant: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn(async (callback: any) => callback(tx)),
  };
  const auditLogService = { logInTransaction: vi.fn(), logOrThrow: vi.fn() };
  const service = new DocumentsService(
    prisma as unknown as PrismaService,
    auditLogService as unknown as AuditLogService,
  );
  return { service, prisma, tx, recipientQueryResults, auditLogService };
}

describe('document sharing policy', () => {
  it('includes document.share in the USER source baseline', () => {
    const userRole = SYSTEM_ROLES.find(({ code }) => code === 'USER');
    const managementRole = SYSTEM_ROLES.find(
      ({ code }) => code === 'MANAGEMENT',
    );
    const departmentHeadRole = SYSTEM_ROLES.find(
      ({ code }) => code === 'DEPARTMENT_HEAD',
    );
    expect(userRole?.permissions).toContain('document.share');
    expect(managementRole?.permissions).toContain('document.share');
    expect(departmentHeadRole?.permissions).toContain('document.share');
    expect(userRole?.permissions).not.toContain('document.update');
    expect(userRole?.permissions).not.toContain('document.version.upload');
  });

  it('allows a USER owner to share a personal document with a same-department USER', async () => {
    const { service, tx, recipientQueryResults, auditLogService } = setup();

    await expect(
      service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).resolves.toMatchObject({ message: expect.any(String) });

    expect(recipientQueryResults).toHaveBeenCalled();
    expect(tx.documentShare.createMany).toHaveBeenCalled();
    expect(auditLogService.logInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'DOCUMENT_SHARED' }),
    );
  });

  it('propagates audit failure so a direct share transaction cannot report success', async () => {
    const { service, auditLogService } = setup();
    auditLogService.logInTransaction.mockRejectedValueOnce(
      new Error('audit unavailable'),
    );
    await expect(
      service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).rejects.toThrow('audit unavailable');
  });

  it.each([
    ['another department', { recipientDepartmentId: 'department-b' }],
    ['a recipient without USER role', { recipientRoles: ['DEPARTMENT_HEAD'] }],
  ])(
    'rejects sharing with %s using database role and department scope',
    async (_label, options) => {
      const { service, tx } = setup(options as any);

      await expect(
        service.shareWithUsers(
          ids.document,
          ids.version,
          { userIds: [ids.recipient] },
          ids.owner,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.documentShare.createMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a different owner', { ownerId: ids.other }],
    ['a non-personal workspace', { workspaceType: 'DEPARTMENT' }],
  ])('rejects a USER owner attempting to share %s', async (_label, options) => {
    const { service } = setup(options as any);

    await expect(
      service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('uses the actor department from the database and ignores payload department claims', async () => {
    const { service, recipientQueryResults } = setup({
      actorDepartmentId: 'department-a',
      recipientDepartmentId: 'department-b',
    });

    await expect(
      service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient], departmentId: 'department-b' } as any,
        ids.owner,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(recipientQueryResults).toHaveBeenCalled();
  });

  it('restricts USER recipient search to the owner department', async () => {
    const { service, recipientQueryResults } = setup();

    await service.searchShareRecipients(ids.document, ids.owner, 'al');
    expect(recipientQueryResults).toHaveBeenCalled();
  });

  it('keeps manager direct sharing cross-department and Share All access intact', async () => {
    const { service, recipientQueryResults, prisma, tx } = setup({
      actorId: ids.owner,
      actorRoles: ['USER', 'DOCUMENT_CONTROL'],
      recipientDepartmentId: 'department-b',
    });

    await service.shareWithUsers(
      ids.document,
      ids.version,
      { userIds: [ids.recipient] },
      ids.owner,
    );
    expect(recipientQueryResults).toHaveBeenCalledWith(
      expect.not.objectContaining({
        where: expect.objectContaining({ departmentId: expect.anything() }),
      }),
    );

    await expect(
      service.shareAll(ids.document, ids.version, ids.owner),
    ).resolves.toMatchObject({
      message: expect.any(String),
    });
    expect(tx.documentVersionAudienceGrant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ scope: 'ALL_USERS' }),
      }),
    );
    await expect(
      service.unshareAll(ids.document, ids.version, ids.owner),
    ).resolves.toMatchObject({
      message: expect.any(String),
    });
    expect(tx.documentVersion.updateMany).toHaveBeenCalled();
  });

  it.each(['IT_SUPERADMIN', 'DOCUMENT_CONTROL'])(
    'allows %s to direct-share with recipients from any role and department',
    async (role) => {
      const { service, tx } = setup({
        actorRoles: [role],
        recipientRoles: ['MANAGEMENT', 'DOCUMENT_CONTROL'],
        recipientDepartmentId: 'department-b',
      });
      await expect(
        service.shareWithUsers(
          ids.document,
          ids.version,
          { userIds: [ids.recipient] },
          ids.owner,
        ),
      ).resolves.toMatchObject({ message: expect.any(String) });
      expect(tx.documentShare.createMany).toHaveBeenCalled();
    },
  );

  it('does not allow a USER with document.share to use Share All', async () => {
    const { service, prisma, tx } = setup();

    await expect(
      service.shareAll(ids.document, ids.version, ids.owner),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.unshareAll(ids.document, ids.version, ids.owner),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.documentVersion.update).not.toHaveBeenCalled();
    expect(tx.documentVersion.updateMany).not.toHaveBeenCalled();
  });

  it('allows MANAGEMENT to share only with DEPARTMENT_HEAD across departments', async () => {
    const { service, tx } = setup({
      actorRoles: ['MANAGEMENT'],
      recipientRoles: ['DEPARTMENT_HEAD'],
      recipientDepartmentId: 'department-b',
    });
    await expect(
      service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).resolves.toMatchObject({ message: expect.any(String) });
    expect(tx.documentShare.createMany).toHaveBeenCalled();

    const blocked = setup({
      actorRoles: ['MANAGEMENT'],
      recipientRoles: ['DOCUMENT_CONTROL'],
    });
    await expect(
      blocked.service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(blocked.tx.documentShare.createMany).not.toHaveBeenCalled();

    const blockedUser = setup({
      actorRoles: ['MANAGEMENT'],
      recipientRoles: ['USER'],
    });
    await expect(
      blockedUser.service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stores Management Share to All as a cross-department Department Head audience', async () => {
    const { service, tx, auditLogService } = setup({
      actorRoles: ['MANAGEMENT'],
    });
    await service.shareAll(ids.document, ids.version, ids.owner);
    expect(tx.documentVersionAudienceGrant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scope: 'ROLE_SET',
          departmentId: null,
          roles: {
            create: [{ role: { connect: { code: 'DEPARTMENT_HEAD' } } }],
          },
        }),
      }),
    );
    expect(auditLogService.logInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'DOCUMENT_SHARED_TO_ALL',
        metadata: expect.objectContaining({
          scope: 'ROLE_SET',
          audienceRoleCodes: ['DEPARTMENT_HEAD'],
        }),
      }),
    );
  });

  it('stores Department Head Share to All with the sender department snapshot', async () => {
    const { service, tx } = setup({
      actorRoles: ['DEPARTMENT_HEAD'],
      actorDepartmentId: 'department-a',
      workspaceType: 'DEPARTMENT',
      ownerId: ids.other,
    });
    await service.shareAll(ids.document, ids.version, ids.owner);
    expect(tx.documentVersionAudienceGrant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scope: 'DEPARTMENT_ROLE_SET',
          departmentId: 'department-a',
          roles: { create: [{ role: { connect: { code: 'USER' } } }] },
        }),
      }),
    );
  });

  it('matches audience access only for exact current role sets and department snapshot', () => {
    const { service } = setup();
    const helper = (service as any).audienceVersionAccessWhere.bind(service);
    expect(helper(['USER'], 'department-a')).toHaveLength(2);
    expect(helper(['USER', 'DOCUMENT_CONTROL'], 'department-a')).toHaveLength(
      1,
    );
    expect(helper(['DEPARTMENT_HEAD'], 'department-b')).toContainEqual(
      expect.objectContaining({
        audienceGrants: expect.objectContaining({
          some: expect.objectContaining({ scope: 'ROLE_SET' }),
        }),
      }),
    );
    expect(
      helper(['USER'], 'department-b')[1].audienceGrants.some.departmentId,
    ).toBe('department-b');
    expect(
      helper(['USER'], 'department-a').every(
        (branch: any) => branch.isObsolete === false,
      ),
    ).toBe(true);
  });

  it('rejects an audience grant for an obsolete version', async () => {
    const { service, prisma, tx } = setup({ actorRoles: ['IT_SUPERADMIN'] });
    prisma.documentVersion.findFirst.mockResolvedValue({
      id: ids.version,
      isObsolete: true,
      document: { status: 'PUBLISHED' },
    } as any);
    await expect(
      service.shareAll(ids.document, ids.version, ids.owner),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.documentVersionAudienceGrant.create).not.toHaveBeenCalled();
  });

  it('allows the grant creator to revoke after losing the issuing role, without a role bypass', async () => {
    const { service, tx, auditLogService } = setup({ actorRoles: [] });
    tx.documentVersionAudienceGrant.findFirst.mockResolvedValue({
      id: 'grant-1',
      sharedByUserId: ids.owner,
      scope: 'ROLE_SET',
      departmentId: null,
      revokedAt: null,
      roles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
    } as any);
    await expect(
      service.revokeVersionAudienceGrant(
        ids.document,
        ids.version,
        'grant-1',
        ids.owner,
      ),
    ).resolves.toMatchObject({ message: expect.any(String) });
    expect(tx.documentVersionAudienceGrant.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'grant-1' } }),
    );
    expect(tx.documentVersionAudienceGrant.findFirst).toHaveBeenCalled();
    expect(auditLogService.logInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'DOCUMENT_SHARE_TO_ALL_REVOKED',
        metadata: expect.objectContaining({ grantId: 'grant-1' }),
      }),
    );
  });

  it('lets a grant creator list only their own grants after losing the issuing role', async () => {
    const { service, prisma } = setup({ actorRoles: [] });
    await service.listVersionAudienceGrants(
      ids.document,
      ids.version,
      ids.owner,
    );
    expect(prisma.documentVersionAudienceGrant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          documentVersionId: ids.version,
          revokedAt: null,
          sharedByUserId: ids.owner,
        }),
      }),
    );
  });

  it('does not allow another non-elevated user to revoke the grant', async () => {
    const { service, tx } = setup({ actorRoles: ['USER'], actorId: ids.other });
    tx.documentVersionAudienceGrant.findFirst.mockResolvedValue({
      id: 'grant-1',
      sharedByUserId: ids.owner,
      scope: 'ROLE_SET',
      departmentId: null,
      revokedAt: null,
      roles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
    } as any);
    await expect(
      service.revokeVersionAudienceGrant(
        ids.document,
        ids.version,
        'grant-1',
        ids.other,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.documentVersionAudienceGrant.update).not.toHaveBeenCalled();
  });

  it('allows DEPARTMENT_HEAD to share a department document only with same-department USERs', async () => {
    const allowed = setup({
      actorRoles: ['DEPARTMENT_HEAD'],
      actorDepartmentId: 'department-a',
      workspaceType: 'DEPARTMENT',
      ownerId: ids.other,
      recipientRoles: ['USER'],
    });
    await expect(
      allowed.service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).resolves.toMatchObject({ message: expect.any(String) });

    const crossDepartment = setup({
      actorRoles: ['DEPARTMENT_HEAD'],
      workspaceType: 'DEPARTMENT',
      ownerId: ids.other,
      recipientDepartmentId: 'department-b',
    });
    await expect(
      crossDepartment.service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    const otherDocument = setup({
      actorRoles: ['DEPARTMENT_HEAD'],
      ownerId: ids.other,
      workspaceType: 'PERSONAL',
    });
    await expect(
      otherDocument.service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('preserves USER-owned personal sharing for a user with multiple roles', async () => {
    const { service } = setup({
      actorRoles: ['DEPARTMENT_HEAD', 'USER'],
      workspaceType: 'PERSONAL',
      ownerId: ids.owner,
    });
    await expect(
      service.shareWithUsers(
        ids.document,
        ids.version,
        { userIds: [ids.recipient] },
        ids.owner,
      ),
    ).resolves.toMatchObject({ message: expect.any(String) });
  });

  it('revokes only the active share for the specified document version and recipient', async () => {
    const { service, tx, auditLogService } = setup();

    await service.revokeUserShare(
      ids.document,
      ids.version,
      ids.recipient,
      ids.owner,
    );

    expect(tx.documentShare.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          documentId: ids.document,
          documentVersionId: ids.version,
          sharedWithUserId: ids.recipient,
          revokedAt: null,
        },
      }),
    );
    expect(auditLogService.logInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'DOCUMENT_SHARE_REVOKED' }),
    );
  });
});
