import { DocumentsController } from '../src/documents/documents.controller.js';
import { DocumentsService } from '../src/documents/documents.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import type { AuditLogService } from '../src/audit/audit-log.service.js';

describe('document audit event wiring', () => {
  it('records a download only after the response download callback succeeds', async () => {
    const service = {
      getVersionFile: vi.fn().mockResolvedValue({
        filePath: 'storage/test.docx',
        fileName: 'test.docx',
      }),
      recordSuccessfulDownload: vi.fn().mockResolvedValue(undefined),
    };
    const controller = new DocumentsController(
      service as unknown as DocumentsService,
    );
    const response = {
      headersSent: false,
      download: vi.fn(
        (_path: string, _name: string, callback: (error?: Error) => void) =>
          callback(),
      ),
    };
    await controller.downloadVersion(
      'doc-1',
      'version-1',
      { user: { id: 'user-1' } } as any,
      response as any,
      vi.fn(),
    );
    await Promise.resolve();
    expect(service.recordSuccessfulDownload).toHaveBeenCalledWith(
      'doc-1',
      'version-1',
      'user-1',
    );
  });

  it('does not record Preview activity', async () => {
    const service = {
      getVersionFile: vi.fn().mockResolvedValue({
        filePath: 'storage/test.docx',
        fileName: 'test.docx',
        mimeType:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        fileSize: '10',
      }),
      recordSuccessfulDownload: vi.fn(),
    };
    const controller = new DocumentsController(
      service as unknown as DocumentsService,
    );
    const response = { setHeader: vi.fn(), sendFile: vi.fn() };
    await controller.previewVersion(
      'doc-1',
      'version-1',
      response as any,
      { user: { id: 'user-1' } } as any,
    );
    expect(service.recordSuccessfulDownload).not.toHaveBeenCalled();
  });

  it('does not record a failed download transfer', async () => {
    const service = {
      getVersionFile: vi.fn().mockResolvedValue({
        filePath: 'storage/test.docx',
        fileName: 'test.docx',
      }),
      recordSuccessfulDownload: vi.fn(),
    };
    const controller = new DocumentsController(
      service as unknown as DocumentsService,
    );
    const transferError = new Error('transfer failed');
    const response = {
      headersSent: false,
      download: vi.fn(
        (_path: string, _name: string, callback: (error?: Error) => void) =>
          callback(transferError),
      ),
    };
    const next = vi.fn();
    await controller.downloadVersion(
      'doc-1',
      'version-1',
      { user: { id: 'user-1' } } as any,
      response as any,
      next,
    );
    expect(next).toHaveBeenCalledWith(transferError);
    expect(service.recordSuccessfulDownload).not.toHaveBeenCalled();
  });

  it('records version publication using the same transaction client as version creation', async () => {
    const tx = {
      $queryRaw: vi.fn(),
      documentVersion: {
        findFirst: vi.fn().mockResolvedValue({ storageKey: 'original.docx' }),
        create: vi.fn().mockResolvedValue({
          id: 'version-2',
          majorVersion: 2,
          minorVersion: 0,
          fileSize: 10n,
        }),
      },
      document: {
        findUnique: vi.fn().mockResolvedValue({
          currentMajorVersion: 1,
          currentMinorVersion: 0,
        }),
        update: vi.fn().mockResolvedValue({ id: 'doc-1' }),
      },
    };
    const audit = { logInTransaction: vi.fn().mockResolvedValue(undefined) };
    const service = new DocumentsService(
      {} as PrismaService,
      audit as unknown as AuditLogService,
    );
    await (service as any).createRevisionVersionInTransaction(tx, {
      documentId: 'doc-1',
      revisionType: 'MAJOR',
      originalFileName: 'revision.docx',
      storageKey: 'revision.docx',
      mimeType: 'application/docx',
      fileSize: 10n,
      checksumSha256: 'checksum',
      documentDate: null,
      expiredAt: null,
      changeNotes: 'Reviewed changes',
      uploadedById: 'actor-1',
    });
    expect(audit.logInTransaction).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        actorUserId: 'actor-1',
        action: 'DOCUMENT_VERSION_PUBLISHED',
        entityId: 'version-2',
      }),
    );
  });
});
