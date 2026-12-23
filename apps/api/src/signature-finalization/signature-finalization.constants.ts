export const SIGNATURE_FINALIZATION_QUEUE = 'signature-finalization';
export const FINALIZE_ARTIFACT_JOB = 'finalize-artifact';
export const SIGNATURE_FINALIZATION_EVENT = 'SIGNATURE_FINALIZATION_REQUESTED';

export const OUTBOX_MAX_ATTEMPTS = 8;
export const OUTBOX_LOCK_DURATION_MS = 30_000;
export const OUTBOX_RETRY_BASE_DELAY_MS = 2_000;
export const OUTBOX_RETRY_MAX_DELAY_MS = 5 * 60_000;
export const OUTBOX_BATCH_SIZE = 20;

export const ARTIFACT_LEASE_DURATION_MS = 2 * 60_000;
export const ARTIFACT_LEASE_HEARTBEAT_MS = 30_000;
export const ARTIFACT_MAX_ATTEMPTS = 8;

// Two-key PostgreSQL advisory lock namespace shared by every EDW replica.
export const FINALIZATION_RECONCILER_LOCK_KEY: [number, number] = [0x454457, 1];

export interface FinalizeArtifactJobData {
  artifactId: string;
  outboxEventId: string;
  /** Dispatch fencing token; optional for jobs enqueued before this field existed. */
  outboxLockToken?: string;
}

export interface FinalizeArtifactJobResult {
  status: 'ready' | 'already-ready' | 'duplicate';
}

export function finalizationJobId(outboxEventId: string): string {
  return `finalize-${outboxEventId}`;
}

export function exponentialDelay(
  attempt: number,
  baseDelayMs = OUTBOX_RETRY_BASE_DELAY_MS,
  maxDelayMs = OUTBOX_RETRY_MAX_DELAY_MS,
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt));
  return Math.min(baseDelayMs * 2 ** (safeAttempt - 1), maxDelayMs);
}
