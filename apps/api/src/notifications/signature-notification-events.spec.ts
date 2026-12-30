import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { SignatureRequestService } from '../signature/signature-request.service.js';
import { SigningWorkingCopyService } from '../signature-working-copy/signing-working-copy.service.js';

function createSignatureServiceHarness() {
  const notificationsService = {
    createNotification: vi.fn().mockResolvedValue({}),
    createNotificationsMany: vi.fn().mockResolvedValue({
      createdCount: 0,
      skippedCount: 0,
      failedCount: 0,
    }),
  };
  const recipientResolver = {
    resolveDocumentControlRecipients: vi
      .fn()
      .mockResolvedValue(['dc-1', 'dc-2']),
    resolveAssignedOrDocumentControlFallback: vi
      .fn()
      .mockImplementation(async (assigned?: string | null) =>
        assigned ? [assigned] : ['dc-1', 'dc-2'],
      ),
    resolveActiveUsers: vi
      .fn()
      .mockImplementation(async (ids: Array<string | null | undefined>) => [
        ...new Set(ids.filter((id): id is string => Boolean(id))),
      ]),
    resolveCompletionRecipients: vi.fn(),
  };

  const prisma = {
    $transaction: vi.fn(),
    user: { findMany: vi.fn(), findUnique: vi.fn() },
    signatureRequest: { findUnique: vi.fn(), findFirst: vi.fn() },
  };
  const auditLogService = {
    logInTransaction: vi.fn().mockResolvedValue(undefined),
  };
  const qrPlacementService = {
    initializeForRequestInTransaction: vi.fn().mockResolvedValue(undefined),
  };
  const signingWorkingCopyService = {
    initializeFromSourceVersion: vi.fn().mockResolvedValue(undefined),
  };

  const service = new SignatureRequestService(
    prisma as never,
    auditLogService as never,
    {} as never,
    notificationsService as never,
    {} as never,
    {} as never,
    {} as never,
    qrPlacementService as never,
    signingWorkingCopyService as never,
    recipientResolver as never,
  );

  return {
    service,
    prisma,
    notificationsService,
    recipientResolver,
    auditLogService,
  };
}

