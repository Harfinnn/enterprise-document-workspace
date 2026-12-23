import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { PrismaService } from '../prisma/prisma.service.js';

import { SignatureFinalizationQueue } from './signature-finalization-queue.service.js';
import { TransactionalOutboxService } from './transactional-outbox.service.js';
import { ArtifactStorageService } from './artifact-storage.service.js';
import { SignatureFinalizationFailureService } from './signature-finalization-failure.service.js';
import { SignatureNotificationEmitter } from './signature-notification-emitter.service.js';

import {
  ARTIFACT_MAX_ATTEMPTS,
  OUTBOX_MAX_ATTEMPTS,
  SIGNATURE_FINALIZATION_EVENT,
} from './signature-finalization.constants.js';

import {
  PostgresAdvisoryLockService,
  type AdvisoryLockLease,
} from './postgres-advisory-lock.service.js';

const RECONCILIATION_BATCH_SIZE = 100;
const STALE_OUTBOX_THRESHOLD_MS = 60_000;

const ACTIVE_QUEUE_STATES = new Set([
  'active',
  'delayed',
  'waiting',
  'waiting-children',
  'prioritized',
]);

interface ReconciliationArtifact {
  id: string;
  status: string;
  leaseToken: string | null;
  attemptCount: number;
}

@Injectable()
export class SignatureFinalizationReconciler {
  private readonly logger = new Logger(SignatureFinalizationReconciler.name);

