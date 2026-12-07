import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DocumentWorkspaceType } from '../src/generated/prisma/client.js';
import { DocumentsService } from '../src/documents/documents.service.js';
import { DocumentsController } from '../src/documents/documents.controller.js';
import { PERMISSIONS_KEY } from '../src/auth/decorators/permissions.decorator.js';
import { PermissionsGuard } from '../src/auth/guards/permissions.guard.js';
import { SYSTEM_ROLES } from '../prisma/rbac-baseline.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { AuditLogService } from '../src/audit/audit-log.service.js';

type TestVersion = {
  id: string;
  documentId: string;
  sharedToAllAt: Date | null;
  isObsolete: boolean;
  shares: Array<{ sharedWithUserId: string; revokedAt: Date | null }>;
  originalFileName: string;
  storageKey: string;
  mimeType: string;
  fileSize: bigint;
  checksumSha256: string;
};

function setup(
  actorId: 'owner' | 'recipient' | 'outsider',
  roleCodes: string[] = [
    'USER',
    ...(actorId === 'recipient' ? ['DEPARTMENT_HEAD'] : []),
  ],
  workspaceType: DocumentWorkspaceType = DocumentWorkspaceType.PERSONAL,
) {
  const versions: TestVersion[] = [
    {
      id: 'version-shared',
      documentId: 'document-1',
      sharedToAllAt: null,
      isObsolete: false,
      shares: [{ sharedWithUserId: 'recipient', revokedAt: null }],
      originalFileName: 'shared.docx',
      storageKey: 'test/no-such-file-shared.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileSize: 12n,
      checksumSha256: 'abc',
      majorVersion: 1,
      minorVersion: 1,
      isOriginal: false,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      uploadedBy: { id: 'owner', fullName: 'Owner' },
    },
    {
      id: 'version-private',
      documentId: 'document-1',
      sharedToAllAt: null,
      isObsolete: false,
      shares: [],
      originalFileName: 'private.docx',
      storageKey: 'test/no-such-file-private.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileSize: 20n,
      checksumSha256: 'def',
      majorVersion: 1,
      minorVersion: 0,
      isOriginal: true,
      createdAt: new Date('2025-01-01T00:00:00Z'),
      uploadedBy: { id: 'owner', fullName: 'Owner' },
    },
    {
      id: 'version-obsolete-direct',
      documentId: 'document-1',
      sharedToAllAt: null,
      isObsolete: true,
      shares: [{ sharedWithUserId: 'recipient', revokedAt: null }],
      originalFileName: 'obsolete.docx',
      storageKey: 'test/no-such-file-obsolete.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      fileSize: 15n,
      checksumSha256: 'old',
      majorVersion: 0,
      minorVersion: 0,
      isOriginal: false,
      createdAt: new Date('2024-01-01T00:00:00Z'),
      uploadedBy: { id: 'owner', fullName: 'Owner' },
    },
  ];
  const user = {
    id: actorId,
    isActive: true,
    departmentId: 'department-1',
    userRoles: roleCodes.map((code) => ({ role: { code } })),
  };
  const baseDocument = {
    id: 'document-1',
    ownerId: 'owner',
    workspaceType,
    departmentId:
      workspaceType === DocumentWorkspaceType.DEPARTMENT
        ? 'department-1'
        : null,
    sharedToAllAt: null,
    shares: [],
    deletedAt: null,
    status: 'PUBLISHED',
    documentNumber: 'EDW-1',
    title: 'Test document',
    description: null,
    updatedAt: new Date('2026-01-01T00:00:00Z'),
    currentMajorVersion: 1,
    currentMinorVersion: 1,
    documentType: null,
    department: null,
  };

  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue(user),
    },
    document: {
      findFirst: vi.fn(async (args: any) => {
        const versionQuery = args.include?.versions ?? args.select?.versions;
        if (versionQuery) {
          const scopedVersions = versions.filter((version) => {
            if (versionQuery.where?.isObsolete === false && version.isObsolete)
              return false;
            if (!versionQuery.where?.OR) return true;
            return (
              version.sharedToAllAt !== null ||
              version.shares.some(
                (share) =>
                  share.sharedWithUserId === actorId && !share.revokedAt,
              )
            );
          });
          return { ...baseDocument, versions: scopedVersions };
        }

        const isOwner = actorId === baseDocument.ownerId;
        const hasDepartmentAccess =
          baseDocument.workspaceType === DocumentWorkspaceType.DEPARTMENT &&
          baseDocument.departmentId === user.departmentId;
        const hasVersionShare = versions.some(
          (version) =>
            version.shares.some(
              (share) => share.sharedWithUserId === actorId && !share.revokedAt,
            ) || version.sharedToAllAt !== null,
        );
        if (isOwner || hasDepartmentAccess || hasVersionShare) {
          return {
            id: baseDocument.id,
            ownerId: baseDocument.ownerId,
            workspaceType: baseDocument.workspaceType,
            departmentId: baseDocument.departmentId,
            sharedToAllAt: baseDocument.sharedToAllAt,
            shares: [],
          };
        }
        return null;
      }),
    },
    documentVersion: {
      findFirst: vi.fn(async (args: any) => {
        const version = versions.find(
          (item) =>
            item.id === args.where.id &&
            item.documentId === args.where.documentId,
        );
        if (!version) return null;
        if (args.where.isObsolete === false && version.isObsolete) return null;
        if (args.where.OR) {
          const isAccessible =
            version.sharedToAllAt !== null ||
            version.shares.some(
              (share) => share.sharedWithUserId === actorId && !share.revokedAt,
            );
          return isAccessible ? { id: version.id } : null;
        }
        return { ...version, document: { status: 'PUBLISHED' } };
      }),
      findMany: vi.fn(async (args: any) =>
        versions.filter((version) => {
          if (
            args.where.isObsolete === false &&
            version.isObsolete
          ) return false;
          if (!args.where.OR)
            return (
              version.documentId === args.where.documentId &&
              (!args.where.id?.in || args.where.id.in.includes(version.id))
            );
          return (
            version.sharedToAllAt !== null ||
            version.shares.some(
              (share) => share.sharedWithUserId === actorId && !share.revokedAt,
            )
          );
        }),
      ),
    },
    workingCopy: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    temporaryWorkingCopy: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
  };

  const service = new DocumentsService(
    prisma as unknown as PrismaService,
    {} as AuditLogService,
  );
  return { service, prisma, versions };
}