describe('Signature workflow notification events', () => {
  it('notifies requester and assigned Document Control on approveManagementReview', async () => {
    const { service, prisma, notificationsService } =
      createSignatureServiceHarness();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'req-1' }]),
      signatureRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'req-1',
          requestNumber: 'SIG-001',
          requesterId: 'requester-1',
          reviewedById: 'dc-assigned',
          status: 'PENDING_MANAGEMENT_REVIEW',
          managementReviewerId: 'mgmt-1',
          managementReviewStatus: 'PENDING',
          signers: [{ id: 's1', signerUserId: 'mgmt-1', status: 'PENDING', stepOrder: 1 }],
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.signatureRequest.findUnique.mockResolvedValue({
      id: 'req-1',
      status: 'PENDING_MANAGEMENT_REVIEW',
      managementReviewerId: 'mgmt-1',
      managementReviewStatus: 'PENDING',
      reviewedById: 'dc-assigned',
      documentVersion: {
        originalFileName: 'doc.pdf',
        mimeType: 'application/pdf',
      },
    });
    prisma.$transaction.mockImplementation(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    await service.approveManagementReview('req-1', 'mgmt-1', 'OK');

    expect(notificationsService.createNotificationsMany).toHaveBeenCalledTimes(1);
    const items = notificationsService.createNotificationsMany.mock.calls[0][0];
    expect(items.map((item: { recipientId: string }) => item.recipientId)).toEqual([
      'requester-1',
      'dc-assigned',
    ]);
    expect(items[0].idempotencyKey).toBe('sig:req-1:mgmt-approved:requester-1');
    expect(items[1].idempotencyKey).toBe('sig:req-1:mgmt-approved:dc-assigned');
  });

  it('notifies requester and Document Control on requestManagementCorrection', async () => {
    const { service, prisma, notificationsService } =
      createSignatureServiceHarness();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'req-2' }]),
      signatureRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'req-2',
          requestNumber: 'SIG-002',
          requesterId: 'requester-2',
          reviewedById: 'dc-2',
          status: 'PENDING_MANAGEMENT_REVIEW',
          managementReviewerId: 'mgmt-1',
          managementReviewStatus: 'PENDING',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      signatureCorrectionLog: { create: vi.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    await service.requestManagementCorrection(
      'req-2',
      'mgmt-1',
      'Lampiran belum lengkap',
    );

    const items = notificationsService.createNotificationsMany.mock.calls[0][0];
    expect(items.map((item: { recipientId: string }) => item.recipientId)).toEqual([
      'requester-2',
      'dc-2',
    ]);
    expect(items[0].type).toBe('SIGNATURE_REQUEST_RETURNED');
  });

  it('notifies requester and Document Control on rejectManagementReview', async () => {
    const { service, prisma, notificationsService } =
      createSignatureServiceHarness();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'req-3' }]),
      signatureRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'req-3',
          requestNumber: 'SIG-003',
          requesterId: 'requester-3',
          reviewedById: 'dc-3',
          status: 'PENDING_MANAGEMENT_REVIEW',
          managementReviewerId: 'mgmt-1',
          managementReviewStatus: 'PENDING',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma.$transaction.mockImplementation(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    await service.rejectManagementReview('req-3', 'mgmt-1', 'Tidak disetujui');

    const items = notificationsService.createNotificationsMany.mock.calls[0][0];
    expect(items.map((item: { recipientId: string }) => item.recipientId)).toEqual([
      'requester-3',
      'dc-3',
    ]);
    expect(items[0].type).toBe('SIGNATURE_REQUEST_DECISION');
    expect(items[1].idempotencyKey).toBe('sig:req-3:mgmt-rejected:dc-3');
  });

  it('does NOT send notifications when management approval transaction rolls back', async () => {
    const { service, prisma, notificationsService } =
      createSignatureServiceHarness();
    prisma.signatureRequest.findUnique.mockResolvedValue({
      id: 'req-rollback',
      status: 'PENDING_MANAGEMENT_REVIEW',
      managementReviewerId: 'mgmt-1',
      managementReviewStatus: 'PENDING',
      reviewedById: 'dc-1',
      documentVersion: {
        originalFileName: 'doc.pdf',
        mimeType: 'application/pdf',
      },
    });
    prisma.$transaction.mockRejectedValue(new Error('TX_ROLLBACK'));

    await expect(
      service.approveManagementReview('req-rollback', 'mgmt-1', 'OK'),
    ).rejects.toThrow('TX_ROLLBACK');

    expect(notificationsService.createNotificationsMany).not.toHaveBeenCalled();
  });

  it('notifies all active DOCUMENT_CONTROL users on resubmitCorrection', async () => {
    const { service, prisma, notificationsService } =
      createSignatureServiceHarness();
    const submittedAt = new Date('2026-12-29T01:00:00.000Z');
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'req-resub' }]),
      signatureRequest: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'req-resub',
            requestNumber: 'SIG-004',
            requesterId: 'requester-4',
            status: 'NEEDS_CORRECTION',
            requestNote: 'old',
            managementReviewerId: null,
            managementReviewStatus: null,
            managementReviewNote: null,
          })
          .mockResolvedValueOnce({
            id: 'req-resub',
            requestNumber: 'SIG-004',
            status: 'SUBMITTED',
            requestNote: 'fixed',
            submittedAt,
            managementReviewStatus: null,
            managementReviewNote: null,
          }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      signatureCorrectionLog: { create: vi.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation(async (cb: (client: typeof tx) => unknown) =>
      cb(tx),
    );

    await service.resubmitCorrection('req-resub', 'requester-4', 'fixed');

    const items = notificationsService.createNotificationsMany.mock.calls[0][0];
    expect(items.map((item: { recipientId: string }) => item.recipientId)).toEqual([
      'dc-1',
      'dc-2',
    ]);
    expect(items[0].type).toBe('SIGNATURE_REQUEST_SUBMITTED');
    expect(items[0].idempotencyKey).toBe(
      `sig:req-resub:resubmitted:${submittedAt.toISOString()}:dc-1`,
    );
  });

  it('skips duplicate completion notification when SigningWorkingCopy is already LOCKED and request already COMPLETED', async () => {
    const docxBytes = Buffer.from('docx');
    const docxChecksum = createHash('sha256').update(docxBytes).digest('hex');
    const notificationsService = {
      createNotificationsMany: vi.fn(),
    };
    const recipientResolver = {
      resolveCompletionRecipients: vi
        .fn()
        .mockResolvedValue(['requester-1', 'dc-1', 'signer-1']),
    };
    const signerRow = {
      id: 'sig-1',
      signerUserId: 'signer-1',
      status: 'APPROVED',
      stepOrder: 1,
      qrPlacement: {
        id: 'qr-1',
        profileVerificationIdentifier: 'ver-1',
        floatingObjectId: 'obj-1',
        state: 'LOCKED',
        placedAtRevision: 2,
        placedAtChecksum: docxChecksum,
      },
    };
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'req-lock' }]),
      signatureRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'req-lock',
          requestNumber: 'SIG-005',
          requesterId: 'requester-1',
          status: 'COMPLETED',
          reviewedById: 'dc-1',
        }),
      },
      signatureSigner: {
        findMany: vi.fn().mockResolvedValue([signerRow]),
      },
      signatureWorkingCopy: {
        findUnique: vi.fn().mockResolvedValue({
          currentRevision: 2,
          currentChecksum: docxChecksum,
          status: 'LOCKED',
        }),
      },
    };
    const prisma = {
      signatureRequest: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'req-lock',
          status: 'COMPLETED',
          reviewedById: 'dc-1',
        }),
      },
      signatureWorkingCopy: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'wc-1',
          status: 'LOCKED',
          currentRevision: 2,
          currentChecksum: docxChecksum,
        }),
      },
      signatureSigner: {
        findMany: vi.fn().mockResolvedValue([signerRow]),
      },
      signatureWorkingCopyRevision: {
        findUnique: vi.fn().mockResolvedValue({
          revision: 2,
          storageKey: 'key',
          checksumSha256: docxChecksum,
          fileName: 'doc.docx',
        }),
      },
      $transaction: vi.fn().mockImplementation(async (cb: (client: typeof tx) => unknown) =>
        cb(tx),
      ),
    };
    const storage = {
      resolveManagedPath: vi.fn().mockReturnValue('dummy.docx'),
      readRevisionBytes: vi.fn().mockResolvedValue(docxBytes),
      readSigningDocx: vi.fn().mockResolvedValue(docxBytes),
    };
    const placement = {
      signerId: 'sig-1',
      floatingObjectId: 'obj-1',
      persistentDrawingId: 'obj-1',
      profileVerificationIdentifier: 'ver-1',
      anchorKind: 'page',
      partName: 'word/document.xml',
      imagePartName: 'word/media/image1.png',
      imageSha256: 'img-sha',
      widthEmu: 100,
      heightEmu: 100,
      offsetXEmu: 0,
      offsetYEmu: 0,
      pageIndex: 0,
      relativeFromH: 'page',
      relativeFromV: 'page',
      wrapType: 'none',
    };
    const qrVerifier = {
      verifyDocx: vi.fn().mockResolvedValue({
        placements: [placement],
      }),
    };

    const service = new SigningWorkingCopyService(
      prisma as never,
      { logInTransaction: vi.fn() } as never,
      {} as never,
      storage as never,
      qrVerifier as never,
      {} as never,
      {} as never,
      undefined,
      notificationsService as never,
      recipientResolver as never,
    );

    vi.spyOn(
      service as unknown as {
        readCurrentRevision: (id: string) => Promise<unknown>;
      },
      'readCurrentRevision',
    ).mockResolvedValue({
      revision: 2,
      checksumSha256: docxChecksum,
      bytes: docxBytes,
    });

    const result = await service.lockWorkingCopy({
      signatureRequestId: 'req-lock',
      actorUserId: 'signer-1',
      expectedRevision: 2,
    });

    expect(result.status).toBe('LOCKED');
    expect(notificationsService.createNotificationsMany).not.toHaveBeenCalled();
  });
});
