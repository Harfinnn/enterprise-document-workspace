import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ARTIFACT_LEASE_DURATION_MS } from './signature-finalization.constants.js';

export interface ArtifactLease {
  artifactId: string;
  leaseToken: string;
  leaseUntil: Date;
  attemptCount: number;
}

export interface ReadyArtifactMetadata {
  normalizedPdfStorageKey: string;
  storageKey: string;
  fileName: string;
  mimeType: 'application/pdf';
  fileSize: bigint;
  pageCount: number;
  normalizedPdfChecksumSha256: string;
  finalChecksumSha256: string;
  finalizerVersion: string;
}

@Injectable()
export class SignatureArtifactLeaseService {
  constructor(private readonly prisma: PrismaService) {}

  async claim(
    artifactId: string,
    leaseDurationMs = ARTIFACT_LEASE_DURATION_MS,
  ): Promise<ArtifactLease | null> {
    const token = randomUUID();
    const [row] = await this.prisma.$queryRaw<ArtifactLease[]>`
      UPDATE "SignatureDocumentArtifact"
      SET
        "status" = 'PROCESSING',
        "attemptCount" = "attemptCount" + 1,
        "lastAttemptAt" = NOW(),
        "leaseUntil" = NOW() + (${leaseDurationMs} * INTERVAL '1 millisecond'),
        "leaseToken" = ${token}::uuid,
        "lastErrorCode" = NULL,
        "updatedAt" = NOW()
      WHERE "id" = ${artifactId}::uuid
        AND (
          "status" = 'QUEUED'
          OR (
            "status" = 'PROCESSING'
            AND ("leaseUntil" IS NULL OR "leaseUntil" <= NOW())
          )
        )
      RETURNING
        "id" AS "artifactId",
        "leaseToken",
        "leaseUntil",
        "attemptCount"
    `;
    return row ?? null;
  }

  async renew(
    artifactId: string,
    leaseToken: string,
    leaseDurationMs = ARTIFACT_LEASE_DURATION_MS,
  ): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      UPDATE "SignatureDocumentArtifact"
      SET
        "leaseUntil" = NOW() + (${leaseDurationMs} * INTERVAL '1 millisecond'),
        "updatedAt" = NOW()
      WHERE "id" = ${artifactId}::uuid
        AND "status" = 'PROCESSING'
        AND "leaseToken" = ${leaseToken}::uuid
        AND "leaseUntil" > NOW()
      RETURNING "id"
    `;
    return rows.length === 1;
  }

  async saveNormalizedPdfInTransaction(
    tx: Prisma.TransactionClient,
    artifactId: string,
    leaseToken: string,
    storageKey: string,
    checksumSha256: string,
  ): Promise<boolean> {
    validateNormalizedPdfMetadata(storageKey, checksumSha256);
    const result = await tx.$executeRaw`
      UPDATE "SignatureDocumentArtifact"
      SET
        "normalizedPdfStorageKey" = ${storageKey},
        "normalizedPdfChecksumSha256" = ${checksumSha256},
        "updatedAt" = NOW()
      WHERE "id" = ${artifactId}::uuid
        AND "status" = 'PROCESSING'
        AND "leaseToken" = ${leaseToken}::uuid
        AND "leaseUntil" > NOW()
    `;
    return result === 1;
  }

  async releaseForRetryInTransaction(
    tx: Prisma.TransactionClient,
    artifactId: string,
    leaseToken: string,
    errorCode: string,
  ): Promise<boolean> {
    const result = await tx.$executeRaw`
      UPDATE "SignatureDocumentArtifact"
      SET
        "status" = 'QUEUED',
        "leaseToken" = NULL,
        "leaseUntil" = NULL,
        "lastErrorCode" = ${sanitizeErrorCode(errorCode)},
        "updatedAt" = NOW()
      WHERE "id" = ${artifactId}::uuid
        AND "status" = 'PROCESSING'
        AND "leaseToken" = ${leaseToken}::uuid
        AND "leaseUntil" > NOW()
    `;
    return result === 1;
  }

  async markFailedInTransaction(
    tx: Prisma.TransactionClient,
    artifactId: string,
    leaseToken: string,
    errorCode: string,
  ): Promise<boolean> {
    const result = await tx.$executeRaw`
      UPDATE "SignatureDocumentArtifact"
      SET
        "status" = 'FAILED',
        "leaseToken" = NULL,
        "leaseUntil" = NULL,
        "lastErrorCode" = ${sanitizeErrorCode(errorCode)},
        "updatedAt" = NOW()
      WHERE "id" = ${artifactId}::uuid
        AND "status" = 'PROCESSING'
        AND "leaseToken" = ${leaseToken}::uuid
        AND "leaseUntil" > NOW()
    `;
    return result === 1;
  }

  /**
   * This method requires the caller's transaction so the next workflow stage
   * can commit artifact READY and SignatureRequest COMPLETED atomically.
   */
  async commitReadyInTransaction(
    tx: Prisma.TransactionClient,
    artifactId: string,
    leaseToken: string,
    metadata: ReadyArtifactMetadata,
  ): Promise<boolean> {
    validateReadyMetadata(metadata);
    const result = await tx.$executeRaw`
      UPDATE "SignatureDocumentArtifact"
      SET
        "status" = 'READY',
        "normalizedPdfStorageKey" = ${metadata.normalizedPdfStorageKey},
        "normalizedPdfChecksumSha256" = ${metadata.normalizedPdfChecksumSha256},
        "storageKey" = ${metadata.storageKey},
        "fileName" = ${metadata.fileName},
        "mimeType" = ${metadata.mimeType},
        "fileSize" = ${metadata.fileSize},
        "pageCount" = ${metadata.pageCount},
        "finalChecksumSha256" = ${metadata.finalChecksumSha256},
        "finalizerVersion" = ${metadata.finalizerVersion},
        "readyAt" = NOW(),
        "leaseToken" = NULL,
        "leaseUntil" = NULL,
        "lastErrorCode" = NULL,
        "updatedAt" = NOW()
      WHERE "id" = ${artifactId}::uuid
        AND "status" = 'PROCESSING'
        AND "leaseToken" = ${leaseToken}::uuid
        AND "leaseUntil" > NOW()
    `;
    return result === 1;
  }
}

function validateReadyMetadata(metadata: ReadyArtifactMetadata): void {
  const sha256 = /^[a-f0-9]{64}$/;
  if (
    !metadata.storageKey.trim() ||
    !metadata.fileName.trim() ||
    !metadata.normalizedPdfStorageKey.trim() ||
    metadata.mimeType !== 'application/pdf' ||
    metadata.fileSize < 0n ||
    !Number.isInteger(metadata.pageCount) ||
    metadata.pageCount < 1 ||
    !sha256.test(metadata.normalizedPdfChecksumSha256) ||
    !sha256.test(metadata.finalChecksumSha256) ||
    !metadata.finalizerVersion.trim()
  ) {
    throw new Error('Ready artifact metadata is invalid.');
  }
}

function validateNormalizedPdfMetadata(
  storageKey: string,
  checksumSha256: string,
): void {
  if (
    !storageKey.trim() ||
    storageKey.startsWith('/') ||
    storageKey.includes('\\') ||
    storageKey.split('/').some((part) => !part || part === '.' || part === '..') ||
    !/^[a-f0-9]{64}$/.test(checksumSha256)
  ) {
    throw new Error('Normalized PDF metadata is invalid.');
  }
}

function sanitizeErrorCode(errorCode: string): string {
  return errorCode.replace(/[^A-Z0-9_.-]/gi, '_').slice(0, 120) || 'UNKNOWN';
}