describe('document version resource authorization', () => {
  it('allows USER with version.read to read only versions shared with them', async () => {
    const { service } = setup('recipient', ['USER']);

    const history = await service.getVersionManagement(
      'document-1',
      'recipient',
    );

    expect(history.versions.map((version: TestVersion) => version.id)).toEqual([
      'version-shared',
    ]);
    await expect(
      service.getComparisonVersions('document-1', 'recipient'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('preserves IT_SUPERADMIN read access to the complete document history', async () => {
    const { service } = setup('owner', ['IT_SUPERADMIN']);

    const history = await service.getVersionManagement('document-1', 'owner');

    expect(history.versions.map((version: TestVersion) => version.id)).toEqual([
      'version-shared',
      'version-private',
    ]);
  });

  it('allows MANAGEMENT with version.read to open history while preserving resource scope', async () => {
    const { service } = setup('owner', ['MANAGEMENT']);
    const history = await service.getVersionManagement('document-1', 'owner');
    expect(history.versions).toHaveLength(2);
    await expect(
      service.getComparisonVersions('document-1', 'owner'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps USER version upload blocked and uses separate read/write endpoint permissions', async () => {
    const { service } = setup('owner', ['USER']);
    await expect(
      (service as any).assertCanUploadRevision('document-1', 'owner'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const userBaseline = SYSTEM_ROLES.find(({ code }) => code === 'USER');
    expect(userBaseline?.permissions).toContain('document.version.read');
    expect(userBaseline?.permissions).toContain('document.read');
    expect(userBaseline?.permissions).toContain('document.download');
    expect(userBaseline?.permissions).not.toContain('document.version.upload');
    expect(userBaseline?.permissions).not.toContain('document.update');

    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        DocumentsController.prototype.getVersionManagement,
      ),
    ).toEqual(['document.version.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        DocumentsController.prototype.previewVersion,
      ),
    ).toEqual(['document.read']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        DocumentsController.prototype.downloadVersion,
      ),
    ).toEqual(['document.download']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        DocumentsController.prototype.uploadRevision,
      ),
    ).toEqual(['document.version.upload']);
    expect(
      Reflect.getMetadata(
        PERMISSIONS_KEY,
        DocumentsController.prototype.markObsolete,
      ),
    ).toEqual(['document.update']);
  });

  it('executes read and write permission metadata for a USER through PermissionsGuard', async () => {
    const userBaseline = SYSTEM_ROLES.find(({ code }) => code === 'USER')!;
    const userPermissions = [...userBaseline.permissions];
    const permissionService = {
      hasAllPermissions: vi.fn(async (_userId: string, required: string[]) =>
        required.every((permission) =>
          userPermissions.includes(permission as never),
        ),
      ),
    };
    const guard = new PermissionsGuard(
      new Reflector(),
      permissionService as any,
    );
    const activateFor = (handler: Function) =>
      guard.canActivate({
        getHandler: () => handler,
        getClass: () => DocumentsController,
        switchToHttp: () => ({
          getRequest: () => ({ user: { id: 'user-1' } }),
        }),
      } as unknown as ExecutionContext);

    await expect(
      activateFor(DocumentsController.prototype.getVersionManagement),
    ).resolves.toBe(true);
    await expect(
      activateFor(DocumentsController.prototype.previewVersion),
    ).resolves.toBe(true);
    await expect(
      activateFor(DocumentsController.prototype.downloadVersion),
    ).resolves.toBe(true);
    await expect(
      activateFor(DocumentsController.prototype.uploadRevision),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      activateFor(DocumentsController.prototype.acquireDocumentEditLock),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      activateFor(DocumentsController.prototype.markObsolete),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows USER to reach download resource authorization for a shared version but rejects an unshared ID', async () => {
    const { service } = setup('recipient', ['USER']);

    await expect(
      service.getVersionFile('document-1', 'version-shared', 'recipient'),
    ).rejects.toThrow('File dokumen tidak ditemukan di penyimpanan.');
    await expect(
      service.getVersionFile('document-1', 'version-private', 'recipient'),
    ).rejects.toThrow('Versi dokumen tidak ditemukan.');
  });

  it('returns only the shared version in document detail for a version recipient', async () => {
    const { service } = setup('recipient');

    const detail = await service.findOne('document-1', 'recipient');

    expect(detail.versions.map((version: TestVersion) => version.id)).toEqual([
      'version-shared',
    ]);
  });

  it('keeps version management and comparison history scoped to shared versions', async () => {
    const { service } = setup('recipient');

    const history = await service.getVersionManagement(
      'document-1',
      'recipient',
    );
    const comparison = await service.getComparisonVersions(
      'document-1',
      'recipient',
    );

    expect(history.versions.map((version: TestVersion) => version.id)).toEqual([
      'version-shared',
    ]);
    expect(comparison.data.map((version: TestVersion) => version.id)).toEqual([
      'version-shared',
    ]);
  });

  it('rejects a manipulated unshared version ID for download and preview service paths', async () => {
    const { service, prisma } = setup('recipient');
    const controller = new DocumentsController(service);
    const request = { user: { id: 'recipient' } };
    const response = {
      download: vi.fn(),
      setHeader: vi.fn(),
      sendFile: vi.fn(),
    };

    await expect(
      controller.downloadVersion(
        'document-1',
        'version-private',
        request as any,
        response as any,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.previewVersion(
        'document-1',
        'version-private',
        response as any,
        request as any,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(response.download).not.toHaveBeenCalled();
    expect(response.sendFile).not.toHaveBeenCalled();
    // Both HTTP handlers reach the same target-version authorization path.
    expect(prisma.documentVersion.findFirst).toHaveBeenCalledTimes(2);
  });

  it('returns 404 for a user with no document or version access', async () => {
    const { service } = setup('outsider');

    await expect(
      service.findOne('document-1', 'outsider'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getVersionFile('document-1', 'version-private', 'outsider'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeps full owner access to every version and download authorization', async () => {
    const { service, prisma } = setup('owner');

    const detail = await service.findOne('document-1', 'owner');
    expect(detail.versions.map((version: TestVersion) => version.id)).toEqual([
      'version-shared',
      'version-private',
    ]);

    await expect(
      service.getVersionFile('document-1', 'version-private', 'owner'),
    ).rejects.toThrow('File dokumen tidak ditemukan di penyimpanan.');
    // Full-document access still checks that the requested version is current.
    expect(prisma.documentVersion.findFirst).toHaveBeenCalledTimes(2);
  });

  it('hides obsolete versions from full document readers and direct-share recipients', async () => {
    const owner = setup('owner', ['IT_SUPERADMIN']);
    const recipient = setup('recipient', ['USER', 'DEPARTMENT_HEAD']);

    const ownerDetail = await owner.service.findOne('document-1', 'owner');
    const ownerHistory = await owner.service.getVersionManagement(
      'document-1',
      'owner',
    );
    await expect(
      owner.service.getVersionFile(
        'document-1',
        'version-obsolete-direct',
        'owner',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    const recipientDetail = await recipient.service.findOne(
      'document-1',
      'recipient',
    );
    const recipientHistory = await recipient.service.getVersionManagement(
      'document-1',
      'recipient',
    );
    const departmentReader = setup(
      'recipient',
      ['USER'],
      DocumentWorkspaceType.DEPARTMENT,
    );
    departmentReader.versions.forEach((version) => {
      version.shares = [];
      version.sharedToAllAt = null;
    });
    const departmentDetail = await departmentReader.service.findOne(
      'document-1',
      'recipient',
    );

    for (const versions of [
      ownerDetail.versions,
      ownerHistory.versions,
      recipientDetail.versions,
      recipientHistory.versions,
      departmentDetail.versions,
    ]) {
      expect(versions.map((version: TestVersion) => version.id)).not.toContain(
        'version-obsolete-direct',
      );
    }
  });

  it('rejects obsolete versions through access, Compare, Preview, Download, and Working Copy paths', async () => {
    const { service, prisma } = setup('recipient', ['USER', 'DEPARTMENT_HEAD']);
    const controller = new DocumentsController(service);
    const request = { user: { id: 'recipient' } };
    const response = {
      download: vi.fn(),
      setHeader: vi.fn(),
      sendFile: vi.fn(),
    };

    await expect(
      service.getVersionFile(
        'document-1',
        'version-obsolete-direct',
        'recipient',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    const obsoleteAccessQuery = prisma.documentVersion.findFirst.mock.calls.find(
      ([args]) => args.where.id === 'version-obsolete-direct',
    )?.[0];
    expect(obsoleteAccessQuery?.where).toEqual(
      expect.objectContaining({
        isObsolete: false,
        OR: expect.arrayContaining([
          expect.objectContaining({
            audienceGrants: {
              some: { scope: 'ALL_USERS', revokedAt: null },
            },
          }),
        ]),
      }),
    );
    await expect(
      controller.downloadVersion(
        'document-1',
        'version-obsolete-direct',
        request as any,
        response as any,
        vi.fn() as any,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      controller.previewVersion(
        'document-1',
        'version-obsolete-direct',
        response as any,
        request as any,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getComparisonVersions('document-1', 'recipient'),
    ).resolves.toMatchObject({
      data: expect.not.arrayContaining([
        expect.objectContaining({ id: 'version-obsolete-direct' }),
      ]),
    });
    await expect(
      service.compareDocumentVersions(
        'document-1',
        {
          fromVersionId: 'version-shared',
          toVersionId: 'version-obsolete-direct',
        } as any,
        'recipient',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createWorkingCopy(
        'document-1',
        'version-obsolete-direct',
        'recipient',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createTemporaryWorkingCopy(
        'document-1',
        'version-obsolete-direct',
        'recipient',
        'lock-token',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(response.download).not.toHaveBeenCalled();
    expect(response.sendFile).not.toHaveBeenCalled();
  });

  it('keeps access granted to a version published through Share All scoped to that version', async () => {
    const { service, versions } = setup('recipient');
    versions[0].shares = [];
    versions[0].sharedToAllAt = new Date();

    const detail = await service.findOne('document-1', 'recipient');

    expect(detail.versions.map((version: TestVersion) => version.id)).toEqual([
      'version-shared',
    ]);
  });

  it('does not let a version recipient use an unshared source version for a Working Copy', async () => {
    const { service } = setup('recipient');

    await expect(
      service.createWorkingCopy('document-1', 'version-private', 'recipient'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.createTemporaryWorkingCopy(
        'document-1',
        'version-private',
        'recipient',
        'lock-token',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('filters obsolete source versions from existing Working Copy and temporary-copy reads', async () => {
    const { service, prisma } = setup('recipient');

    await expect(
      service.getWorkingCopyFile('document-1', 'copy-1', 'recipient'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.getTemporaryWorkingCopyFile(
        'document-1',
        'temporary-copy-1',
        'recipient',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.workingCopy.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sourceVersion: { is: { isObsolete: false } },
        }),
      }),
    );
    expect(prisma.temporaryWorkingCopy.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sourceVersion: { is: { isObsolete: false } },
        }),
      }),
    );
  });
});
