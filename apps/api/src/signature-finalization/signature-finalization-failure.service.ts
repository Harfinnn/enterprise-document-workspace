import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';

import { AuditLogService } from '../audit/audit-log.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

import {
  OUTBOX_LOCK_DURATION_MS,
  OUTBOX_MAX_ATTEMPTS,
  SIGNATURE_FINALIZATION_EVENT,
} from './signature-finalization.constants.js';

export type TerminalFailureMode =
  'DISPATCH' | 'STALE_DISPATCH' | 'WORKER' | 'RECOVERY';

export interface TerminalFailureInput {
  mode: TerminalFailureMode;
  artifactId: string;
  eventId: string;
  errorCode: string;
  leaseToken?: string;
  outboxLockToken?: string;
}

export interface TerminalFailureResult {
  transitioned: boolean;
  recipientId?: string;
  notification?: unknown;
}

interface UpdatedArtifact {
  signatureRequestId: string;
}

@Injectable()
export class SignatureFinalizationFailureService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async transition(
    input: TerminalFailureInput,
  ): Promise<TerminalFailureResult> {
    validateInput(input);

    const errorCode = safeErrorCode(input.errorCode);

    return this.prisma.$transaction(async (tx) => {
      // 1. Transition artifact using the appropriate fencing condition.
      const artifactRows = await this.updateArtifact(tx, input, errorCode);

      const artifact = artifactRows[0];

      // Another worker or recovery process already owns the transition.
      if (!artifact) {
        return { transitioned: false };
      }

      // 2. Transition the parent request.
      // This must succeed exactly once or the whole transaction rolls back.
      const requestResult = await tx.signatureRequest.updateMany({
        where: {
          id: artifact.signatureRequestId,
          status: 'FINALIZING',
        },
        data: {
          status: 'FINALIZATION_FAILED',
          completedAt: null,
        },
      });

      if (requestResult.count !== 1) {
        throw new Error('TERMINAL_REQUEST_STATE_CHANGED');
      }

      // 3. Transition the corresponding outbox event.
      const outboxResult = await this.updateOutbox(tx, input, errorCode);

      if (outboxResult !== 1) {
        throw new Error('TERMINAL_OUTBOX_STATE_CHANGED');
      }

      // 4. Retrieve request details for audit and notification.
      const request = await tx.signatureRequest.findUnique({
        where: {
          id: artifact.signatureRequestId,
        },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
        },
      });

      if (!request) {
        throw new Error('TERMINAL_REQUEST_NOT_FOUND');
      }

      // 5. Write audit log inside the same transaction.
      await this.audit.logInTransaction(tx, {
        actorUserId: null,
        action: 'SIGNATURE_FINALIZATION_FAILED',
        entityType: 'SIGNATURE_DOCUMENT_ARTIFACT',
        entityId: input.artifactId,
        metadata: {
          requestId: request.id,
          requestNumber: request.requestNumber,
          errorCode,
          failureMode: input.mode,
        },
      });

      // 6. Create notification inside the same transaction.
      const notification = await tx.notification.create({
        data: {
          recipientId: request.requesterId,
          type: 'SIGNATURE_REQUEST_DECISION',
          title: 'Finalisasi tanda tangan gagal',
          message: `Dokumen ${request.requestNumber} gagal difinalisasi setelah percobaan yang diizinkan.`,
          data: {
            requestId: request.id,
            requestNumber: request.requestNumber,
            status: 'FINALIZATION_FAILED',
          },
        },
      });

      return {
        transitioned: true,
        recipientId: request.requesterId,
        notification,
      };
    });
  }

  private async updateArtifact(
    tx: Prisma.TransactionClient,
    input: TerminalFailureInput,
    errorCode: string,
  ): Promise<UpdatedArtifact[]> {
    switch (input.mode) {
      case 'DISPATCH':
        return tx.$queryRaw<UpdatedArtifact[]>`
          UPDATE "SignatureDocumentArtifact"
          SET
            "status" = 'FAILED',
            "lastErrorCode" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.artifactId}::uuid
            AND "status" = 'QUEUED'
          RETURNING "signatureRequestId"
        `;

      case 'STALE_DISPATCH':
        if (input.leaseToken) {
          return tx.$queryRaw<UpdatedArtifact[]>`
            UPDATE "SignatureDocumentArtifact"
            SET
              "status" = 'FAILED',
              "leaseToken" = NULL,
              "leaseUntil" = NULL,
              "lastErrorCode" = ${errorCode},
              "updatedAt" = NOW()
            WHERE "id" = ${input.artifactId}::uuid
              AND (
                "status" = 'QUEUED'
                OR (
                  "status" = 'PROCESSING'
                  AND "leaseToken" = ${input.leaseToken}::uuid
                  AND (
                    "leaseUntil" IS NULL
                    OR "leaseUntil" <= NOW()
                  )
                )
              )
            RETURNING "signatureRequestId"
          `;
        }

        return tx.$queryRaw<UpdatedArtifact[]>`
          UPDATE "SignatureDocumentArtifact"
          SET
            "status" = 'FAILED',
            "lastErrorCode" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.artifactId}::uuid
            AND "status" = 'QUEUED'
          RETURNING "signatureRequestId"
        `;

      case 'WORKER':
        return tx.$queryRaw<UpdatedArtifact[]>`
          UPDATE "SignatureDocumentArtifact"
          SET
            "status" = 'FAILED',
            "leaseToken" = NULL,
            "leaseUntil" = NULL,
            "lastErrorCode" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.artifactId}::uuid
            AND "status" = 'PROCESSING'
            AND "leaseToken" = ${input.leaseToken!}::uuid
            AND "leaseUntil" > NOW()
          RETURNING "signatureRequestId"
        `;

      case 'RECOVERY':
        if (input.leaseToken) {
          return tx.$queryRaw<UpdatedArtifact[]>`
            UPDATE "SignatureDocumentArtifact"
            SET
              "status" = 'FAILED',
              "leaseToken" = NULL,
              "leaseUntil" = NULL,
              "lastErrorCode" = ${errorCode},
              "updatedAt" = NOW()
            WHERE "id" = ${input.artifactId}::uuid
              AND "status" = 'PROCESSING'
              AND "leaseToken" = ${input.leaseToken}::uuid
              AND (
                "leaseUntil" IS NULL
                OR "leaseUntil" <= NOW()
              )
            RETURNING "signatureRequestId"
          `;
        }

        return tx.$queryRaw<UpdatedArtifact[]>`
          UPDATE "SignatureDocumentArtifact"
          SET
            "status" = 'FAILED',
            "lastErrorCode" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.artifactId}::uuid
            AND "status" = 'QUEUED'
          RETURNING "signatureRequestId"
        `;
    }
  }

  private async updateOutbox(
    tx: Prisma.TransactionClient,
    input: TerminalFailureInput,
    errorCode: string,
  ): Promise<number> {
    switch (input.mode) {
      case 'DISPATCH':
        return tx.$executeRaw`
          UPDATE "TransactionalOutboxEvent"
          SET
            "status" = 'FAILED',
            "lockedAt" = NULL,
            "lockToken" = NULL,
            "processedAt" = NULL,
            "lastError" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.eventId}::uuid
            AND "aggregateId" = ${input.artifactId}::uuid
            AND "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
            AND "status" = 'PROCESSING'
            AND "lockToken" = ${input.outboxLockToken!}::uuid
        `;

      case 'STALE_DISPATCH':
        return tx.$executeRaw`
          UPDATE "TransactionalOutboxEvent"
          SET
            "status" = 'FAILED',
            "lockedAt" = NULL,
            "lockToken" = NULL,
            "processedAt" = NULL,
            "lastError" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.eventId}::uuid
            AND "aggregateId" = ${input.artifactId}::uuid
            AND "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
            AND "status" = 'PROCESSING'
            AND "lockToken" = ${input.outboxLockToken!}::uuid
            AND "attemptCount" >= ${OUTBOX_MAX_ATTEMPTS}
            AND "lockedAt" <= NOW() - (
              ${OUTBOX_LOCK_DURATION_MS} * INTERVAL '1 millisecond'
            )
        `;

      case 'WORKER':
        return tx.$executeRaw`
          UPDATE "TransactionalOutboxEvent"
          SET
            "status" = 'FAILED',
            "lockedAt" = NULL,
            "lockToken" = NULL,
            "processedAt" = NULL,
            "lastError" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.eventId}::uuid
            AND "aggregateId" = ${input.artifactId}::uuid
            AND "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
            AND (
              (
                "status" = 'PROCESSING'
                AND "lockToken" = ${input.outboxLockToken ?? null}::uuid
              )
              OR (
                "status" = 'PROCESSED'
                AND "lockToken" IS NULL
              )
            )
        `;

      case 'RECOVERY':
        return tx.$executeRaw`
          UPDATE "TransactionalOutboxEvent"
          SET
            "status" = 'FAILED',
            "lockedAt" = NULL,
            "lockToken" = NULL,
            "processedAt" = NULL,
            "lastError" = ${errorCode},
            "updatedAt" = NOW()
          WHERE "id" = ${input.eventId}::uuid
            AND "aggregateId" = ${input.artifactId}::uuid
            AND "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
            AND (
              (
                "status" = 'PROCESSED'
                AND (
                  "attemptCount" >= ${OUTBOX_MAX_ATTEMPTS}
                  OR ${errorCode === 'ARTIFACT_ATTEMPTS_EXHAUSTED'}
                )
              )
              OR (
                "status" = 'FAILED'
              )
            )
        `;
    }
  }
}

function validateInput(input: TerminalFailureInput): void {
  if (!input || !input.artifactId || !input.eventId || !input.errorCode) {
    throw new Error('TERMINAL_FAILURE_INPUT_INVALID');
  }

  if (
    ['DISPATCH', 'STALE_DISPATCH'].includes(input.mode) &&
    !input.outboxLockToken
  ) {
    throw new Error('TERMINAL_OUTBOX_LOCK_TOKEN_REQUIRED');
  }

  if (input.mode === 'WORKER' && !input.leaseToken) {
    throw new Error('TERMINAL_ARTIFACT_LEASE_TOKEN_REQUIRED');
  }

  if (
    input.mode === 'RECOVERY' &&
    input.leaseToken === undefined &&
    !input.artifactId
  ) {
    throw new Error('TERMINAL_RECOVERY_INPUT_INVALID');
  }
}

function safeErrorCode(value: string): string {
  return value.replace(/[^A-Z0-9_.-]/gi, '_').slice(0, 120) || 'UNKNOWN';
}
