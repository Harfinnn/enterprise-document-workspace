import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { SignatureRequestService } from './signature-request.service.js';

const DOCUMENT_ID = '11111111-1111-4111-8111-111111111111';
const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const REQUESTER_ID = '33333333-3333-4333-8333-333333333333';
const CHECKSUM = 'a'.repeat(64);

type RequestRecord = {
  id: string;
  requestNumber: string;
  documentId: string;
  status: string;
};

function makeHarness(initialRequests: RequestRecord[] = []) {
  const requests = [...initialRequests];
  let requestId = 0;
  let snapshotId = 0;
  let transactionTail = Promise.resolve();

  const findActiveRequest = (where: {
    documentId: string;
    status: { in: readonly string[] };
  }) => {
    const match = requests.find(
      (request) =>
        request.documentId === where.documentId &&
        where.status.in.includes(request.status),
    );
    return match
      ? { id: match.id, requestNumber: match.requestNumber, status: match.status }
      : null;
  };

  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    signatureRequest: {
      findFirst: vi.fn(({ where }: { where: Parameters<typeof findActiveRequest>[0] }) =>
        Promise.resolve(findActiveRequest(where)),
      ),
      create: vi.fn(
        async ({ data }: { data: Record<string, unknown> }) => {
          requestId += 1;
          const created: RequestRecord = {
            id: `new-request-${requestId}`,
            requestNumber: String(data.requestNumber),
            documentId: String(data.documentId),
            status: String(data.status),
          };
          requests.push(created);
          return {
            id: created.id,
            requestNumber: created.requestNumber,
            status: created.status,
            documentId: created.documentId,
            documentVersionId: data.documentVersionId,
            documentMajorVersion: data.documentMajorVersion,
            documentMinorVersion: data.documentMinorVersion,
            requestNote: data.requestNote,
            submittedAt: data.submittedAt,
          };
        },
      ),
    },
    document: { findFirst: vi.fn().mockResolvedValue({ id: DOCUMENT_ID }) },
    documentVersion: {
      findFirst: vi.fn().mockResolvedValue({ id: VERSION_ID }),
    },
  };

  const prisma = {
    signatureRequest: {
      findFirst: vi.fn(
        ({ where }: { where: Parameters<typeof findActiveRequest>[0] }) =>
          Promise.resolve(findActiveRequest(where)),
      ),
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(async (callback: (client: typeof tx) => Promise<unknown>) => {
      const previous = transactionTail;
      let release!: () => void;
      transactionTail = new Promise<void>((resolve) => {
        release = resolve;
      });
      await previous;
      try {
        return await callback(tx);
      } finally {
        release();
      }
    }),
  };

  const auditLog = { logInTransaction: vi.fn().mockResolvedValue(undefined) };
  const service = new SignatureRequestService(
    prisma as never,
    auditLog as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const source = {
    document: {
      id: DOCUMENT_ID,
      documentNumber: 'DOC-TEST',
      title: 'Test DOCX',
    },
    version: {
      id: VERSION_ID,
      majorVersion: 1,
      minorVersion: 1,
      checksumSha256: CHECKSUM,
    },
    sourceFile: {
      filePath: 'test-source.docx',
      fileName: 'test-source.docx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
  };

  const internals = service as unknown as Record<string, unknown>;
  internals.getValidatedSourceVersion = vi.fn().mockResolvedValue(source);
  internals.saveDocumentSnapshot = vi.fn().mockImplementation(async () => {
    snapshotId += 1;
    return {
      storageKey: `snapshot-${snapshotId}`,
      destinationPath: `nonexistent-test-snapshot-${snapshotId}.docx`,
      fileName: 'test-source.docx',
      fileSize: BigInt(100),
      checksum: CHECKSUM,
    };
  });

  return { service, prisma, tx, requests, auditLog };
}

function submission(requesterId = REQUESTER_ID) {
  return {
    documentId: DOCUMENT_ID,
    documentVersionId: VERSION_ID,
    requesterId,
  };
}

describe('SignatureRequestService duplicate request lifecycle', () => {
  it('allows a new submission after the previous request is COMPLETED', async () => {
    const harness = makeHarness([
      {
        id: 'completed-request',
        requestNumber: 'SIG-COMPLETED',
        documentId: DOCUMENT_ID,
        status: 'COMPLETED',
      },
    ]);

    const result = await harness.service.submitRequest(submission());

    expect(result.data.status).toBe('SUBMITTED');
    expect(harness.tx.signatureRequest.create).toHaveBeenCalledTimes(1);
    expect(harness.tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it.each(['REJECTED', 'CANCELLED'])(
    'allows a new submission after the previous request is %s',
    async (status) => {
      const harness = makeHarness([
        {
          id: 'terminal-request',
          requestNumber: `SIG-${status}`,
          documentId: DOCUMENT_ID,
          status,
        },
      ]);

      const result = await harness.service.submitRequest(submission());

      expect(result.data.status).toBe('SUBMITTED');
      expect(harness.tx.signatureRequest.create).toHaveBeenCalledTimes(1);
    },
  );

  it.each(['IN_SIGNATURE', 'PENDING_MANAGEMENT_REVIEW'])(
    'rejects a new submission while the previous request is %s',
    async (status) => {
      const harness = makeHarness([
        {
          id: 'active-request',
          requestNumber: `SIG-${status}`,
          documentId: DOCUMENT_ID,
          status,
        },
      ]);

      await expect(
        harness.service.submitRequest(submission()),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(harness.tx.signatureRequest.create).not.toHaveBeenCalled();
      expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('keeps a request in NEEDS_CORRECTION active until it is resubmitted or closed', async () => {
    const harness = makeHarness([
      {
        id: 'correction-request',
        requestNumber: 'SIG-NEEDS-CORRECTION',
        documentId: DOCUMENT_ID,
        status: 'NEEDS_CORRECTION',
      },
    ]);

    await expect(
      harness.service.submitRequest(submission()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.signatureRequest.create).not.toHaveBeenCalled();
  });

  it('serializes concurrent submissions so only one active request is created', async () => {
    const harness = makeHarness();

    const results = await Promise.allSettled([
      harness.service.submitRequest(submission(REQUESTER_ID)),
      harness.service.submitRequest(
        submission('44444444-4444-4444-8444-444444444444'),
      ),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(
      1,
    );
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(
      1,
    );
    expect(harness.tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(harness.tx.signatureRequest.create).toHaveBeenCalledTimes(1);
  });

  it('keeps completed request history readable after a later submission', async () => {
    const harness = makeHarness([
      {
        id: 'completed-request',
        requestNumber: 'SIG-COMPLETED',
        documentId: DOCUMENT_ID,
        status: 'COMPLETED',
      },
    ]);
    const completedRequest = {
      id: 'completed-request',
      requestNumber: 'SIG-COMPLETED',
      status: 'COMPLETED',
      reviewedById: null,
      requestNote: null,
      reviewNote: null,
      documentMajorVersion: 1,
      documentMinorVersion: 1,
      submittedAt: new Date('2026-12-01T00:00:00Z'),
      reviewedAt: null,
      forwardedAt: null,
      completedAt: new Date('2026-12-02T00:00:00Z'),
      cancelledAt: null,
      normalizedPdfChecksumSha256: null,
      normalizedPdfPageCount: null,
      normalizedPdfPages: null,
      normalizationConverterName: null,
      normalizationConverterVersion: null,
      normalizedAt: null,
      document: {
        id: DOCUMENT_ID,
        documentNumber: 'DOC-TEST',
        title: 'Test DOCX',
        departmentId: null,
      },
      requester: { id: REQUESTER_ID, fullName: 'Requester', employeeNo: null },
      reviewedBy: null,
      proposedSigners: [],
      signers: [],
      signerPlacements: [],
      qrPlacement: null,
    };
    harness.prisma.signatureRequest.findUnique.mockResolvedValue(
      completedRequest,
    );
    (harness.service as unknown as Record<string, unknown>).assertRequestAccess =
      vi.fn().mockResolvedValue(undefined);

    await harness.service.submitRequest(submission());
    const result = await harness.service.getSignatureHistory(
      'completed-request',
      REQUESTER_ID,
    );

    expect(harness.requests).toHaveLength(2);
    expect(result.data.requestNumber).toBe('SIG-COMPLETED');
    expect(result.data.status).toBe('COMPLETED');
    expect(result.data.timeline.completedAt).toEqual(
      completedRequest.completedAt,
    );
  });
});
