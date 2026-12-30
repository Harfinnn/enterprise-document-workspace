import 'reflect-metadata';

import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';

import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
  StreamableFile,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import type { AuditLogService } from '../audit/audit-log.service.js';
import { PERMISSIONS_KEY } from '../auth/decorators/permissions.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { ROUTE_POLICY_MANIFEST } from '../authorization/route-policy-manifest.js';
import type { DocumentsService } from '../documents/documents.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SignatureQrDocxVerifierService } from '../signature/signature-qr-docx-verifier.service.js';
import type { SignatureRequestService } from '../signature/signature-request.service.js';
import type { DocxCompletionWatermarkService } from './docx-completion-watermark.service.js';
import type { PdfWatermarkFlattenerService } from './pdf-watermark-flattener.service.js';
import { SigningWorkingCopyController } from './signing-working-copy.controller.js';
import { SigningWorkingCopyService } from './signing-working-copy.service.js';
import type { SigningWorkingCopyStorageService } from './signing-working-copy-storage.service.js';

const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const REVISION_BYTES = Buffer.from('PK\u0003\u0004stored-working-copy-revision');
const FINAL_DOCX_BYTES = Buffer.from('PK\u0003\u0004completion-watermarked-docx');
const PDF_BYTES = Buffer.from('%PDF-1.7\nflattened-final-document');
const REVISION_CHECKSUM = createHash('sha256')
  .update(REVISION_BYTES)
  .digest('hex');
const PDF_CHECKSUM = createHash('sha256').update(PDF_BYTES).digest('hex');
const COMPLETED_AT = new Date('2026-12-28T01:02:03.000Z');

function createContext(options: {
  requestExists?: boolean;
  requestStatus?: string;
  completedAt?: Date | null;
  workspaceStatus?: string;
  accessError?: Error;
} = {}) {
  const requestStatus = options.requestStatus ?? 'COMPLETED';
  const completedAt =
    options.completedAt === undefined ? COMPLETED_AT : options.completedAt;

  const prisma = {
    signatureRequest: { findUnique: vi.fn() },
    signatureWatermarkSnapshot: {
      findUnique: vi.fn().mockResolvedValue({
        templateId: 'template-1',
        templateVersion: 4,
        configSnapshot: {
          pages: { mode: 'all' },
        },
      }),
    },
    watermarkTemplate: { findFirst: vi.fn().mockResolvedValue(null) },
    signatureWorkingCopy: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'workspace-1',
        signatureRequestId: 'request-1',
        currentRevision: 1,
        currentChecksum: REVISION_CHECKSUM,
        status: options.workspaceStatus ?? 'LOCKED',
      }),
    },
    signatureWorkingCopyRevision: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'revision-row-1',
        revision: 1,
        storageKey: 'signing-working-copies/revision-1.docx',
        checksumSha256: REVISION_CHECKSUM,
        fileName: 'Surat Pengajuan.docx',
        mimeType: DOCX_MIME_TYPE,
        fileSize: BigInt(REVISION_BYTES.length),
        createdAt: new Date('2026-12-27T00:00:00.000Z'),
        createdById: 'actor-1',
      }),
    },
    user: { findUnique: vi.fn() },
  };

  if (options.requestExists === false) {
    prisma.signatureRequest.findUnique.mockResolvedValue(null);
  } else {
    prisma.signatureRequest.findUnique
      .mockResolvedValueOnce({
        id: 'request-1',
        requesterId: 'requester-1',
        reviewedById: 'reviewer-1',
        status: requestStatus,
        document: { departmentId: 'department-1' },
        signers: [{ signerUserId: 'signer-1' }],
      })
      .mockResolvedValueOnce({
        status: requestStatus,
        completedAt,
      });
  }

  const auditLogService = { log: vi.fn().mockResolvedValue(undefined) };
  const documentsService = {};
  const storage = {
    readSigningDocx: vi.fn().mockResolvedValue(REVISION_BYTES),
  };
  const qrVerifier = {};
  const completionWatermark = {
    addConfiguredWatermark: vi.fn().mockResolvedValue(FINAL_DOCX_BYTES),
    addCompletionTimestamp: vi.fn().mockResolvedValue(FINAL_DOCX_BYTES),
  };
  const pdfWatermarkFlattener = {
    convertAndFlattenDocx: vi.fn().mockResolvedValue({
      pdfBytes: PDF_BYTES,
      checksumSha256: PDF_CHECKSUM,
      pageCount: 2,
      dpi: 300,
      fileSize: String(PDF_BYTES.length),
      mimeType: 'application/pdf',
    }),
  };
  const signatureRequestAccess = {
    assertRequestAccess: options.accessError
      ? vi.fn().mockRejectedValue(options.accessError)
      : vi.fn().mockResolvedValue(undefined),
  };

  const service = new SigningWorkingCopyService(
    prisma as unknown as PrismaService,
    auditLogService as unknown as AuditLogService,
    documentsService as unknown as DocumentsService,
    storage as unknown as SigningWorkingCopyStorageService,
    qrVerifier as unknown as SignatureQrDocxVerifierService,
    completionWatermark as unknown as DocxCompletionWatermarkService,
    pdfWatermarkFlattener as unknown as PdfWatermarkFlattenerService,
    signatureRequestAccess as unknown as SignatureRequestService,
  );

  return {
    service,
    prisma,
    auditLogService,
    storage,
    completionWatermark,
    pdfWatermarkFlattener,
    signatureRequestAccess,
  };
}

