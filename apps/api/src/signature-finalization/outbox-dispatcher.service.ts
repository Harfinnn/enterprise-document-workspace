import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import {
  OUTBOX_BATCH_SIZE,
  OUTBOX_MAX_ATTEMPTS,
  SIGNATURE_FINALIZATION_EVENT,
} from './signature-finalization.constants.js';

import { SignatureFinalizationQueue } from './signature-finalization-queue.service.js';
import { TransactionalOutboxService } from './transactional-outbox.service.js';
import { SignatureFinalizationFailureService } from './signature-finalization-failure.service.js';
import { SignatureNotificationEmitter } from './signature-notification-emitter.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class OutboxDispatcher {
  private readonly logger = new Logger(OutboxDispatcher.name);

  private running = false;

  constructor(
    private readonly outbox: TransactionalOutboxService,
    private readonly queue: SignatureFinalizationQueue,
    private readonly failures: SignatureFinalizationFailureService,
    private readonly notificationEmitter: SignatureNotificationEmitter,
    private readonly prisma: PrismaService,
  ) {}

  @Cron('*/2 * * * * *')
  async dispatchScheduledBatch(): Promise<void> {
    await this.dispatchAvailable();
  }

  /**
   * Dispatch pending outbox events to BullMQ.
   *
   * A local guard prevents overlapping executions in the same
   * application instance. Cross-instance coordination is handled
   * by the database outbox lock.
   */
  async dispatchAvailable(limit = OUTBOX_BATCH_SIZE): Promise<number> {
    if (this.running) {
      return 0;
    }

    if (!Number.isSafeInteger(limit) || limit <= 0) {
      throw new Error('OUTBOX_DISPATCH_LIMIT_INVALID');
    }

    this.running = true;

    try {
      await this.finalizeExhaustedDispatchLeases();

      let dispatched = 0;

      for (let index = 0; index < limit; index += 1) {
        let event;

        try {
          event = await this.outbox.claimNext();
        } catch (error) {
          this.logger.error(
            'Transactional outbox claim failed.',
            error instanceof Error ? error.stack : String(error),
          );
          break;
        }

        if (!event) {
          break;
        }

        // claimNext currently filters for the finalization event.
        // Keep this guard as defense in depth.
        if (event.eventType !== SIGNATURE_FINALIZATION_EVENT) {
          await this.rejectUnsupportedEvent(event.id, event.lockToken);
          continue;
        }

        const artifactId = extractArtifactId(event.payload);

        if (!artifactId || artifactId !== event.aggregateId) {
          await this.handleInvalidPayload(
            event.id,
            event.aggregateId,
            event.lockToken,
          );
          continue;
        }

        const enqueueSucceeded = await this.enqueueEvent(
          artifactId,
          event.id,
          event.lockToken,
        );

        if (!enqueueSucceeded) {
          await this.handleEnqueueFailure(event);
          continue;
        }

        // The deterministic BullMQ job ID makes enqueue idempotent.
        // If this update fails, the next dispatch can safely enqueue
        // the same job again.
        try {
          const processed = await this.outbox.markProcessed(
            event.id,
            event.lockToken,
          );

          if (!processed) {
            this.logger.warn(
              `Outbox event ${event.id} lost its dispatch lease after enqueue.`,
            );
            continue;
          }

          dispatched += 1;
        } catch (error) {
          this.logger.error(
            `Outbox event ${event.id} was enqueued but could not be marked PROCESSED.`,
            error instanceof Error ? error.stack : String(error),
          );

          // Do not assume the job was not enqueued.
          // The stable BullMQ job ID protects against duplicate jobs.
          // The outbox lease recovery will make this event available again.
        }
      }

      return dispatched;
    } finally {
      this.running = false;
    }
  }

  /**
   * Enqueue one event into BullMQ.
   */
  private async enqueueEvent(
    artifactId: string,
    eventId: string,
    lockToken: string,
  ): Promise<boolean> {
    try {
      await this.queue.enqueue(artifactId, eventId, lockToken);
      return true;
    } catch (error) {
      this.logger.error(
        `Queue enqueue failed for artifact ${artifactId}.`,
        error instanceof Error ? error.stack : String(error),
      );
      return false;
    }
  }

  /**
   * Handle queue enqueue failure.
   */
  private async handleEnqueueFailure(event: {
    id: string;
    aggregateId: string;
    attemptCount: number;
    lockToken: string;
  }): Promise<void> {
    if (event.attemptCount >= OUTBOX_MAX_ATTEMPTS) {
      await this.transitionTerminalFailure({
        artifactId: event.aggregateId,
        eventId: event.id,
        outboxLockToken: event.lockToken,
        mode: 'DISPATCH',
        errorCode: 'OUTBOX_ATTEMPTS_EXHAUSTED',
      });

      return;
    }

    try {
      const updated = await this.outbox.markDispatchFailure(
        event.id,
        event.lockToken,
        'QUEUE_ENQUEUE_FAILED',
        event.attemptCount,
      );

      if (!updated) {
        this.logger.warn(
          `Dispatch failure update was fenced for event ${event.id}.`,
        );
        return;
      }

      this.logger.warn(`Outbox event ${event.id} will be retried.`);
    } catch (error) {
      this.logger.error(
        `Could not record dispatch failure for event ${event.id}.`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * Invalid payloads are terminal failures.
   *
   * aggregateId is the trusted relation stored on the outbox row.
   * It is used only when it is a valid UUID.
   */
  private async handleInvalidPayload(
    eventId: string,
    aggregateId: string,
    lockToken: string,
  ): Promise<void> {
    if (!UUID.test(aggregateId)) {
      this.logger.error(`Outbox event ${eventId} has an invalid aggregate ID.`);

      try {
        await this.outbox.markDispatchFailure(
          eventId,
          lockToken,
          'INVALID_OUTBOX_AGGREGATE_ID',
          OUTBOX_MAX_ATTEMPTS,
        );
      } catch (error) {
        this.logger.error(
          `Could not reject invalid outbox event ${eventId}.`,
          error instanceof Error ? error.stack : String(error),
        );
      }

      return;
    }

    await this.transitionTerminalFailure({
      artifactId: aggregateId,
      eventId,
      outboxLockToken: lockToken,
      mode: 'DISPATCH',
      errorCode: 'INVALID_OUTBOX_PAYLOAD',
    });
  }

  /**
   * Reject an event with an unsupported event type.
   */
  private async rejectUnsupportedEvent(
    eventId: string,
    lockToken: string,
  ): Promise<void> {
    try {
      const updated = await this.outbox.markDispatchFailure(
        eventId,
        lockToken,
        'UNSUPPORTED_OUTBOX_EVENT',
        OUTBOX_MAX_ATTEMPTS,
      );

      if (!updated) {
        this.logger.warn(
          `Unsupported event ${eventId} could not be updated because its dispatch lease was lost.`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Could not reject unsupported event ${eventId}.`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * Finalize exhausted dispatch leases.
   *
   * A READY artifact must never be transitioned to FAILED.
   * Expired PROCESSING artifacts are handled by the failure
   * service's lease fencing conditions.
   */
  private async finalizeExhaustedDispatchLeases(): Promise<void> {
    let exhausted;

    try {
      exhausted = await this.outbox.findExhaustedDispatchEvents();
    } catch (error) {
      this.logger.error(
        `Exhausted outbox scan failed: ${error instanceof Error ? error.name : 'unknown error'}`,
      );
      return;
    }

    for (const event of exhausted) {
      if (!event.lockToken) {
        continue;
      }

      try {
        const artifact = await this.prisma.signatureDocumentArtifact.findUnique(
          {
            where: {
              id: event.aggregateId,
            },
            select: {
              status: true,
              leaseToken: true,
              leaseUntil: true,
            },
          },
        );

        if (!artifact) {
          this.logger.error(
            `Artifact ${event.aggregateId} referenced by exhausted event ${event.id} was not found.`,
          );
          continue;
        }

        if (artifact.status === 'READY') {
          const processed =
            await this.outbox.markExpiredEventProcessedForReadyArtifact(
              event.id,
              event.aggregateId,
              event.lockToken,
            );

          if (!processed) {
            this.logger.warn(
              `Could not reconcile exhausted event ${event.id} because its dispatch lease changed.`,
            );
          }

          continue;
        }

        const result = await this.failures.transition({
          mode: 'STALE_DISPATCH',
          artifactId: event.aggregateId,
          eventId: event.id,
          outboxLockToken: event.lockToken,
          leaseToken: artifact.leaseToken ?? undefined,
          errorCode: 'OUTBOX_ATTEMPTS_EXHAUSTED',
        });

        if (!result.transitioned) {
          this.logger.warn(
            `Terminal dispatch failure was fenced for artifact ${event.aggregateId}. Artifact status: ${artifact.status}. Lease until: ${artifact.leaseUntil?.toISOString() ?? 'none'}.`,
          );
          continue;
        }

        await this.emitFailureNotification(result);
      } catch (error) {
        this.logger.error(
          `Exhausted outbox transition failed for event ${event.id}.`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  /**
   * Execute the terminal failure transition and emit its notification
   * only after the database transaction has committed.
   */
  private async transitionTerminalFailure(input: {
    mode: 'DISPATCH';
    artifactId: string;
    eventId: string;
    outboxLockToken: string;
    errorCode: string;
  }): Promise<void> {
    try {
      const result = await this.failures.transition(input);

      if (!result.transitioned) {
        this.logger.warn(
          `Terminal failure transition was fenced for artifact ${input.artifactId}.`,
        );
        return;
      }

      await this.emitFailureNotification(result);
    } catch (error) {
      this.logger.error(
        `Terminal failure transition failed for artifact ${input.artifactId}.`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * Socket emission is best-effort.
   * Notification persistence has already committed in the database.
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
        `Failure notification socket emit failed after commit: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }
}

function extractArtifactId(payload: unknown): string | null {
  if (
    typeof payload !== 'object' ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return null;
  }

  const artifactId = (
    payload as {
      artifactId?: unknown;
    }
  ).artifactId;

  return typeof artifactId === 'string' && UUID.test(artifactId)
    ? artifactId
    : null;
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
