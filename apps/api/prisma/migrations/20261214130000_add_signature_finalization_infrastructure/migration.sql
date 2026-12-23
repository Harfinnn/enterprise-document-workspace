CREATE TYPE "TransactionalOutboxStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'PROCESSED',
    'FAILED'
);

ALTER TABLE "SignatureDocumentArtifact"
ADD COLUMN "leaseToken" UUID;

CREATE UNIQUE INDEX "SignatureDocumentArtifact_leaseToken_key"
ON "SignatureDocumentArtifact"("leaseToken");

ALTER TABLE "SignatureDocumentArtifact"
ADD CONSTRAINT "SignatureDocumentArtifact_processing_lease_check"
CHECK (
    "status" <> 'PROCESSING'
    OR ("leaseUntil" IS NOT NULL AND "leaseToken" IS NOT NULL)
);

CREATE TABLE "TransactionalOutboxEvent" (
    "id" UUID NOT NULL,
    "eventType" TEXT NOT NULL,
    "aggregateId" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "TransactionalOutboxStatus" NOT NULL DEFAULT 'PENDING',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockToken" UUID,
    "processedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TransactionalOutboxEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TransactionalOutboxEvent_attemptCount_check"
        CHECK ("attemptCount" >= 0),
    CONSTRAINT "TransactionalOutboxEvent_state_fields_check" CHECK (
        (
            "status" = 'PROCESSING'
            AND "lockedAt" IS NOT NULL
            AND "lockToken" IS NOT NULL
            AND "processedAt" IS NULL
        )
        OR (
            "status" = 'PROCESSED'
            AND "lockedAt" IS NULL
            AND "lockToken" IS NULL
            AND "processedAt" IS NOT NULL
        )
        OR (
            "status" IN ('PENDING', 'FAILED')
            AND "lockedAt" IS NULL
            AND "lockToken" IS NULL
            AND "processedAt" IS NULL
        )
    )
);

CREATE UNIQUE INDEX "TransactionalOutboxEvent_idempotencyKey_key"
ON "TransactionalOutboxEvent"("idempotencyKey");

CREATE INDEX "TransactionalOutboxEvent_status_availableAt_createdAt_idx"
ON "TransactionalOutboxEvent"("status", "availableAt", "createdAt");

CREATE INDEX "TransactionalOutboxEvent_status_lockedAt_idx"
ON "TransactionalOutboxEvent"("status", "lockedAt");

CREATE INDEX "TransactionalOutboxEvent_eventType_aggregateId_status_idx"
ON "TransactionalOutboxEvent"("eventType", "aggregateId", "status");

-- Add leaseToken to the READY immutability guard introduced in the foundation
-- migration. Revocation time and updatedAt remain the only mutable fields.
CREATE OR REPLACE FUNCTION "protect_ready_signature_document_artifact"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD."status" = 'READY' AND (
        NEW."id" IS DISTINCT FROM OLD."id"
        OR NEW."signatureRequestId" IS DISTINCT FROM OLD."signatureRequestId"
        OR NEW."status" IS DISTINCT FROM OLD."status"
        OR NEW."idempotencyKey" IS DISTINCT FROM OLD."idempotencyKey"
        OR NEW."sourceChecksumSha256" IS DISTINCT FROM OLD."sourceChecksumSha256"
        OR NEW."normalizedPdfChecksumSha256" IS DISTINCT FROM OLD."normalizedPdfChecksumSha256"
        OR NEW."signerManifest" IS DISTINCT FROM OLD."signerManifest"
        OR NEW."placementManifest" IS DISTINCT FROM OLD."placementManifest"
        OR NEW."storageKey" IS DISTINCT FROM OLD."storageKey"
        OR NEW."fileName" IS DISTINCT FROM OLD."fileName"
        OR NEW."mimeType" IS DISTINCT FROM OLD."mimeType"
        OR NEW."fileSize" IS DISTINCT FROM OLD."fileSize"
        OR NEW."pageCount" IS DISTINCT FROM OLD."pageCount"
        OR NEW."finalChecksumSha256" IS DISTINCT FROM OLD."finalChecksumSha256"
        OR NEW."publicVerificationIdentifier" IS DISTINCT FROM OLD."publicVerificationIdentifier"
        OR NEW."finalizerVersion" IS DISTINCT FROM OLD."finalizerVersion"
        OR NEW."attemptCount" IS DISTINCT FROM OLD."attemptCount"
        OR NEW."lastAttemptAt" IS DISTINCT FROM OLD."lastAttemptAt"
        OR NEW."leaseUntil" IS DISTINCT FROM OLD."leaseUntil"
        OR NEW."leaseToken" IS DISTINCT FROM OLD."leaseToken"
        OR NEW."lastErrorCode" IS DISTINCT FROM OLD."lastErrorCode"
        OR NEW."readyAt" IS DISTINCT FROM OLD."readyAt"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    ) THEN
        RAISE EXCEPTION 'READY SignatureDocumentArtifact metadata is immutable';
    END IF;

    RETURN NEW;
END;
$$;