async function streamableToBuffer(file: StreamableFile): Promise<Buffer> {
  const stream = file.getStream() as Readable;
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk as Buffer));
  }
  return Buffer.concat(chunks);
}

function controllerMethodMetadata(metadataKey: string, propertyKey: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    SigningWorkingCopyController.prototype,
    propertyKey,
  );
  return Reflect.getMetadata(metadataKey, descriptor?.value as object);
}

describe('SigningWorkingCopyController final PDF endpoint', () => {
  const readFinalPdf = vi.fn().mockResolvedValue({
    bytes: PDF_BYTES,
    fileName: 'Surat Pengajuan.pdf',
    revision: 2,
    checksumSha256: REVISION_CHECKSUM,
    pdfChecksumSha256: PDF_CHECKSUM,
    pageCount: 2,
    dpi: 300,
  });
  const service = {
    readFinalPdf,
  } as unknown as SigningWorkingCopyService;

  const controller = new SigningWorkingCopyController(service);

  it('streams the flattened PDF with DOCX-consistent filename and security headers', async () => {
    const setHeader = vi.fn();
    const response = { set: setHeader } as unknown as Response;
    const request = {
      user: { id: 'actor-1' },
    } as unknown as Request & { user: { id: string } };

    const file = await controller.getFinalPdf(
      'request-uuid-1',
      request,
      response,
    );

    expect(readFinalPdf).toHaveBeenCalledWith('request-uuid-1', 'actor-1');
    expect(setHeader).toHaveBeenCalledWith({
      'Content-Type': 'application/pdf',
      'Content-Disposition':
        "attachment; filename*=UTF-8''Surat%20Pengajuan.pdf",
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Working-Copy-Revision': '2',
      'X-Working-Copy-Checksum': REVISION_CHECKSUM,
      'X-PDF-Page-Count': '2',
      'X-PDF-SHA256': PDF_CHECKSUM,
      'X-PDF-DPI': '300',
    });
    expect(file).toBeInstanceOf(StreamableFile);
    expect(await streamableToBuffer(file)).toEqual(PDF_BYTES);
  });

  it('uses the same guards and permission as final DOCX download and is registered in route policy', () => {
    const classGuards = Reflect.getMetadata(
      GUARDS_METADATA,
      SigningWorkingCopyController,
    ) as unknown[];
    const guardNames = classGuards.map((guard) =>
      typeof guard === 'function' ? guard.name : '',
    );

    expect(guardNames).toEqual([JwtAuthGuard.name, PermissionsGuard.name]);
    expect(
      controllerMethodMetadata(PERMISSIONS_KEY, 'getFinalPdf'),
    ).toEqual(['document.download']);
    expect(
      controllerMethodMetadata(PERMISSIONS_KEY, 'getFinalPdf'),
    ).toEqual(controllerMethodMetadata(PERMISSIONS_KEY, 'getFinalDocx'));
    expect(controllerMethodMetadata(PATH_METADATA, 'getFinalPdf')).toBe(
      ':id/final-docx/pdf',
    );
    expect(controllerMethodMetadata(METHOD_METADATA, 'getFinalPdf')).toBe(
      RequestMethod.GET,
    );

    const manifestEntry = ROUTE_POLICY_MANIFEST.find(
      (entry) =>
        entry.controller === 'SigningWorkingCopyController' &&
        entry.handler === 'getFinalPdf',
    );

    expect(manifestEntry).toMatchObject({
      controller: 'SigningWorkingCopyController',
      handler: 'getFinalPdf',
      method: 'GET',
      path: '/api/signature-requests/:id/final-docx/pdf',
      classification: 'JWT_PERMISSION_AND_RESOURCE_POLICY',
      requiredRoles: [],
      requiredPermissions: ['document.download'],
      guards: ['JwtAuthGuard', 'PermissionsGuard'],
    });
  });
});

