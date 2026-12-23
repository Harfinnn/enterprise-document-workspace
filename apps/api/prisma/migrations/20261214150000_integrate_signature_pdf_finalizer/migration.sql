ALTER TABLE "SignatureDocumentArtifact"
ADD COLUMN "normalizedPdfStorageKey" TEXT;

CREATE UNIQUE INDEX "SignatureDocumentArtifact_normalizedPdfStorageKey_key"
ON "SignatureDocumentArtifact"("normalizedPdfStorageKey");

ALTER TABLE "SignatureDocumentArtifact"
DROP CONSTRAINT "SignatureDocumentArtifact_ready_fields_check";

ALTER TABLE "SignatureDocumentArtifact"
ADD CONSTRAINT "SignatureDocumentArtifact_ready_fields_check" CHECK (
    "status" <> 'READY'
    OR (
        "normalizedPdfStorageKey" IS NOT NULL
        AND "normalizedPdfStorageKey" ~ '[^[:space:]]'
        AND "storageKey" IS NOT NULL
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
);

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
        OR NEW."normalizedPdfStorageKey" IS DISTINCT FROM OLD."normalizedPdfStorageKey"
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


-- Legacy in-signature requests have no stored placement rows. Give those
-- signers explicit APPENDIX placements in stable signer-ID order.
WITH missing_placements AS (
    SELECT
        request."id" AS "signatureRequestId",
        signer."id" AS "signatureSignerId",
        request."snapshotChecksum" AS "sourceSnapshotChecksum",
        COALESCE(request."reviewedById", request."requesterId") AS "createdById",
        COALESCE(existing."maxVisualOrder", 0)
            + ROW_NUMBER() OVER (
                PARTITION BY request."id"
                ORDER BY signer."signerUserId" ASC, signer."id" ASC
            ) AS "visualOrder"
    FROM "SignatureRequest" AS request
    JOIN "SignatureSigner" AS signer
        ON signer."signatureRequestId" = request."id"
    LEFT JOIN LATERAL (
        SELECT MAX(placement."visualOrder") AS "maxVisualOrder"
        FROM "SignatureRequestSignerPlacement" AS placement
        WHERE placement."signatureRequestId" = request."id"
    ) AS existing ON TRUE
    WHERE request."status" = 'IN_SIGNATURE'
      AND signer."status" IN ('PENDING', 'APPROVED')
      AND NOT EXISTS (
          SELECT 1
          FROM "SignatureRequestSignerPlacement" AS placement
          WHERE placement."signatureRequestId" = request."id"
            AND placement."signatureSignerId" = signer."id"
      )
)
INSERT INTO "SignatureRequestSignerPlacement" (
    "id",
    "signatureRequestId",
    "signatureSignerId",
    "placementMode",
    "visualOrder",
    "sourceSnapshotChecksum",
    "coordinateVersion",
    "createdById",
    "updatedAt"
)
SELECT
    gen_random_uuid(),
    "signatureRequestId",
    "signatureSignerId",
    'APPENDIX',
    "visualOrder",
    "sourceSnapshotChecksum",
    1,
    "createdById",
    CURRENT_TIMESTAMP
FROM missing_placements;

-- The artifact manifests and source checksum are the immutable inputs to the
-- worker. They must never be silently replaced by a retry or later edit.
CREATE OR REPLACE FUNCTION "protect_signature_document_artifact_manifest"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW."signatureRequestId" IS DISTINCT FROM OLD."signatureRequestId"
        OR NEW."sourceChecksumSha256" IS DISTINCT FROM OLD."sourceChecksumSha256"
        OR NEW."signerManifest" IS DISTINCT FROM OLD."signerManifest"
        OR NEW."placementManifest" IS DISTINCT FROM OLD."placementManifest"
    THEN
        RAISE EXCEPTION 'SignatureDocumentArtifact input manifest is immutable';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER "SignatureDocumentArtifact_manifest_immutable"
BEFORE UPDATE ON "SignatureDocumentArtifact"
FOR EACH ROW
EXECUTE FUNCTION "protect_signature_document_artifact_manifest"();
