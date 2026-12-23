-- AlterTable
ALTER TABLE "SignatureWorkingCopyRevision" ADD COLUMN     "idempotencyKeyHash" VARCHAR(64),
ADD COLUMN     "requestPayloadSha256" VARCHAR(64);

-- CreateIndex
CREATE UNIQUE INDEX "SignatureWorkingCopyRevision_signatureWorkingCopyId_createdById_idempotencyKeyHash_key"
ON "SignatureWorkingCopyRevision"(
    "signatureWorkingCopyId",
    "createdById",
    "idempotencyKeyHash"
);