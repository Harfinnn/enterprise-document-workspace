import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job } from 'bullmq';
import { createHash } from 'node:crypto';
import { extname } from 'node:path';

import { PrismaService } from '../prisma/prisma.service.js';
import { DocumentNormalizationService } from '../documents/document-normalization.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';

import {
  PdfFinalizerService,
  type SignerSnapshotManifest,
  type SignaturePlacementManifest,
  type QrPlacementConfig,
} from './pdf-finalizer.service.js';

import { ArtifactStorageService } from './artifact-storage.service.js';
import { SignatureNotificationEmitter } from './signature-notification-emitter.service.js';

import {
  ARTIFACT_LEASE_DURATION_MS,
  ARTIFACT_LEASE_HEARTBEAT_MS,
  ARTIFACT_MAX_ATTEMPTS,
  FINALIZE_ARTIFACT_JOB,
  type FinalizeArtifactJobData,
  type FinalizeArtifactJobResult,
  SIGNATURE_FINALIZATION_QUEUE,
} from './signature-finalization.constants.js';

import { SignatureArtifactLeaseService } from './signature-artifact-lease.service.js';
import { SignatureFinalizationFailureService } from './signature-finalization-failure.service.js';

@Processor(SIGNATURE_FINALIZATION_QUEUE, {
  concurrency: readPositiveInteger(
    process.env.SIGNATURE_FINALIZATION_CONCURRENCY,
    1,
  ),
  lockDuration: ARTIFACT_LEASE_DURATION_MS,
  stalledInterval: 30_000,
  maxStalledCount: 2,
})
@Injectable()
export class SignatureFinalizationProcessor extends WorkerHost {
  private readonly logger = new Logger(SignatureFinalizationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly leases: SignatureArtifactLeaseService,
    private readonly configService: ConfigService,
    private readonly normalization: DocumentNormalizationService,
    private readonly finalizer: PdfFinalizerService,
    private readonly storage: ArtifactStorageService,
    private readonly audit: AuditLogService,
    private readonly notificationEmitter: SignatureNotificationEmitter,
    private readonly failures: SignatureFinalizationFailureService,
  ) {
    super();
  }