describe('SigningWorkingCopyService final PDF download', () => {
  it('flattens the completion-watermarked final DOCX through the PDF pipeline at 300 DPI', async () => {
    const context = createContext();

    const result = await context.service.readFinalPdf('request-1', 'actor-1');

    expect(context.pdfWatermarkFlattener.convertAndFlattenDocx).toHaveBeenCalledTimes(
      1,
    );
    const [inputBytes, options] =
      context.pdfWatermarkFlattener.convertAndFlattenDocx.mock.calls[0];
    expect(inputBytes).toEqual(FINAL_DOCX_BYTES);
    expect(options).toEqual({ dpi: 300 });
    expect(context.completionWatermark.addConfiguredWatermark).toHaveBeenCalledWith(
      REVISION_BYTES,
      COMPLETED_AT,
      expect.objectContaining({ pages: { mode: 'all' } }),
      expect.any(Date),
    );

    expect(result).toMatchObject({
      bytes: PDF_BYTES,
      fileName: 'Surat Pengajuan.pdf',
      mimeType: 'application/pdf',
      fileSize: String(PDF_BYTES.length),
      pageCount: 2,
      dpi: 300,
      checksumSha256: REVISION_CHECKSUM,
      pdfChecksumSha256: PDF_CHECKSUM,
      revision: 1,
    });
    expect(context.auditLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'actor-1',
        action: 'SIGNATURE_FINAL_PDF_DOWNLOADED',
        entityType: 'SignatureRequest',
        entityId: 'request-1',
        metadata: expect.objectContaining({
          workspaceId: 'workspace-1',
          revision: 1,
          checksumSha256: REVISION_CHECKSUM,
          completedAt: COMPLETED_AT.toISOString(),
          watermarkApplied: true,
          watermarkSource: 'snapshot',
          pdfChecksumSha256: PDF_CHECKSUM,
          pdfPageCount: 2,
          pdfDpi: 300,
          pdfFileSize: String(PDF_BYTES.length),
        }),
      }),
    );
    expect(context.auditLogService.log).not.toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SIGNATURE_FINAL_DOCX_DOWNLOADED',
      }),
    );
  });

  it('does not record a PDF download when flattening fails', async () => {
    const context = createContext();
    const flattenError = new Error('OpenDoc conversion failed');
    context.pdfWatermarkFlattener.convertAndFlattenDocx.mockRejectedValueOnce(
      flattenError,
    );

    await expect(
      context.service.readFinalPdf('request-1', 'actor-1'),
    ).rejects.toThrow(flattenError);
    expect(context.auditLogService.log).not.toHaveBeenCalled();
  });

  it('uses one fresh download timestamp for the DOCX input and PDF output of each download', async () => {
    const firstDownload = new Date('2026-12-28T07:25:00.000Z');
    const secondDownload = new Date('2026-12-28T08:10:00.000Z');

    vi.useFakeTimers();
    try {
      const firstContext = createContext();
      vi.setSystemTime(firstDownload);
      await firstContext.service.readFinalPdf('request-1', 'actor-1');
      const [firstTimestamp] =
        firstContext.completionWatermark.addConfiguredWatermark.mock.calls[0]?.slice(
          -1,
        ) ?? [];
      expect(firstTimestamp).toEqual(firstDownload);
      expect(
        firstContext.pdfWatermarkFlattener.convertAndFlattenDocx.mock.calls[0]?.[0],
      ).toBe(FINAL_DOCX_BYTES);
      expect(
        firstContext.completionWatermark.addConfiguredWatermark,
      ).toHaveBeenCalledTimes(1);

      const secondContext = createContext();
      vi.setSystemTime(secondDownload);
      await secondContext.service.readFinalPdf('request-1', 'actor-1');
      const [secondTimestamp] =
        secondContext.completionWatermark.addConfiguredWatermark.mock.calls[0]?.slice(
          -1,
        ) ?? [];
      expect(secondTimestamp).toEqual(secondDownload);
      expect(secondTimestamp).not.toEqual(firstTimestamp);
      expect(
        secondContext.pdfWatermarkFlattener.convertAndFlattenDocx.mock.calls[0]?.[0],
      ).toBe(FINAL_DOCX_BYTES);
      expect(
        secondContext.completionWatermark.addConfiguredWatermark,
      ).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the existing final DOCX download behavior without invoking the PDF pipeline', async () => {
    const context = createContext();

    const result = await context.service.readFinalDocx('request-1', 'actor-1');

    expect(result).toMatchObject({
      bytes: FINAL_DOCX_BYTES,
      fileName: 'Surat Pengajuan.docx',
      fileSize: String(FINAL_DOCX_BYTES.length),
      revision: 1,
      checksumSha256: REVISION_CHECKSUM,
    });
    expect(context.auditLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SIGNATURE_FINAL_DOCX_DOWNLOADED',
      }),
    );
    expect(
      context.pdfWatermarkFlattener.convertAndFlattenDocx,
    ).not.toHaveBeenCalled();
  });

  it.each(['readFinalDocx', 'readFinalPdf'] as const)(
    'rejects %s for a request that is not COMPLETED before watermarking/flattening',
    async (method) => {
      const context = createContext({
        requestStatus: 'IN_SIGNATURE',
        completedAt: null,
      });

      await expect(
        context.service[method]('request-1', 'actor-1'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        context.completionWatermark.addConfiguredWatermark,
      ).not.toHaveBeenCalled();
      expect(
        context.pdfWatermarkFlattener.convertAndFlattenDocx,
      ).not.toHaveBeenCalled();
      expect(context.auditLogService.log).not.toHaveBeenCalled();
    },
  );

  it('rejects a COMPLETED request without completedAt before flattening', async () => {
    const context = createContext({ completedAt: null });

    await expect(
      context.service.readFinalPdf('request-1', 'actor-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      context.pdfWatermarkFlattener.convertAndFlattenDocx,
    ).not.toHaveBeenCalled();
    expect(context.auditLogService.log).not.toHaveBeenCalled();
  });

  it('rejects a PDF download when the signing working copy is not LOCKED', async () => {
    const context = createContext({ workspaceStatus: 'OPEN' });

    await expect(
      context.service.readFinalPdf('request-1', 'actor-1'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(
      context.pdfWatermarkFlattener.convertAndFlattenDocx,
    ).not.toHaveBeenCalled();
    expect(context.auditLogService.log).not.toHaveBeenCalled();
  });

  it('rejects an unauthorized actor before reading or flattening the final DOCX', async () => {
    const accessError = new ForbiddenException(
      'Kamu tidak memiliki akses untuk melihat pengajuan tanda tangan ini.',
    );
    const context = createContext({ accessError });

    await expect(
      context.service.readFinalPdf('request-1', 'actor-1'),
    ).rejects.toThrow(accessError);
    expect(context.signatureRequestAccess.assertRequestAccess).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'actor-1',
        requesterId: 'requester-1',
        reviewedById: 'reviewer-1',
        status: 'COMPLETED',
        signerUserIds: ['signer-1'],
      }),
    );
    expect(context.storage.readSigningDocx).not.toHaveBeenCalled();
    expect(
      context.pdfWatermarkFlattener.convertAndFlattenDocx,
    ).not.toHaveBeenCalled();
    expect(context.auditLogService.log).not.toHaveBeenCalled();
  });

  it('rejects a missing signature request before flattening', async () => {
    const context = createContext({ requestExists: false });

    await expect(
      context.service.readFinalPdf('missing-request', 'actor-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      context.pdfWatermarkFlattener.convertAndFlattenDocx,
    ).not.toHaveBeenCalled();
    expect(context.auditLogService.log).not.toHaveBeenCalled();
  });
});
