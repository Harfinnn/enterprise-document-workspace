CREATE TYPE "SignaturePlacementMode" AS ENUM ('OVERLAY', 'APPENDIX');

CREATE TYPE "SignatureDocumentArtifactStatus" AS ENUM ('QUEUED', 'PROCESSING', 'READY', 'FAILED');

-- Compound target key lets the placement foreign key guarantee that its
-- signer belongs to the same request recorded on the placement.
CREATE UNIQUE INDEX "SignatureSigner_signatureRequestId_id_key"
ON "SignatureSigner"("signatureRequestId", "id");

CREATE TABLE "SignatureRequestSignerPlacement" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "signatureSignerId" UUID NOT NULL,
    "placementMode" "SignaturePlacementMode" NOT NULL,
    "visualOrder" INTEGER NOT NULL,
    "pageIndex" INTEGER,
    "x" DECIMAL(12,4),
    "y" DECIMAL(12,4),
    "width" DECIMAL(12,4),
    "height" DECIMAL(12,4),
    "pageWidth" DECIMAL(12,4),
    "pageHeight" DECIMAL(12,4),
    "pageRotation" INTEGER,
    "cropBox" JSONB,
    "sourceSnapshotChecksum" TEXT NOT NULL,
    "coordinateVersion" INTEGER NOT NULL DEFAULT 1,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureRequestSignerPlacement_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SignatureRequestSignerPlacement_visualOrder_check" CHECK ("visualOrder" > 0),
    CONSTRAINT "SignatureRequestSignerPlacement_coordinateVersion_check" CHECK ("coordinateVersion" > 0),
    CONSTRAINT "SignatureRequestSignerPlacement_sourceSnapshotChecksum_check"
        CHECK ("sourceSnapshotChecksum" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "SignatureRequestSignerPlacement_geometry_check" CHECK (
        (
            "placementMode" = 'OVERLAY'
            AND "pageIndex" IS NOT NULL AND "pageIndex" >= 0
            AND "x" IS NOT NULL AND "x" >= 0
            AND "y" IS NOT NULL AND "y" >= 0
            AND "width" IS NOT NULL AND "width" > 0
            AND "height" IS NOT NULL AND "height" > 0
            AND "pageWidth" IS NOT NULL AND "pageWidth" > 0
            AND "pageHeight" IS NOT NULL AND "pageHeight" > 0
            AND "pageRotation" IS NOT NULL
            AND "pageRotation" IN (0, 90, 180, 270)
            AND "x" + "width" <= "pageWidth"
            AND "y" + "height" <= "pageHeight"
        )
        OR
        (
            "placementMode" = 'APPENDIX'
            AND "pageIndex" IS NULL
            AND "x" IS NULL AND "y" IS NULL
            AND "width" IS NULL AND "height" IS NULL
            AND "pageWidth" IS NULL AND "pageHeight" IS NULL
            AND "pageRotation" IS NULL AND "cropBox" IS NULL
        )
    )
);

CREATE UNIQUE INDEX "SignatureRequestSignerPlacement_signatureRequestId_signatureSignerId_key"
ON "SignatureRequestSignerPlacement"("signatureRequestId", "signatureSignerId");

CREATE UNIQUE INDEX "SignatureRequestSignerPlacement_signatureRequestId_visualOrder_key"
ON "SignatureRequestSignerPlacement"("signatureRequestId", "visualOrder");

CREATE INDEX "SignatureRequestSignerPlacement_signatureRequestId_placementMode_idx"
ON "SignatureRequestSignerPlacement"("signatureRequestId", "placementMode");

CREATE INDEX "SignatureRequestSignerPlacement_createdById_createdAt_idx"
ON "SignatureRequestSignerPlacement"("createdById", "createdAt");