  async process(
    job: Job<FinalizeArtifactJobData, FinalizeArtifactJobResult, string>,
  ): Promise<FinalizeArtifactJobResult> {
    if (job.name !== FINALIZE_ARTIFACT_JOB || !isJobData(job.data)) {
      throw new Error('UNSUPPORTED_FINALIZATION_JOB_PAYLOAD');
    }

    const { artifactId, outboxEventId, outboxLockToken } = job.data;
    this.logger.debug(
      JSON.stringify({
        event: 'signature_finalization_job_started',
        artifactId,
        outboxEventId,
        hasOutboxLockToken: Boolean(outboxLockToken),
      }),
    );

    // Initial lookup is only used to determine whether the artifact exists
    // and whether it has already been finalized.
    const initial = await this.prisma.signatureDocumentArtifact.findUnique({
      where: {
        id: artifactId,
      },
      select: {
        id: true,
        status: true,
      },
    });

    if (!initial) {
      throw new Error('SIGNATURE_ARTIFACT_NOT_FOUND');
    }

    if (initial.status === 'READY') {
      return {
        status: 'already-ready',
      };
    }

    // Acquire the artifact processing lease.
    const lease = await this.leases.claim(initial.id);

    if (!lease) {
      const current = await this.prisma.signatureDocumentArtifact.findUnique({
        where: {
          id: initial.id,
        },
        select: {
          status: true,
        },
      });

      return current?.status === 'READY'
        ? { status: 'already-ready' }
        : { status: 'duplicate' };
    }

    let leaseLost = false;

    let newlyNormalizedKey: string | undefined;
    let newlyStoredFinalKey: string | undefined;

    let heartbeatStopped = false;
    let heartbeatTimer: ReturnType<typeof setTimeout> | undefined;

    let heartbeatInFlight: Promise<void> | undefined;

    const heartbeatMs = Math.min(
      ARTIFACT_LEASE_HEARTBEAT_MS,
      Math.max(1_000, Math.floor(ARTIFACT_LEASE_DURATION_MS / 3)),
    );

    /**
     * Renew the artifact lease periodically.
     *
     * A failed renewal means this worker must not commit READY
     * or perform a terminal failure transition.
     */
    const heartbeat = async (): Promise<void> => {
      if (heartbeatStopped || leaseLost) {
        return;
      }

      try {
        const renewed = await this.leases.renew(
          lease.artifactId,
          lease.leaseToken,
        );

        if (!renewed) {
          leaseLost = true;

          this.logger.warn(`Artifact lease was lost for ${lease.artifactId}.`);

          return;
        }
      } catch (error) {
        leaseLost = true;

        this.logger.error(
          `Artifact lease renewal failed for ${lease.artifactId} (LEASE_RENEWAL_ERROR): ${
            error instanceof Error ? error.name : 'unknown error'
          }`,
          error instanceof Error ? error.stack : undefined,
        );

        return;
      }

      if (!heartbeatStopped && !leaseLost) {
        scheduleHeartbeat();
      }
    };

    const scheduleHeartbeat = (): void => {
      if (heartbeatStopped || leaseLost) {
        return;
      }

      heartbeatTimer = setTimeout(() => {
        heartbeatInFlight = heartbeat();
      }, heartbeatMs);

      heartbeatTimer.unref();
    };

    scheduleHeartbeat();

    try {
      // Refresh all processing inputs after obtaining the lease.
      const artifact = await this.prisma.signatureDocumentArtifact.findUnique({
        where: {
          id: lease.artifactId,
        },
        include: {
          signatureRequest: {
            select: {
              id: true,
              requestNumber: true,
              requesterId: true,
              status: true,
              snapshotStorageKey: true,
              snapshotFileName: true,
              snapshotMimeType: true,
              documentVersion: { select: { sourceOrigin: true } },
              qrPlacement: {
                select: {
                  placementMode: true,
                  pageIndex: true,
                  x: true,
                  y: true,
                  width: true,
                  height: true,
                  pageWidth: true,
                  pageHeight: true,
                  pageRotation: true,
                  cropBox: true,
                  sourceSnapshotChecksum: true,
                  coordinateVersion: true,
                },
              },
            },
          },
        },
      });

      if (!artifact) {
        throw new Error('SIGNATURE_ARTIFACT_NOT_FOUND');
      }

      // Confirm that this worker still owns the processing lease.
      if (
        artifact.status !== 'PROCESSING' ||
        artifact.leaseToken !== lease.leaseToken
      ) {
        leaseLost = true;

        return {
          status: 'duplicate',
        };
      }

      if (lease.attemptCount > ARTIFACT_MAX_ATTEMPTS) {
        throw new Error('ARTIFACT_ATTEMPTS_EXHAUSTED');
      }

      if (artifact.signatureRequest.status !== 'FINALIZING') {
        throw new Error('REQUEST_NOT_FINALIZING');
      }

      if (
        !artifact.signatureRequest.snapshotStorageKey ||
        !artifact.signatureRequest.snapshotFileName ||
        !artifact.signatureRequest.snapshotMimeType
      ) {
        throw new Error('SOURCE_SNAPSHOT_METADATA_INCOMPLETE');
      }

      const signerManifest = validateSignerManifest(artifact.signerManifest);

      const placementManifest = validatePlacementManifest(
        artifact.placementManifest,
      );

      if (
        extname(artifact.signatureRequest.snapshotFileName).toLowerCase() !==
          '.docx' ||
        !artifact.signatureRequest.snapshotMimeType
          .toLowerCase()
          .includes('wordprocessingml')
      ) {
        throw new Error('UNSUPPORTED_SOURCE_DOCUMENT');
      }

      let normalizedKey = artifact.normalizedPdfStorageKey ?? undefined;

      let normalizedChecksum =
        artifact.normalizedPdfChecksumSha256 ?? undefined;

      // Prevent partially persisted normalized metadata from being reused.
      if (Boolean(normalizedKey) !== Boolean(normalizedChecksum)) {
        throw new Error('NORMALIZED_PDF_METADATA_INCOMPLETE');
      }

      // Normalize DOCX to PDF if no normalized PDF exists.
      if (!normalizedKey || !normalizedChecksum) {
        const sourceOrigin =
          artifact.signatureRequest.documentVersion.sourceOrigin;
        if (!sourceOrigin) {
          throw new Error('SOURCE_ORIGIN_UNAVAILABLE');
        }
        const normalized = await this.normalization.normalizeDocx({
          sourceStorageKey: artifact.signatureRequest.snapshotStorageKey,
          sourceFileName: artifact.signatureRequest.snapshotFileName,
          expectedSourceChecksum: artifact.sourceChecksumSha256,
          sourceOrigin,
        });

        normalizedKey = normalized.normalizedPdfStorageKey;
        normalizedChecksum = normalized.normalizedPdfChecksumSha256;

        newlyNormalizedKey = normalizedKey;

        if (leaseLost) {
          await this.cleanupPrivateFile(
            normalizedKey,
            'normalized PDF after lease loss',
          );

          newlyNormalizedKey = undefined;

          return {
            status: 'duplicate',
          };
        }

        const saved = await this.prisma.$transaction((tx) =>
          this.leases.saveNormalizedPdfInTransaction(
            tx,
            lease.artifactId,
            lease.leaseToken,
            normalizedKey!,
            normalizedChecksum!,
          ),
        );

        if (!saved) {
          leaseLost = true;

          await this.cleanupPrivateFile(
            normalizedKey,
            'uncommitted normalized PDF',
          );

          newlyNormalizedKey = undefined;

          return {
            status: 'duplicate',
          };
        }

        // The normalized file is now referenced by the artifact.
        // Do not delete it during subsequent worker cleanup.
        newlyNormalizedKey = undefined;
      } else {
        // Verify a previously normalized PDF before reusing it.
        const normalizedBytes =
          await this.storage.readPrivateFile(normalizedKey);

        if (sha256(normalizedBytes) !== normalizedChecksum) {
          throw new Error('NORMALIZED_PDF_CHECKSUM_MISMATCH');
        }
      }

      if (leaseLost) {
        return {
          status: 'duplicate',
        };
      }

      // QR placement wajib berasal dari konfigurasi Document Control.
      const qrRecord = artifact.signatureRequest.qrPlacement;

      if (!qrRecord) {
        throw new Error('QR_PLACEMENT_NOT_FOUND');
      }

      if (
        qrRecord.sourceSnapshotChecksum !== normalizedChecksum ||
        qrRecord.coordinateVersion !== 1
      ) {
        throw new Error('QR_PLACEMENT_SNAPSHOT_MISMATCH');
      }

      const qrPlacement: QrPlacementConfig = {
        mode: qrRecord.placementMode as QrPlacementConfig['mode'],
      };

      if (qrRecord.placementMode === 'MANUAL') {
        const manualValues = [
          qrRecord.pageIndex,
          qrRecord.x,
          qrRecord.y,
          qrRecord.width,
          qrRecord.height,
          qrRecord.pageWidth,
          qrRecord.pageHeight,
          qrRecord.pageRotation,
        ];

        if (
          manualValues.some((value) => value === null || value === undefined) ||
          !qrRecord.cropBox ||
          typeof qrRecord.cropBox !== 'object' ||
          Array.isArray(qrRecord.cropBox)
        ) {
          throw new Error('INVALID_MANUAL_QR_PLACEMENT');
        }

        const cropBox = qrRecord.cropBox as {
          x?: unknown;
          y?: unknown;
          width?: unknown;
          height?: unknown;
        };

        const cropValues = [
          cropBox.x,
          cropBox.y,
          cropBox.width,
          cropBox.height,
        ];

        if (
          cropValues.some(
            (value) => typeof value !== 'number' || !Number.isFinite(value),
          )
        ) {
          throw new Error('INVALID_MANUAL_QR_CROP_BOX');
        }

        Object.assign(qrPlacement, {
          pageIndex: qrRecord.pageIndex!,
          x: Number(qrRecord.x),
          y: Number(qrRecord.y),
          width: Number(qrRecord.width),
          height: Number(qrRecord.height),
          pageWidth: Number(qrRecord.pageWidth),
          pageHeight: Number(qrRecord.pageHeight),
          pageRotation: qrRecord.pageRotation!,
          cropBox: {
            x: cropBox.x as number,
            y: cropBox.y as number,
            width: cropBox.width as number,
            height: cropBox.height as number,
          },
        });
      }

      // Generate the final PDF using the immutable manifests.
      const output = await this.finalizer.finalize({
        normalizedPdfStorageKey: normalizedKey!,
        normalizedPdfChecksumSha256: normalizedChecksum!,
        sourceChecksumSha256: artifact.sourceChecksumSha256,
        signerManifest,
        placementManifest,
        qrPlacement,
        publicVerificationIdentifier: artifact.publicVerificationIdentifier,
        finalizerVersion: this.configService.get<string>(
          'SIGNATURE_PDF_FINALIZER_VERSION',
          'pdf-lib-v1',
        )!,
      });

      if (leaseLost) {
        return {
          status: 'duplicate',
        };
      }

      // Persist the final PDF as a separate immutable artifact.
      const stored = await this.storage.storeFinalPdf(
        output.finalPdfBuffer,
        output.finalChecksumSha256,
      );

      newlyStoredFinalKey = stored.storageKey;

      // Verify the bytes actually stored in private storage.
      const persisted = await this.storage.readPrivateFile(stored.storageKey);

      if (sha256(persisted) !== output.finalChecksumSha256) {
        throw new Error('FINAL_PDF_CHECKSUM_MISMATCH');
      }

      if (leaseLost) {
        await this.cleanupPrivateFile(
          newlyStoredFinalKey,
          'final PDF after lease loss',
        );

        newlyStoredFinalKey = undefined;

        return {
          status: 'duplicate',
        };
      }

      // Final artifact READY transition, request completion,
      // audit log and notification persistence are atomic.
      const notification = await this.prisma.$transaction(async (tx) => {
        const ready = await this.leases.commitReadyInTransaction(
          tx,
          lease.artifactId,
          lease.leaseToken,
          {
            normalizedPdfStorageKey: normalizedKey!,
            normalizedPdfChecksumSha256: normalizedChecksum!,
            storageKey: stored.storageKey,
            fileName: stored.fileName,
            mimeType: stored.mimeType,
            fileSize: stored.fileSize,
            pageCount: output.pageCount,
            finalChecksumSha256: output.finalChecksumSha256,
            finalizerVersion: output.finalizerVersion,
          },
        );

        if (!ready) {
          throw new Error('ARTIFACT_LEASE_LOST');
        }

        const request = await tx.signatureRequest.updateMany({
          where: {
            id: artifact.signatureRequest.id,
            status: 'FINALIZING',
          },
          data: {
            status: 'COMPLETED',
            completedAt: new Date(),
          },
        });

        if (request.count !== 1) {
          throw new Error('REQUEST_FINALIZATION_STATE_CHANGED');
        }

        await this.audit.logInTransaction(tx, {
          actorUserId: null,
          action: 'SIGNATURE_FINALIZATION_COMPLETED',
          entityType: 'SIGNATURE_DOCUMENT_ARTIFACT',
          entityId: lease.artifactId,
          metadata: {
            requestId: artifact.signatureRequest.id,
            requestNumber: artifact.signatureRequest.requestNumber,
            finalChecksumSha256: output.finalChecksumSha256,
          },
        });

        return tx.notification.create({
          data: {
            recipientId: artifact.signatureRequest.requesterId,
            type: 'SIGNATURE_REQUEST_COMPLETED',
            title: 'Penandatanganan selesai',
            message: `Dokumen ${artifact.signatureRequest.requestNumber} berhasil difinalisasi.`,
            data: {
              requestId: artifact.signatureRequest.id,
              requestNumber: artifact.signatureRequest.requestNumber,
            },
          },
        });
      });

      // Database commit succeeded. The final PDF is now referenced
      // by a READY artifact and must not be deleted.
      newlyStoredFinalKey = undefined;

      try {
        await this.notificationEmitter.emit(
          artifact.signatureRequest.requesterId,
          notification,
        );
      } catch (error) {
        this.logger.warn(
          `Completion notification socket emit failed after commit: ${
            error instanceof Error ? error.message : 'unknown error'
          }`,
        );
      }

      return {
        status: 'ready',
      };
    } catch (error) {
      // Remove only files created by this worker that were not
      // successfully committed to artifact metadata.
      if (newlyStoredFinalKey) {
        await this.cleanupPrivateFile(
          newlyStoredFinalKey,
          'uncommitted final PDF',
        );
      }

      if (newlyNormalizedKey) {
        await this.cleanupPrivateFile(
          newlyNormalizedKey,
          'uncommitted normalized PDF',
        );
      }

      if (!leaseLost) {
        const maxJobAttempts = Math.min(
          readPositiveInteger(
            this.configService.get<string>(
              'SIGNATURE_FINALIZATION_JOB_ATTEMPTS',
            ),
            5,
          ),
          ARTIFACT_MAX_ATTEMPTS,
        );

        const terminal =
          !isRetryable(error) || lease.attemptCount >= maxJobAttempts;

        const processingErrorCode = errorCode(error);
        this.logger.error(
          JSON.stringify({
            event: 'signature_finalization_processing_failed',
            artifactId: lease.artifactId,
            outboxEventId,
            attemptCount: lease.attemptCount,
            terminal,
            errorName: error instanceof Error ? error.name : 'UnknownError',
            errorCode: processingErrorCode,
          }),
        );

        if (terminal) {
          try {
            const result = await this.failures.transition({
              mode: 'WORKER',
              artifactId: lease.artifactId,
              eventId: outboxEventId,
              leaseToken: lease.leaseToken,
              outboxLockToken,
              errorCode: processingErrorCode,
            });

            if (!result.transitioned) {
              this.logger.warn(
                `Terminal worker failure was fenced for artifact ${lease.artifactId}.`,
              );
            } else if (result.recipientId && result.notification) {
              try {
                await this.notificationEmitter.emit(
                  result.recipientId,
                  result.notification,
                );
              } catch (notificationError) {
                this.logger.warn(
                  `Failure notification socket emit failed after commit: ${
                    notificationError instanceof Error
                      ? notificationError.message
                      : 'unknown error'
                  }`,
                );
              }
            }
          } catch (failureError) {
            this.logger.error(
              `Terminal failure transition failed for artifact ${lease.artifactId}.`,
              failureError instanceof Error
                ? failureError.stack
                : String(failureError),
            );

            // Preserve the original processing error.
          }
        } else {
          try {
            const released = await this.prisma.$transaction((tx) =>
              this.leases.releaseForRetryInTransaction(
                tx,
                lease.artifactId,
                lease.leaseToken,
                errorCode(error),
              ),
            );

            if (!released) {
              this.logger.warn(
                `Artifact retry lease could not be released for ${lease.artifactId}.`,
              );
            }
          } catch (releaseError) {
            this.logger.error(
              `Artifact retry lease release failed for ${lease.artifactId}.`,
              releaseError instanceof Error
                ? releaseError.stack
                : String(releaseError),
            );
          }
        }
      }

      throw error;
    } finally {
      heartbeatStopped = true;

      if (heartbeatTimer) {
        clearTimeout(heartbeatTimer);
      }

      // Wait for an in-flight heartbeat to finish before the worker exits.
      if (heartbeatInFlight) {
        await heartbeatInFlight.catch(() => undefined);
      }
    }
  }

