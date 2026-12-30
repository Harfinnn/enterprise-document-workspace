import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';

import {
  FINALIZE_ARTIFACT_JOB,
  finalizationJobId,
  type FinalizeArtifactJobData,
  type FinalizeArtifactJobResult,
  SIGNATURE_FINALIZATION_QUEUE,
} from './signature-finalization.constants.js';

export type FinalizationQueueState =
  | 'active'
  | 'completed'
  | 'delayed'
  | 'failed'
  | 'waiting'
  | 'waiting-children'
  | 'prioritized'
  | 'unknown';

@Injectable()
export class SignatureFinalizationQueue {
  private readonly logger = new Logger(SignatureFinalizationQueue.name);

  constructor(
    @InjectQueue(SIGNATURE_FINALIZATION_QUEUE)
    private readonly queue: Queue<
      FinalizeArtifactJobData,
      FinalizeArtifactJobResult,
      string
    >,
  ) {}

  async getQueueHealth() {
    const counts = await this.queue.getJobCounts(
      'waiting',
      'active',
      'completed',
      'failed',
      'delayed',
      'waiting-children',
      'prioritized',
    );

    return {
      waiting: counts.waiting ?? 0,
      active: counts.active ?? 0,
      completed: counts.completed ?? 0,
      failed: counts.failed ?? 0,
      delayed: counts.delayed ?? 0,
      waitingChildren: counts['waiting-children'] ?? 0,
      prioritized: counts.prioritized ?? 0,
    };
  }

  async enqueue(
    artifactId: string,
    outboxEventId: string,
    outboxLockToken?: string,
  ): Promise<string> {
    const jobId = finalizationJobId(outboxEventId);
    const job = await this.queue.add(
      FINALIZE_ARTIFACT_JOB,
      {
        artifactId,
        outboxEventId,
        ...(outboxLockToken ? { outboxLockToken } : {}),
      },
      { jobId },
    );

    this.logger.log(`Finalization job enqueued for artifact ${artifactId}.`);
    return job.id ?? jobId;
  }

  async getJobState(
    outboxEventId: string,
  ): Promise<FinalizationQueueState | null> {
    const job = await this.queue.getJob(finalizationJobId(outboxEventId));
    if (!job) return null;

    return (await job.getState()) as FinalizationQueueState;
  }

  async removeFinishedJob(outboxEventId: string): Promise<boolean> {
    const job = await this.queue.getJob(finalizationJobId(outboxEventId));
    if (!job) return true;

    const state = await job.getState();
    if (state !== 'completed' && state !== 'failed') return false;

    await job.remove();
    return true;
  }

  async getJob(
    outboxEventId: string,
  ): Promise<Job<
    FinalizeArtifactJobData,
    FinalizeArtifactJobResult,
    string
  > | null> {
    return (await this.queue.getJob(finalizationJobId(outboxEventId))) ?? null;
  }
}
