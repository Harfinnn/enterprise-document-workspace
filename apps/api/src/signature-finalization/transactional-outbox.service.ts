
import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

import {
  OUTBOX_LOCK_DURATION_MS,
  OUTBOX_MAX_ATTEMPTS,
  SIGNATURE_FINALIZATION_EVENT,
  exponentialDelay,
} from './signature-finalization.constants.js';

export interface ClaimedOutboxEvent {
  id: string;
  eventType: string;
  aggregateId: string;
  payload: Prisma.JsonValue;
  attemptCount: number;
  lockToken: string;
}

export interface ExhaustedDispatchEvent {
  id: string;
  aggregateId: string;
  lockToken: string;
}

@Injectable()
export class TransactionalOutboxService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Enqueue the initial finalization event.
   *
   * Must run in the same transaction that creates the artifact
   * and transitions the signature request.
   */
  async enqueueFinalization(
    tx: Prisma.TransactionClient,
    artifactId: string,
  ) {
    const artifact = await tx.signatureDocumentArtifact.findUnique({
      where: { id: artifactId },
      select: {
        id: true,
        idempotencyKey: true,
      },
    });

    if (!artifact) {
      throw new Error(
        'SIGNATURE_ARTIFACT_NOT_FOUND_FOR_OUTBOX',
      );
    }

    const idempotencyKey =
      `signature-finalization:${artifact.idempotencyKey}`;

    return tx.transactionalOutboxEvent.upsert({
      where: { idempotencyKey },
      update: {},
      create: {
        eventType: SIGNATURE_FINALIZATION_EVENT,
        aggregateId: artifact.id,
        payload: {
          artifactId: artifact.id,
        },
        idempotencyKey,
      },
    });
  }

  /**
   * Enqueue a new event for an explicit business-level retry.
   *
   * A retry gets a new idempotency key so historical events
   * remain available for auditing.
   */
  async enqueueFinalizationRetry(
    tx: Prisma.TransactionClient,
    artifactId: string,
  ) {
    const artifact = await tx.signatureDocumentArtifact.findUnique({
      where: { id: artifactId },
      select: {
        id: true,
        idempotencyKey: true,
      },
    });

    if (!artifact) {
      throw new Error(
        'SIGNATURE_ARTIFACT_NOT_FOUND_FOR_RETRY_OUTBOX',
      );
    }

    return tx.transactionalOutboxEvent.create({
      data: {
        eventType: SIGNATURE_FINALIZATION_EVENT,
        aggregateId: artifact.id,
        payload: {
          artifactId: artifact.id,
        },
        idempotencyKey:
          `signature-finalization:${artifact.idempotencyKey}:retry:${randomUUID()}`,
      },
    });
  }

  /**
   * Get the latest finalization event for an artifact.
   */
  async findFinalizationEvent(artifactId: string) {
    return this.prisma.transactionalOutboxEvent.findFirst({
      where: {
        eventType: SIGNATURE_FINALIZATION_EVENT,
        aggregateId: artifactId,
      },
      orderBy: {
        createdAt: 'desc',
      },
    });
  }

  /**
   * Atomically claim the next available event.
   *
   * Supports:
   * - PENDING events whose availableAt has elapsed.
   * - PROCESSING events whose dispatch lock has expired.
   *
   * FOR UPDATE SKIP LOCKED allows multiple dispatcher instances
   * to claim different events concurrently.
   */
  async claimNext(
    lockDurationMs = OUTBOX_LOCK_DURATION_MS,
    maxAttempts = OUTBOX_MAX_ATTEMPTS,
  ): Promise<ClaimedOutboxEvent | null> {
    validatePositiveInteger(lockDurationMs, 'OUTBOX_LOCK_DURATION_MS');
    validatePositiveInteger(maxAttempts, 'OUTBOX_MAX_ATTEMPTS');

    const lockToken = randomUUID();

    const [event] = await this.prisma.$queryRaw<ClaimedOutboxEvent[]>`
      WITH candidate AS (
        SELECT "id"
        FROM "TransactionalOutboxEvent"
        WHERE "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
          AND "attemptCount" < ${maxAttempts}
          AND (
            (
              "status" = 'PENDING'
              AND "availableAt" <= NOW()
            )
            OR (
              "status" = 'PROCESSING'
              AND (
                "lockedAt" IS NULL
                OR "lockedAt" <= NOW() - (
                  ${lockDurationMs} * INTERVAL '1 millisecond'
                )
              )
            )
          )
        ORDER BY
          "availableAt" ASC,
          "createdAt" ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1
      )
      UPDATE "TransactionalOutboxEvent" AS event
      SET
        "status" = 'PROCESSING',
        "attemptCount" = event."attemptCount" + 1,
        "lockedAt" = NOW(),
        "lockToken" = ${lockToken}::uuid,
        "processedAt" = NULL,
        "updatedAt" = NOW()
      FROM candidate
      WHERE event."id" = candidate."id"
      RETURNING
        event."id",
        event."eventType",
        event."aggregateId",
        event."payload",
        event."attemptCount",
        event."lockToken"
    `;

    return event ?? null;
  }

  /**
   * Find dispatch events that exhausted their attempts
   * and still hold an expired processing lock.
   */
  async findExhaustedDispatchEvents(
    maxAttempts = OUTBOX_MAX_ATTEMPTS,
  ): Promise<ExhaustedDispatchEvent[]> {
    validatePositiveInteger(maxAttempts, 'OUTBOX_MAX_ATTEMPTS');

    return this.prisma.$queryRaw<ExhaustedDispatchEvent[]>`
      SELECT
        "id",
        "aggregateId",
        "lockToken"
      FROM "TransactionalOutboxEvent"
      WHERE "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
        AND "status" = 'PROCESSING'
        AND "attemptCount" >= ${maxAttempts}
        AND "lockToken" IS NOT NULL
        AND (
          "lockedAt" IS NULL
          OR "lockedAt" <= NOW() - (
            ${OUTBOX_LOCK_DURATION_MS} * INTERVAL '1 millisecond'
          )
        )
      ORDER BY "lockedAt" ASC NULLS FIRST
      LIMIT 50
    `;
  }

  /**
   * Mark an exhausted dispatch event as PROCESSED when
   * its artifact has already reached READY.
   *
   * This handles the case where artifact finalization succeeded
   * but the dispatcher did not finish its outbox update.
   */
  async markExpiredEventProcessedForReadyArtifact(
    eventId: string,
    artifactId: string,
    lockToken: string,
  ): Promise<boolean> {
    const result = await this.prisma.$executeRaw`
      UPDATE "TransactionalOutboxEvent" AS event
      SET
        "status" = 'PROCESSED',
        "processedAt" = NOW(),
        "lockedAt" = NULL,
        "lockToken" = NULL,
        "lastError" = NULL,
        "updatedAt" = NOW()
      WHERE event."id" = ${eventId}::uuid
        AND event."aggregateId" = ${artifactId}::uuid
        AND event."eventType" = ${SIGNATURE_FINALIZATION_EVENT}
        AND event."status" = 'PROCESSING'
        AND event."lockToken" = ${lockToken}::uuid
        AND event."attemptCount" >= ${OUTBOX_MAX_ATTEMPTS}
        AND (
          event."lockedAt" IS NULL
          OR event."lockedAt" <= NOW() - (
            ${OUTBOX_LOCK_DURATION_MS} * INTERVAL '1 millisecond'
          )
        )
        AND EXISTS (
          SELECT 1
          FROM "SignatureDocumentArtifact" AS artifact
          WHERE artifact."id" = event."aggregateId"
            AND artifact."status" = 'READY'
        )
    `;

    return result === 1;
  }

  /**
   * Mark a successfully dispatched event as PROCESSED.
   *
   * The lock token prevents an expired dispatcher from
   * modifying an event that has already been reclaimed.
   */
  async markProcessed(
    eventId: string,
    lockToken: string,
  ): Promise<boolean> {
    const result = await this.prisma.$executeRaw`
      UPDATE "TransactionalOutboxEvent"
      SET
        "status" = 'PROCESSED',
        "processedAt" = NOW(),
        "lockedAt" = NULL,
        "lockToken" = NULL,
        "lastError" = NULL,
        "updatedAt" = NOW()
      WHERE "id" = ${eventId}::uuid
        AND "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
        AND "status" = 'PROCESSING'
        AND "lockToken" = ${lockToken}::uuid
    `;

    return result === 1;
  }

  /**
   * Handle dispatch failure.
   *
   * Retryable failures return to PENDING with exponential backoff.
   * Exhausted failures transition to FAILED.
   */
  async markDispatchFailure(
    eventId: string,
    lockToken: string,
    errorCode: string,
    attemptCount: number,
    maxAttempts = OUTBOX_MAX_ATTEMPTS,
  ): Promise<boolean> {
    validatePositiveInteger(maxAttempts, 'OUTBOX_MAX_ATTEMPTS');

    if (!Number.isInteger(attemptCount) || attemptCount < 1) {
      throw new Error('OUTBOX_ATTEMPT_COUNT_INVALID');
    }

    const retryable = attemptCount < maxAttempts;
    const delayMs = retryable
      ? exponentialDelay(attemptCount)
      : 0;

    const result = await this.prisma.$executeRaw`
      UPDATE "TransactionalOutboxEvent"
      SET
        "status" = ${
          retryable ? 'PENDING' : 'FAILED'
        }::"TransactionalOutboxStatus",
        "availableAt" = CASE
          WHEN ${retryable}
            THEN NOW() + (${delayMs} * INTERVAL '1 millisecond')
          ELSE NOW()
        END,
        "lockedAt" = NULL,
        "lockToken" = NULL,
        "processedAt" = NULL,
        "lastError" = ${safeErrorCode(errorCode)},
        "updatedAt" = NOW()
      WHERE "id" = ${eventId}::uuid
        AND "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
        AND "status" = 'PROCESSING'
        AND "lockToken" = ${lockToken}::uuid
    `;

    return result === 1;
  }

  /**
   * Reset a PROCESSED event when the corresponding BullMQ job
   * is missing and the artifact is eligible for recovery.
   */
  async resetProcessedForRecovery(
    eventId: string,
    artifactId: string,
  ): Promise<boolean> {
    const result = await this.prisma.$executeRaw`
      UPDATE "TransactionalOutboxEvent" AS event
      SET
        "status" = 'PENDING',
        "availableAt" = NOW(),
        "processedAt" = NULL,
        "lockedAt" = NULL,
        "lockToken" = NULL,
        "lastError" = 'REDIS_JOB_MISSING',
        "updatedAt" = NOW()
      WHERE event."id" = ${eventId}::uuid
        AND event."aggregateId" = ${artifactId}::uuid
        AND event."eventType" = ${SIGNATURE_FINALIZATION_EVENT}
        AND event."status" = 'PROCESSED'
        AND event."attemptCount" < ${OUTBOX_MAX_ATTEMPTS}
        AND EXISTS (
          SELECT 1
          FROM "SignatureDocumentArtifact" AS artifact
          WHERE artifact."id" = event."aggregateId"
            AND artifact."status" = 'QUEUED'
        )
    `;

    return result === 1;
  }

  /**
   * Recover an expired artifact lease and its PROCESSED outbox event.
   *
   * Both updates happen in one transaction:
   * - Artifact PROCESSING -> QUEUED.
   * - Outbox PROCESSED -> PENDING.
   *
   * If either update fails, the entire transaction rolls back.
   */
  async recoverProcessedArtifact(
    artifactId: string,
    leaseToken: string | null,
    eventId: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const artifactResult = leaseToken
        ? await tx.$executeRaw`
            UPDATE "SignatureDocumentArtifact"
            SET
              "status" = 'QUEUED',
              "leaseUntil" = NULL,
              "leaseToken" = NULL,
              "lastErrorCode" = 'LEASE_EXPIRED',
              "updatedAt" = NOW()
            WHERE "id" = ${artifactId}::uuid
              AND "status" = 'PROCESSING'
              AND "leaseToken" = ${leaseToken}::uuid
              AND (
                "leaseUntil" IS NULL
                OR "leaseUntil" <= NOW()
              )
          `
        : await tx.$executeRaw`
            UPDATE "SignatureDocumentArtifact"
            SET
              "status" = 'QUEUED',
              "leaseUntil" = NULL,
              "leaseToken" = NULL,
              "lastErrorCode" = 'LEASE_EXPIRED',
              "updatedAt" = NOW()
            WHERE "id" = ${artifactId}::uuid
              AND "status" = 'PROCESSING'
              AND "leaseToken" IS NULL
              AND (
                "leaseUntil" IS NULL
                OR "leaseUntil" <= NOW()
              )
          `;

      if (artifactResult !== 1) {
        return false;
      }

      const eventResult = await tx.$executeRaw`
        UPDATE "TransactionalOutboxEvent"
        SET
          "status" = 'PENDING',
          "availableAt" = NOW(),
          "processedAt" = NULL,
          "lockedAt" = NULL,
          "lockToken" = NULL,
          "lastError" = 'REDIS_JOB_MISSING',
          "updatedAt" = NOW()
        WHERE "id" = ${eventId}::uuid
          AND "aggregateId" = ${artifactId}::uuid
          AND "eventType" = ${SIGNATURE_FINALIZATION_EVENT}
          AND "status" = 'PROCESSED'
          AND "attemptCount" < ${OUTBOX_MAX_ATTEMPTS}
      `;

      if (eventResult !== 1) {
        throw new Error('OUTBOX_RECOVERY_STATE_CHANGED');
      }

      return true;
    });
  }
}

function safeErrorCode(value: string): string {
  return (
    value.replace(/[^A-Z0-9_.-]/gi, '_').slice(0, 120) ||
    'UNKNOWN'
  );
}

function validatePositiveInteger(
  value: number,
  name: string,
): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name}_INVALID`);
  }
}