  private running = false;
  private lastArtifactId: string | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: TransactionalOutboxService,
    private readonly queue: SignatureFinalizationQueue,
    private readonly storage: ArtifactStorageService,
    private readonly failures: SignatureFinalizationFailureService,
    private readonly notificationEmitter: SignatureNotificationEmitter,
    private readonly advisoryLock: PostgresAdvisoryLockService,
  ) {}

  @Cron(CronExpression.EVERY_30_SECONDS)
  async reconcile(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    let lock: AdvisoryLockLease | null = null;
    let phase: 'LOCK_ACQUIRE' | 'RECONCILIATION' = 'LOCK_ACQUIRE';

    try {
      lock = await this.advisoryLock.tryAcquire();

      if (!lock) {
        return;
      }

      await lock.assertHeld();

      phase = 'RECONCILIATION';

      await this.runCycle(() => lock!.assertHeld());
    } catch (error) {
      this.logger.error(
        `Signature finalization ${
          phase === 'LOCK_ACQUIRE' ? 'lock acquisition' : 'reconciliation'
        } failed (${
          phase === 'LOCK_ACQUIRE'
            ? 'ADVISORY_LOCK_ACQUIRE_ERROR'
            : 'RECONCILIATION_ERROR'
        }): ${error instanceof Error ? error.name : 'unknown error'}`,
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      if (lock) {
        try {
          await lock.release();
        } catch (error) {
          this.logger.error(
            `Signature finalization advisory lock release failed (ADVISORY_LOCK_RELEASE_ERROR): ${
              error instanceof Error ? error.name : 'unknown error'
            }`,
            error instanceof Error ? error.stack : undefined,
          );
        }
      }

      this.running = false;
    }
  }

  /**
   * Run one reconciliation cycle.
   *
   * The advisory lock is checked between operations to avoid
   * continuing work after ownership has been lost.
   */
  private async runCycle(assertLock: () => Promise<void>): Promise<void> {
    await assertLock();

    const artifacts = await this.prisma.signatureDocumentArtifact.findMany({
      where: {
        ...(this.lastArtifactId
          ? {
              id: {
                gt: this.lastArtifactId,
              },
            }
          : {}),
        OR: [
          {
            status: 'QUEUED',
          },
          {
            status: 'PROCESSING',
            OR: [
              {
                leaseUntil: null,
              },
              {
                leaseUntil: {
                  lte: new Date(),
                },
              },
            ],
          },
        ],
      },
      select: {
        id: true,
        status: true,
        leaseToken: true,
        attemptCount: true,
      },
      take: RECONCILIATION_BATCH_SIZE,
      orderBy: {
        id: 'asc',
      },
    });

    await assertLock();

    for (const artifact of artifacts) {
      await assertLock();

      this.lastArtifactId = artifact.id;

      try {
        await this.reconcileArtifact(artifact, assertLock);
      } catch (error) {
        this.logger.error(
          `Artifact reconciliation failed for ${artifact.id}: ${
            error instanceof Error ? error.name : 'unknown error'
          }`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    if (artifacts.length < RECONCILIATION_BATCH_SIZE) {
      this.lastArtifactId = undefined;
    }

    await assertLock();

    await this.logStaleOutboxEvents();

    await assertLock();

    await this.cleanOldOrphans();

    await assertLock();
  }

  /**
   * Reconcile one eligible artifact with its latest finalization event.
   */
  private async reconcileArtifact(
    artifact: ReconciliationArtifact,
    assertLock: () => Promise<void>,
  ): Promise<void> {
    await assertLock();

    let event = await this.outbox.findFinalizationEvent(artifact.id);

    await assertLock();

    // Recreate the initial outbox event if no event exists.
    if (!event) {
      await this.ensureOutboxEvent(artifact.id);

      await assertLock();

      event = await this.outbox.findFinalizationEvent(artifact.id);

      await assertLock();
    }

    if (!event) {
      this.logger.error(
        `No finalization outbox event exists for artifact ${artifact.id}.`,
      );
      return;
    }

    // Events currently being dispatched or waiting for retry
    // are handled by the dispatcher.
    if (event.status === 'PENDING' || event.status === 'PROCESSING') {
      return;
    }

    // A terminal outbox failure must be reflected in the artifact
    // and parent request if the artifact is still eligible.
    if (event.status === 'FAILED') {
      await this.handleFailedEvent(artifact, event, assertLock);
      return;
    }

    if (event.status !== 'PROCESSED') {
      this.logger.warn(
        `Unexpected outbox status ${event.status} for artifact ${artifact.id}.`,
      );
      return;
    }

    await this.reconcileProcessedEvent(artifact, event, assertLock);
  }

  /**
   * Handle a terminal FAILED outbox event.
   */
  private async handleFailedEvent(
    artifact: ReconciliationArtifact,
    event: {
      id: string;
      lastError: string | null;
    },
    assertLock: () => Promise<void>,
  ): Promise<void> {
    await assertLock();

    const result = await this.failures.transition({
      mode: 'RECOVERY',
      artifactId: artifact.id,
      eventId: event.id,
      leaseToken:
        artifact.status === 'PROCESSING'
          ? (artifact.leaseToken ?? undefined)
          : undefined,
      errorCode: event.lastError ?? 'OUTBOX_TERMINAL_FAILURE_RECOVERED',
    });

    await assertLock();

    if (!result.transitioned) {
      this.logger.warn(
        `Terminal failure recovery was fenced for artifact ${artifact.id}.`,
      );
      return;
    }

    await this.emitFailureNotification(result);
  }

  /**
   * Reconcile a PROCESSED event.
   *
   * A PROCESSED outbox event only confirms that the BullMQ job
   * was enqueued. It does not mean the final artifact is READY.
   */
  private async reconcileProcessedEvent(
    artifact: ReconciliationArtifact,
    event: {
      id: string;
      attemptCount: number;
    },
    assertLock: () => Promise<void>,
  ): Promise<void> {
    await assertLock();

    let queueState: string | null;

    try {
      queueState = await this.queue.getJobState(event.id);
      await assertLock();
    } catch (error) {
      this.logger.warn(
        `Queue state could not be read for outbox event ${event.id}: ${
          error instanceof Error ? error.name : 'unknown error'
        }`,
      );
      return;
    }

    // A job that is still active must not be recovered.
    if (queueState && ACTIVE_QUEUE_STATES.has(queueState)) {
      return;
    }

    // Completed and failed jobs can block a new job with the same
    // deterministic job ID. Remove only terminal jobs.
    if (queueState === 'completed' || queueState === 'failed') {
      let removed = false;

      try {
        removed = await this.queue.removeFinishedJob(event.id);
      } catch (error) {
        this.logger.warn(
          `Finished queue job removal failed for event ${event.id}: ${
            error instanceof Error ? error.name : 'unknown error'
          }`,
        );
      }

      await assertLock();

      if (!removed) {
        return;
      }
    }

    // Do not retry an artifact after its configured attempt limit.
    if (
      artifact.attemptCount >= ARTIFACT_MAX_ATTEMPTS ||
      event.attemptCount >= OUTBOX_MAX_ATTEMPTS
    ) {
      await this.handleExhaustedAttempts(
        artifact,
        event.id,
        event.attemptCount,
        assertLock,
      );
      return;
    }

    await assertLock();

    let recovered = false;

    if (artifact.status === 'PROCESSING') {
      // Recover the artifact lease and PROCESSED event atomically.
      recovered = await this.outbox.recoverProcessedArtifact(
        artifact.id,
        artifact.leaseToken,
        event.id,
      );
    } else if (artifact.status === 'QUEUED') {
      // The artifact is already QUEUED. Only the outbox event
      // needs to be reset for another dispatch.
      recovered = await this.outbox.resetProcessedForRecovery(
        event.id,
        artifact.id,
      );
    }

    await assertLock();

    if (recovered) {
      this.logger.warn(
        `Requeued stale signature finalization artifact ${artifact.id}.`,
      );
    } else {
      this.logger.warn(
        `Artifact ${artifact.id} was not recovered because its state changed or the recovery conditions were not met.`,
      );
    }
  }

  /**
   * Handle exhausted artifact or outbox attempts.
   */
  private async handleExhaustedAttempts(
    artifact: ReconciliationArtifact,
    eventId: string,
    eventAttemptCount: number,
    assertLock: () => Promise<void>,
  ): Promise<void> {
    await assertLock();

    const artifactAttemptsExhausted =
      artifact.attemptCount >= ARTIFACT_MAX_ATTEMPTS;

    const result = await this.failures.transition({
      mode: 'RECOVERY',
      artifactId: artifact.id,
      eventId,
      leaseToken:
        artifact.status === 'PROCESSING'
          ? (artifact.leaseToken ?? undefined)
          : undefined,
      errorCode: artifactAttemptsExhausted
        ? 'ARTIFACT_ATTEMPTS_EXHAUSTED'
        : eventAttemptCount >= OUTBOX_MAX_ATTEMPTS
          ? 'OUTBOX_RECOVERY_ATTEMPTS_EXHAUSTED'
          : 'OUTBOX_RECOVERY_ATTEMPTS_EXHAUSTED',
    });

    await assertLock();

    if (!result.transitioned) {
      this.logger.warn(
        `Exhausted attempt failure transition was fenced for artifact ${artifact.id}.`,
      );
      return;
    }

    await this.emitFailureNotification(result);
  }

  /**
   * Ensure an initial finalization event exists.
   *
   * The upsert is protected by the artifact's deterministic
   * idempotency key.
   */
  private async ensureOutboxEvent(artifactId: string): Promise<void> {
    await this.prisma.$transaction((tx) =>
      this.outbox.enqueueFinalization(tx, artifactId),
    );
  }

  /**
   * Remove old unreferenced normalized and final PDF files.
   *
   * The storage service is responsible for applying its own
   * retention threshold and safe path validation.
   */
  private async cleanOldOrphans(): Promise<void> {
    const references = await this.prisma.signatureDocumentArtifact.findMany({
      where: {
        OR: [
          {
            normalizedPdfStorageKey: {
              not: null,
            },
          },
          {
            storageKey: {
              not: null,
            },
          },
        ],
      },
      select: {
        normalizedPdfStorageKey: true,
        storageKey: true,
      },
    });

    const referencedKeys = new Set<string>();

    for (const artifact of references) {
      if (artifact.normalizedPdfStorageKey) {
        referencedKeys.add(artifact.normalizedPdfStorageKey);
      }

      if (artifact.storageKey) {
        referencedKeys.add(artifact.storageKey);
      }
    }

    const removed = await this.storage.removeOldOrphans(referencedKeys);

    if (removed > 0) {
      this.logger.log(
        `Removed ${removed} old unreferenced finalization file(s).`,
      );
    }
  }

  /**
   * Diagnostic scan for stale outbox dispatch locks.
   *
   * Actual lock recovery is performed by claimNext().
   */
  private async logStaleOutboxEvents(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_OUTBOX_THRESHOLD_MS);

    const count = await this.prisma.transactionalOutboxEvent.count({
      where: {
        eventType: SIGNATURE_FINALIZATION_EVENT,
        status: 'PROCESSING',
        lockedAt: {
          lte: staleBefore,
        },
      },
    });

    if (count > 0) {
      this.logger.warn(`Found ${count} stale transactional outbox event(s).`);
    }
  }

  /**
   * Emit socket notification only after the failure transaction
   * has successfully committed.
   */
  private async emitFailureNotification(result: {
    recipientId?: string;
    notification?: unknown;
  }): Promise<void> {
    if (!result.recipientId || !result.notification) {
      return;
    }

    try {
      await this.notificationEmitter.emit(
        result.recipientId,
        result.notification,
      );
    } catch (error) {
      this.logger.warn(
        `Failure notification socket emit failed after commit: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }
}