CREATE TABLE "SignatureDocumentArtifact" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "status" "SignatureDocumentArtifactStatus" NOT NULL DEFAULT 'QUEUED',
    "idempotencyKey" TEXT NOT NULL,
    "sourceChecksumSha256" TEXT NOT NULL,
    "normalizedPdfChecksumSha256" TEXT,
    "signerManifest" JSONB NOT NULL,
    "placementManifest" JSONB NOT NULL,
    "storageKey" TEXT,
    "fileName" TEXT,
    "mimeType" TEXT,
    "fileSize" BIGINT,
    "pageCount" INTEGER,
    "finalChecksumSha256" TEXT,
    "publicVerificationIdentifier" TEXT NOT NULL,
    "finalizerVersion" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "leaseUntil" TIMESTAMP(3),
    "lastErrorCode" TEXT,
    "readyAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureDocumentArtifact_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SignatureDocumentArtifact_attemptCount_check" CHECK ("attemptCount" >= 0),
    CONSTRAINT "SignatureDocumentArtifact_fileSize_check" CHECK ("fileSize" IS NULL OR "fileSize" >= 0),
    CONSTRAINT "SignatureDocumentArtifact_pageCount_check" CHECK ("pageCount" IS NULL OR "pageCount" > 0),
    CONSTRAINT "SignatureDocumentArtifact_sourceChecksumSha256_check"
        CHECK ("sourceChecksumSha256" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "SignatureDocumentArtifact_normalizedChecksum_check"
        CHECK ("normalizedPdfChecksumSha256" IS NULL OR "normalizedPdfChecksumSha256" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "SignatureDocumentArtifact_finalChecksumSha256_check"
        CHECK ("finalChecksumSha256" IS NULL OR "finalChecksumSha256" ~ '^[a-f0-9]{64}$'),
    CONSTRAINT "SignatureDocumentArtifact_publicVerificationIdentifier_nonblank_check"
        CHECK ("publicVerificationIdentifier" ~ '[^[:space:]]'),
    CONSTRAINT "SignatureDocumentArtifact_ready_fields_check" CHECK (
        "status" <> 'READY'
        OR (
            "storageKey" IS NOT NULL
            AND "storageKey" ~ '[^[:space:]]'
            AND "fileName" IS NOT NULL
            AND "fileName" ~ '[^[:space:]]'
            AND "mimeType" IS NOT NULL
            AND "mimeType" = 'application/pdf'
            AND "fileSize" IS NOT NULL
            AND "pageCount" IS NOT NULL
            AND "normalizedPdfChecksumSha256" IS NOT NULL
            AND "finalChecksumSha256" IS NOT NULL
            AND "finalizerVersion" IS NOT NULL
            AND "finalizerVersion" ~ '[^[:space:]]'
            AND "readyAt" IS NOT NULL
        )
    )
);

CREATE UNIQUE INDEX "SignatureDocumentArtifact_signatureRequestId_key"
ON "SignatureDocumentArtifact"("signatureRequestId");

CREATE UNIQUE INDEX "SignatureDocumentArtifact_idempotencyKey_key"
ON "SignatureDocumentArtifact"("idempotencyKey");

CREATE UNIQUE INDEX "SignatureDocumentArtifact_storageKey_key"
ON "SignatureDocumentArtifact"("storageKey");

CREATE UNIQUE INDEX "SignatureDocumentArtifact_publicVerificationIdentifier_key"
ON "SignatureDocumentArtifact"("publicVerificationIdentifier");

CREATE INDEX "SignatureDocumentArtifact_status_leaseUntil_idx"
ON "SignatureDocumentArtifact"("status", "leaseUntil");

CREATE INDEX "SignatureDocumentArtifact_status_lastAttemptAt_idx"
ON "SignatureDocumentArtifact"("status", "lastAttemptAt");

CREATE INDEX "SignatureDocumentArtifact_revokedAt_idx"
ON "SignatureDocumentArtifact"("revokedAt");

-- Prisma cannot express state-dependent immutability. Once READY, permit only
-- the administrative revocation timestamp and updatedAt to change.
CREATE FUNCTION "protect_ready_signature_document_artifact"()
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
        OR NEW."lastErrorCode" IS DISTINCT FROM OLD."lastErrorCode"
        OR NEW."readyAt" IS DISTINCT FROM OLD."readyAt"
        OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    ) THEN
        RAISE EXCEPTION 'READY SignatureDocumentArtifact metadata is immutable';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER "SignatureDocumentArtifact_ready_immutable"
BEFORE UPDATE ON "SignatureDocumentArtifact"
FOR EACH ROW
EXECUTE FUNCTION "protect_ready_signature_document_artifact"();

-- READY artifacts are immutable records of finalized documents and must not
-- be deleted. Revocation is represented by revokedAt instead.
CREATE FUNCTION "prevent_ready_signature_document_artifact_delete"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD."status" = 'READY' THEN
        RAISE EXCEPTION 'READY SignatureDocumentArtifact cannot be deleted';
    END IF;

    RETURN OLD;
END;
$$;

CREATE TRIGGER "SignatureDocumentArtifact_ready_no_delete"
BEFORE DELETE ON "SignatureDocumentArtifact"
FOR EACH ROW
EXECUTE FUNCTION "prevent_ready_signature_document_artifact_delete"();

ALTER TABLE "SignatureRequestSignerPlacement"
ADD CONSTRAINT "SignatureRequestSignerPlacement_signatureRequestId_fkey"
FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SignatureRequestSignerPlacement"
ADD CONSTRAINT "SignatureRequestSignerPlacement_signatureSignerId_signatureRequestId_fkey"
FOREIGN KEY ("signatureRequestId", "signatureSignerId")
REFERENCES "SignatureSigner"("signatureRequestId", "id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SignatureRequestSignerPlacement"
ADD CONSTRAINT "SignatureRequestSignerPlacement_createdById_fkey"
FOREIGN KEY ("createdById") REFERENCES "User"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SignatureDocumentArtifact"
ADD CONSTRAINT "SignatureDocumentArtifact_signatureRequestId_fkey"
FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
