import { createHash } from 'node:crypto';
import { ForbiddenException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import {
  assertQrPlacementContinuity,
  SigningWorkingCopyService,
} from './signing-working-copy.service.js';
import type { VerifiedSignatureQrPlacement } from '../signature/signature-qr-docx-verifier.service.js';

const REQUEST_ID = 'request-1';
const WORKSPACE_ID = 'workspace-1';
const SIGNER_ID = 'signer-1';
const USER_ID = 'user-1';
const DRAWING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DOCX = Buffer.from('PK\x03\x04fixture-docx-bytes');
const DOCX_CHECKSUM = sha256(DOCX);

describe('SigningWorkingCopyService integrity', () => {
  it('saves one immutable revision when the active signer submits a valid DOCX', async () => {
    const harness = makeHarness();

    const saved = await harness.service.saveRevision(saveInput());

    expect(saved.revision).toBe(1);
    expect(
      harness.tx.signatureWorkingCopyRevision.create,
    ).toHaveBeenCalledTimes(1);
    expect(harness.tx.signatureSignerQrPlacement.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: 'PLACED',
          placedAtRevision: 1,
          placedAtChecksum: DOCX_CHECKSUM,
        }),
      }),
    );
  });

  it('rejects a save from a user who is not the active signer', async () => {
    const harness = makeHarness();

    await expect(
      harness.service.saveRevision(saveInput({ actorUserId: 'other-user' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(harness.qrVerifier.verifyDocx).not.toHaveBeenCalled();
    expect(harness.storage.storeSigningDocx).not.toHaveBeenCalled();
  });

  it('does not allow an inactive signer to add their QR early', async () => {
    const future = makeSigner({
      id: 'signer-2',
      signerUserId: 'user-2',
      stepOrder: 2,
      floatingObjectId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    });
    const harness = makeHarness({
      signers: [makeSigner(), future],
      placements: [
        verifiedPlacement(),
        verifiedPlacement({
          signerId: future.id,
          persistentDrawingId: future.qrPlacement.floatingObjectId,
        }),
      ],
    });

    await expect(
      harness.service.saveRevision(saveInput()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(harness.storage.storeSigningDocx).not.toHaveBeenCalled();
  });

  it('allows only one concurrent save using the same expected revision', async () => {
    const harness = makeHarness();
    harness.tx.signatureWorkingCopy.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const results = await Promise.allSettled([
      harness.service.saveRevision(saveInput()),
      harness.service.saveRevision(saveInput()),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'rejected'),
    ).toHaveLength(1);
    expect(
      harness.tx.signatureWorkingCopyRevision.create,
    ).toHaveBeenCalledTimes(1);
  });

  it('rejects a save when signer configuration changed before the final DB transaction', async () => {
    const changedSigner = makeSigner({
      qrState: 'PLACED',
      placedAtRevision: 0,
      placedAtChecksum: DOCX_CHECKSUM,
    });
    const harness = makeHarness({ lockedSigners: [changedSigner] });

    await expect(
      harness.service.saveRevision(saveInput()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.signatureWorkingCopy.updateMany).not.toHaveBeenCalled();
    expect(
      harness.tx.signatureWorkingCopyRevision.create,
    ).not.toHaveBeenCalled();
  });

  it('rejects lock while a required signer QR is not PLACED', async () => {
    const signer = makeSigner({ status: 'APPROVED', qrState: 'PENDING' });
    const harness = makeHarness({ signers: [signer] });

    await expect(
      harness.service.lockWorkingCopy({
        signatureRequestId: REQUEST_ID,
        actorUserId: USER_ID,
        expectedRevision: 0,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(harness.qrVerifier.verifyDocx).not.toHaveBeenCalled();
    expect(harness.tx.signatureWorkingCopy.updateMany).not.toHaveBeenCalled();
  });

  it('locks only after every approved signer QR matches its placement baseline', async () => {
    const signer = makeSigner({
      status: 'APPROVED',
      qrState: 'PLACED',
      placedAtRevision: 0,
      placedAtChecksum: DOCX_CHECKSUM,
    });
    const harness = makeHarness({
      signers: [signer],
      workspace: { currentRevision: 0 },
    });

    const locked = await harness.service.lockWorkingCopy({
      signatureRequestId: REQUEST_ID,
      actorUserId: USER_ID,
      expectedRevision: 0,
    });

    expect(locked.status).toBe('LOCKED');
    expect(harness.tx.signatureWorkingCopy.updateMany).toHaveBeenCalledTimes(1);
    expect(harness.tx.signatureRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: REQUEST_ID, status: 'IN_SIGNATURE' },
        data: expect.objectContaining({ status: 'COMPLETED' }),
      }),
    );
    expect(
      harness.tx.signatureSignerQrPlacement.updateMany,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ state: 'PLACED' }),
        data: expect.objectContaining({ state: 'LOCKED' }),
      }),
    );
  });

  it('aborts the lock transaction if a QR placement changes during lock', async () => {
    const first = makeSigner({
      id: 'signer-1',
      signerUserId: 'user-1',
      status: 'APPROVED',
      stepOrder: 1,
      qrState: 'PLACED',
      placedAtRevision: 0,
      placedAtChecksum: DOCX_CHECKSUM,
    });
    const second = makeSigner({
      id: 'signer-2',
      signerUserId: 'user-2',
      status: 'APPROVED',
      stepOrder: 2,
      qrState: 'PLACED',
      placedAtRevision: 0,
      placedAtChecksum: DOCX_CHECKSUM,
      floatingObjectId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    });
    const harness = makeHarness({
      signers: [first, second],
      placements: [
        verifiedPlacement({ signerId: first.id }),
        verifiedPlacement({
          signerId: second.id,
          persistentDrawingId: second.qrPlacement.floatingObjectId,
        }),
      ],
      workspace: { currentRevision: 0 },
    });
    harness.tx.signatureSignerQrPlacement.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    await expect(
      harness.service.lockWorkingCopy({
        signatureRequestId: REQUEST_ID,
        actorUserId: 'user-2',
        expectedRevision: 0,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(harness.tx.signatureWorkingCopy.updateMany).toHaveBeenCalledTimes(1);
    expect(harness.audit.logInTransaction).not.toHaveBeenCalled();
  });

  it('removes a staged file after DB failure only when a reference check proves it is unreferenced', async () => {
    const harness = makeHarness();
    harness.prisma.$transaction.mockRejectedValueOnce(
      new Error('database unavailable'),
    );
    harness.prisma.signatureWorkingCopyRevision.findUnique.mockImplementation(
      ({ where }: any) =>
        where.storageKey
          ? Promise.reject(new Error('database unavailable'))
          : Promise.resolve({
              revision: 0,
              storageKey: 'signing-working-copies/2026/12/initial.docx',
              checksumSha256: DOCX_CHECKSUM,
              fileName: 'source.docx',
              mimeType:
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
              fileSize: BigInt(DOCX.length),
              createdAt: new Date(),
            }),
    );

    await expect(harness.service.saveRevision(saveInput())).rejects.toThrow(
      'database unavailable',
    );
    expect(harness.storage.removeSigningDocx).not.toHaveBeenCalled();
  });
});

describe('readFinalDocx', () => {
  const completedAt = new Date('2026-12-22T07:35:00.000Z');

  function prepareCompletedRequest(harness: ReturnType<typeof makeHarness>) {
    harness.prisma.signatureRequest.findUnique
      .mockResolvedValueOnce({
        id: REQUEST_ID,
        requesterId: USER_ID,
        reviewedById: 'reviewer-user',
        status: 'COMPLETED',
        document: { departmentId: 'department-1' },
        signers: [{ signerUserId: USER_ID }],
      } as never)
      .mockResolvedValueOnce({
        status: 'COMPLETED',
        completedAt,
      } as never);

    harness.prisma.signatureWorkingCopy.findUnique.mockResolvedValue({
      id: WORKSPACE_ID,
      signatureRequestId: REQUEST_ID,
      currentRevision: 0,
      currentChecksum: DOCX_CHECKSUM,
      status: 'LOCKED',
    } as never);
  }

  it('applies completion timestamp watermark to final DOCX download', async () => {
    const harness = makeHarness();
    prepareCompletedRequest(harness);

    const result = await harness.service.readFinalDocx(REQUEST_ID, USER_ID);

    expect(
      harness.completionWatermark.addCompletionTimestamp,
    ).toHaveBeenCalledTimes(1);

    expect(
      harness.completionWatermark.addCompletionTimestamp,
    ).toHaveBeenCalledWith(DOCX, completedAt);

    expect(result.bytes).toEqual(
      Buffer.concat([DOCX, Buffer.from('-watermarked')]),
    );

    expect(result.fileSize).toBe(result.bytes.length.toString());
  });

  it('preserves original stored checksum after watermark transformation', async () => {
    const harness = makeHarness();
    prepareCompletedRequest(harness);

    const result = await harness.service.readFinalDocx(REQUEST_ID, USER_ID);

    expect(result.checksumSha256).toBe(DOCX_CHECKSUM);

    expect(result.checksumSha256).not.toBe(sha256(result.bytes));
  });

  it('rejects final DOCX download when request is not completed', async () => {
    const harness = makeHarness();

    harness.prisma.signatureRequest.findUnique
      .mockResolvedValueOnce({
        id: REQUEST_ID,
        requesterId: USER_ID,
        reviewedById: 'reviewer-user',
        status: 'IN_SIGNATURE',
        document: { departmentId: 'department-1' },
        signers: [{ signerUserId: USER_ID }],
      } as never)
      .mockResolvedValueOnce({
        status: 'IN_SIGNATURE',
        completedAt: null,
      } as never);

    await expect(
      harness.service.readFinalDocx(REQUEST_ID, USER_ID),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(
      harness.completionWatermark.addCompletionTimestamp,
    ).not.toHaveBeenCalled();
  });

  it('rejects final DOCX download when completedAt is missing', async () => {
    const harness = makeHarness();

    harness.prisma.signatureRequest.findUnique
      .mockResolvedValueOnce({
        id: REQUEST_ID,
        requesterId: USER_ID,
        reviewedById: 'reviewer-user',
        status: 'COMPLETED',
        document: { departmentId: 'department-1' },
        signers: [{ signerUserId: USER_ID }],
      } as never)
      .mockResolvedValueOnce({
        status: 'COMPLETED',
        completedAt: null,
      } as never);

    await expect(
      harness.service.readFinalDocx(REQUEST_ID, USER_ID),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(
      harness.completionWatermark.addCompletionTimestamp,
    ).not.toHaveBeenCalled();
  });

  it('rejects final DOCX download when working copy is not locked', async () => {
    const harness = makeHarness();
    prepareCompletedRequest(harness);

    harness.prisma.signatureWorkingCopy.findUnique.mockResolvedValue({
      id: WORKSPACE_ID,
      signatureRequestId: REQUEST_ID,
      currentRevision: 0,
      currentChecksum: DOCX_CHECKSUM,
      status: 'OPEN',
    } as never);

    await expect(
      harness.service.readFinalDocx(REQUEST_ID, USER_ID),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(
      harness.completionWatermark.addCompletionTimestamp,
    ).not.toHaveBeenCalled();
  });
});

describe('QR placement continuity', () => {
  it.each([
    ['floating ID', { persistentDrawingId: 'different-id' }],
    ['image checksum', { mediaChecksumSha256: 'different-checksum' }],
    ['geometry', { geometry: { widthEmu: 3, heightEmu: 4 } }],
  ])(
    'rejects changed %s while later signers edit the document',
    (_label, change) => {
      expect(() =>
        assertQrPlacementContinuity(
          USER_ID,
          verifiedPlacement(),
          verifiedPlacement(change),
        ),
      ).toThrow(ConflictException);
    },
  );

  it('preserves a QR placement when only the whole-document checksum changes', () => {
    expect(() =>
      assertQrPlacementContinuity(
        USER_ID,
        verifiedPlacement(),
        verifiedPlacement(),
      ),
    ).not.toThrow();
  });
});

function makeHarness(
  input: {
    signers?: any[];
    lockedSigners?: any[];
    placements?: VerifiedSignatureQrPlacement[];
    workspace?: { currentRevision?: number; status?: string };
  } = {},
) {
  const signerRows = input.signers ?? [makeSigner()];
  const placements = input.placements ?? [verifiedPlacement()];
  const workspace = {
    id: WORKSPACE_ID,
    signatureRequestId: REQUEST_ID,
    currentRevision: input.workspace?.currentRevision ?? 0,
    currentChecksum: DOCX_CHECKSUM,
    status: input.workspace?.status ?? 'OPEN',
  };
  const currentRevision = {
    id: 'revision-0',
    revision: workspace.currentRevision,
    storageKey: 'signing-working-copies/2026/12/initial.docx',
    checksumSha256: DOCX_CHECKSUM,
    fileName: 'source.docx',
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    fileSize: BigInt(DOCX.length),
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  };
  const savedRevision = {
    id: 'revision-1',
    revision: 1,
    checksumSha256: DOCX_CHECKSUM,
    fileName: 'edited.docx',
    mimeType: currentRevision.mimeType,
    fileSize: BigInt(DOCX.length),
    createdAt: new Date('2026-12-02T00:00:00.000Z'),
  };
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    signatureRequest: {
      findUnique: vi.fn().mockResolvedValue({
        id: REQUEST_ID,
        status: 'IN_SIGNATURE',
        reviewedById: 'reviewer-user',
        document: { departmentId: 'department-1' },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    signatureSigner: {
      findMany: vi.fn().mockResolvedValue(input.lockedSigners ?? signerRows),
    },
    signatureWorkingCopy: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    signatureWorkingCopyRevision: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue(savedRevision),
    },
    signatureSignerQrPlacement: {
      update: vi.fn().mockResolvedValue({}),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    signatureWorkingCopy: {
      findUnique: vi.fn().mockResolvedValue(workspace),
    },
    signatureRequest: {
      findUnique: vi.fn().mockResolvedValue({
        id: REQUEST_ID,
        status: 'IN_SIGNATURE',
        reviewedById: 'reviewer-user',
        document: { departmentId: 'department-1' },
      }),
    },
    signatureSigner: { findMany: vi.fn().mockResolvedValue(signerRows) },
    signatureWorkingCopyRevision: {
      findFirst: vi.fn().mockResolvedValue(null),
      findUnique: vi
        .fn()
        .mockImplementation(({ where }: any) =>
          where.storageKey
            ? Promise.resolve(null)
            : Promise.resolve(currentRevision),
        ),
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({
        departmentId: 'department-1',
        userRoles: [],
      }),
    },
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  let stagedFileSequence = 0;
  const storage = {
    validateDocx: vi.fn(),
    readSigningDocx: vi.fn().mockResolvedValue(DOCX),
    storeSigningDocx: vi.fn().mockImplementation(() => {
      stagedFileSequence += 1;
      return Promise.resolve({
        storageKey: `signing-working-copies/2026/12/new-${stagedFileSequence}.docx`,
        checksumSha256: DOCX_CHECKSUM,
        fileName: 'edited.docx',
        mimeType: currentRevision.mimeType,
        fileSize: BigInt(DOCX.length),
      });
    }),
    removeSigningDocx: vi.fn().mockResolvedValue(undefined),
  };
  const audit = {
    log: vi.fn().mockResolvedValue(undefined),
    logInTransaction: vi.fn().mockResolvedValue(undefined),
  };
  const qrVerifier = {
    verifyDocx: vi.fn().mockResolvedValue({
      documentChecksumSha256: DOCX_CHECKSUM,
      placements,
    }),
  };
  const completionWatermark = {
    addCompletionTimestamp: vi
      .fn()
      .mockImplementation(async (bytes: Buffer, _completedAt: Date) => {
        return Buffer.concat([bytes, Buffer.from('-watermarked')]);
      }),
  };
  return {
    service: new SigningWorkingCopyService(
      prisma as never,
      audit as never,
      {} as never,
      storage as never,
      qrVerifier as never,
      completionWatermark as never,
    ),
    prisma: prisma as any,
    tx,
    storage,
    audit,
    qrVerifier,
    completionWatermark,
  };
}

function makeSigner(
  input: {
    id?: string;
    signerUserId?: string;
    status?: 'PENDING' | 'APPROVED';
    stepOrder?: number;
    qrState?: 'PENDING' | 'PLACED' | 'LOCKED';
    placedAtRevision?: number | null;
    placedAtChecksum?: string | null;
    floatingObjectId?: string;
  } = {},
) {
  return {
    id: input.id ?? SIGNER_ID,
    signerUserId: input.signerUserId ?? USER_ID,
    status: input.status ?? 'PENDING',
    stepOrder: input.stepOrder ?? 1,
    qrPlacement: {
      id: `qr-${input.id ?? SIGNER_ID}`,
      profileVerificationIdentifier: '11111111-1111-4111-8111-111111111111',
      floatingObjectId: input.floatingObjectId ?? DRAWING_ID,
      state: input.qrState ?? 'PENDING',
      placedAtRevision: input.placedAtRevision ?? null,
      placedAtChecksum: input.placedAtChecksum ?? null,
    },
  };
}

function verifiedPlacement(
  changes: Partial<VerifiedSignatureQrPlacement> = {},
): VerifiedSignatureQrPlacement {
  return {
    signerId: SIGNER_ID,
    persistentDrawingId: DRAWING_ID,
    mediaChecksumSha256: 'media-checksum-a',
    verifiedIdentifierMatchesSnapshot: true,
    geometry: { widthEmu: 100, heightEmu: 100 },
    ...changes,
  };
}

function saveInput(changes: Record<string, unknown> = {}) {
  return {
    signatureRequestId: REQUEST_ID,
    actorUserId: USER_ID,
    expectedRevision: 0,
    idempotencyKey: 'test-idempotency-key-01',
    bytes: DOCX,
    fileName: 'edited.docx',
    ...changes,
  } as any;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