  /**
   * Best-effort cleanup.
   *
   * Cleanup failure must not replace the original processing error.
   */
  private async cleanupPrivateFile(
    storageKey: string,
    description: string,
  ): Promise<void> {
    try {
      await this.storage.removePrivateFile(storageKey);
    } catch (error) {
      this.logger.error(
        `Could not remove ${description} (${error instanceof Error ? error.name : 'unknown error'}).`,
      );
    }
  }
}

function isJobData(value: unknown): value is FinalizeArtifactJobData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }

  const data = value as Partial<FinalizeArtifactJobData>;

  return (
    typeof data.artifactId === 'string' &&
    UUID.test(data.artifactId) &&
    typeof data.outboxEventId === 'string' &&
    UUID.test(data.outboxEventId) &&
    (data.outboxLockToken === undefined ||
      (typeof data.outboxLockToken === 'string' &&
        UUID.test(data.outboxLockToken)))
  );
}

function readPositiveInteger(
  value: string | undefined,
  fallback: number,
): number {
  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HttpException) {
    return error.getStatus() >= 500 || error.getStatus() === 429;
  }

  if (
    error instanceof Error &&
    [
      'ARTIFACT_ATTEMPTS_EXHAUSTED',
      'REQUEST_NOT_FINALIZING',
      'UNSUPPORTED_SOURCE_DOCUMENT',
      'SOURCE_SNAPSHOT_METADATA_INCOMPLETE',
      'INVALID_SIGNER_MANIFEST',
      'INVALID_PLACEMENT_MANIFEST',
      'NORMALIZED_PDF_METADATA_INCOMPLETE',
      'NORMALIZED_PDF_CHECKSUM_MISMATCH',
      'FINAL_PDF_CHECKSUM_MISMATCH',
      'ARTIFACT_LEASE_LOST',
      'REQUEST_FINALIZATION_STATE_CHANGED',
      'QR_PLACEMENT_NOT_FOUND',
      'QR_PLACEMENT_SNAPSHOT_MISMATCH',
      'INVALID_MANUAL_QR_PLACEMENT',
      'INVALID_MANUAL_QR_CROP_BOX',
    ].includes(error.message)
  ) {
    return false;
  }

  return true;
}

function errorCode(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    const containsSensitivePathOrCredential =
      /[\\/]|password|credential|secret|authorization/i.test(message);
    if (containsSensitivePathOrCredential) {
      return `FINALIZATION_${error.name.replace(/[^A-Z0-9_.-]/gi, '_').slice(0, 80)}`;
    }
    return message.replace(/[^A-Z0-9_.-]/gi, '_').slice(0, 120) || error.name;
  }

  return 'UNKNOWN_FINALIZATION_ERROR';
}

function validateSignerManifest(value: unknown): SignerSnapshotManifest {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (value as { version?: unknown }).version !== 1 ||
    !Array.isArray((value as { signers?: unknown }).signers) ||
    !(value as { signers: unknown[] }).signers.length
  ) {
    throw new Error('INVALID_SIGNER_MANIFEST');
  }

  return value as SignerSnapshotManifest;
}

function validatePlacementManifest(value: unknown): SignaturePlacementManifest {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (value as { version?: unknown }).version !== 1 ||
    !Array.isArray((value as { placements?: unknown }).placements) ||
    !(value as { placements: unknown[] }).placements.length
  ) {
    throw new Error('INVALID_PLACEMENT_MANIFEST');
  }

  return value as SignaturePlacementManifest;
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
