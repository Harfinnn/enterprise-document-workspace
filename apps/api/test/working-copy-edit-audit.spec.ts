import { InternalServerErrorException } from '@nestjs/common';
import { resolve } from 'node:path';
import { DocumentsService } from '../src/documents/documents.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { AuditLogService } from '../src/audit/audit-log.service.js';

function setup(options?: { updateError?: Error; auditError?: Error }) {
  const actorId = 'actor-1';
  const workingCopyId = 'working-copy-1';
  const storageKey = 'working-copies/test-copy.pdf';
  const savedFile = {
    absolutePath: resolve(process.cwd(), 'storage', storageKey),
    storageKey,
    checksumSha256: 'new-checksum',
  };
  let databaseValue = 'old-name.pdf';
  const workingCopyState = () => databaseValue;
  const tx = {
    workingCopy: {
      update: vi.fn(async ({ data }: any) => {
        if (options?.updateError) throw options.updateError;
        databaseValue = data.originalFileName;
        return {
          id: workingCopyId,
          documentId: 'document-1',
          sourceVersionId: 'version-1',
          originalFileName: data.originalFileName,
          mimeType: data.mimeType,
          fileSize: data.fileSize,
          status: 'DRAFT',
          updatedAt: new Date('2026-12-07T00:00:00Z'),
        };
      }),
    },
  };
  const prisma = {
    workingCopy: {
      findFirst: vi.fn().mockResolvedValue({
        id: workingCopyId,
        storageKey,
        document: {
          workspaceType: 'PERSONAL',
          ownerId: actorId,
          departmentId: null,
        },
      }),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({
        isActive: true,
        departmentId: 'department-1',
        userRoles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
      }),
    },
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) => {
      const before = databaseValue;
      try {
        return await callback(tx);
      } catch (error) {
        databaseValue = before;
        throw error;
      }
    }),
  };
  const auditLogService = {
    logInTransaction: vi.fn(async () => {
      if (options?.auditError) throw options.auditError;
    }),
  };
  const service = new DocumentsService(
    prisma as unknown as PrismaService,
    auditLogService as unknown as AuditLogService,
  );
  vi.spyOn(service as any, 'saveWorkingCopyFile').mockResolvedValue(savedFile);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const file = {
    originalname: 'edited.pdf',
    mimetype: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7'),
    size: 8,
  } as Express.Multer.File;

  return {
    service,
    prisma,
    tx,
    auditLogService,
    file,
    workingCopyState,
  };
}

describe('Working Copy edit audit', () => {
  it('saves a Working Copy and records one DOCUMENT_EDITED event in the same transaction', async () => {
    const { service, prisma, tx, auditLogService, file } = setup();

    const result = await service.saveWorkingCopy(
      'document-1',
      'working-copy-1',
      file,
      'actor-1',
    );

    expect(result.message).toBe('Working Copy berhasil disimpan.');
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.workingCopy.update).toHaveBeenCalledOnce();
    expect(auditLogService.logInTransaction).toHaveBeenCalledOnce();
    expect(auditLogService.logInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actorUserId: 'actor-1',
        action: 'DOCUMENT_EDITED',
        entityType: 'DOCUMENT_VERSION',
        entityId: 'version-1',
        metadata: expect.objectContaining({
          documentId: 'document-1',
          versionId: 'version-1',
          workingCopyId: 'working-copy-1',
          fileName: 'edited.pdf',
          fileSize: 8,
        }),
      }),
    );
  });

  it('does not emit an edit event when the Working Copy update fails', async () => {
    const { service, tx, auditLogService, file } = setup({
      updateError: new Error('update failed'),
    });

    await expect(
      service.saveWorkingCopy('document-1', 'working-copy-1', file, 'actor-1'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(tx.workingCopy.update).toHaveBeenCalledOnce();
    expect(auditLogService.logInTransaction).not.toHaveBeenCalled();
  });

  it('rolls back the update and reports failure when audit persistence fails', async () => {
    const { service, prisma, tx, auditLogService, file, workingCopyState } =
      setup({ auditError: new Error('audit failed') });

    await expect(
      service.saveWorkingCopy('document-1', 'working-copy-1', file, 'actor-1'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(prisma.$transaction).toHaveBeenCalledOnce();
    expect(tx.workingCopy.update).toHaveBeenCalledOnce();
    expect(auditLogService.logInTransaction).toHaveBeenCalledOnce();
    expect(workingCopyState()).toBe('old-name.pdf');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
