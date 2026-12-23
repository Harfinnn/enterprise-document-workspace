/*
  Warnings:

  - A unique constraint covering the columns `[id,userId]` on the table `SignatureProfile` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[signatureRequestId,stepOrder]` on the table `SignatureSigner` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "SignatureWorkingCopyStatus" AS ENUM ('OPEN', 'LOCKED');

-- CreateEnum
CREATE TYPE "SignatureSignerQrPlacementState" AS ENUM ('PENDING', 'PLACED', 'LOCKED');

-- DropForeignKey
ALTER TABLE "SignatureSigner" DROP CONSTRAINT "SignatureSigner_signatureProfileId_fkey";

-- AlterTable
ALTER TABLE "SignatureSigner" ADD COLUMN     "stepOrder" INTEGER;

-- Backfill existing signer order from proposed signer order
UPDATE "SignatureSigner" AS ss
SET "stepOrder" = ps."stepOrder"
FROM "SignatureRequestProposedSigner" AS ps
WHERE ps."signatureRequestId" = ss."signatureRequestId"
  AND ps."signerUserId" = ss."signerUserId";

-- CreateTable
CREATE TABLE "SignatureWorkingCopy" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "sourceVersionId" UUID NOT NULL,
    "currentRevision" INTEGER NOT NULL DEFAULT 0,
    "currentChecksum" TEXT,
    "status" "SignatureWorkingCopyStatus" NOT NULL DEFAULT 'OPEN',
    "lockedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureWorkingCopy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureWorkingCopyRevision" (
    "id" UUID NOT NULL,
    "signatureWorkingCopyId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "checksumSha256" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignatureWorkingCopyRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureSignerQrPlacement" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "signatureSignerId" UUID NOT NULL,
    "profileVerificationIdentifier" TEXT NOT NULL,
    "floatingObjectId" TEXT NOT NULL,
    "state" "SignatureSignerQrPlacementState" NOT NULL DEFAULT 'PENDING',
    "placedAtRevision" INTEGER,
    "placedAtChecksum" TEXT,
    "configuredById" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "placedAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),

    CONSTRAINT "SignatureSignerQrPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SignatureWorkingCopy_signatureRequestId_key" ON "SignatureWorkingCopy"("signatureRequestId");

-- CreateIndex
CREATE INDEX "SignatureWorkingCopy_sourceVersionId_idx" ON "SignatureWorkingCopy"("sourceVersionId");

-- CreateIndex
CREATE INDEX "SignatureWorkingCopy_status_idx" ON "SignatureWorkingCopy"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureWorkingCopyRevision_storageKey_key" ON "SignatureWorkingCopyRevision"("storageKey");

-- CreateIndex
CREATE INDEX "SignatureWorkingCopyRevision_createdById_createdAt_idx" ON "SignatureWorkingCopyRevision"("createdById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureWorkingCopyRevision_signatureWorkingCopyId_revisio_key" ON "SignatureWorkingCopyRevision"("signatureWorkingCopyId", "revision");

-- CreateIndex
CREATE INDEX "SignatureSignerQrPlacement_signatureRequestId_state_idx" ON "SignatureSignerQrPlacement"("signatureRequestId", "state");

-- CreateIndex
CREATE INDEX "SignatureSignerQrPlacement_configuredById_createdAt_idx" ON "SignatureSignerQrPlacement"("configuredById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureSignerQrPlacement_signatureRequestId_signatureSign_key" ON "SignatureSignerQrPlacement"("signatureRequestId", "signatureSignerId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureSignerQrPlacement_signatureRequestId_floatingObjec_key" ON "SignatureSignerQrPlacement"("signatureRequestId", "floatingObjectId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureProfile_id_userId_key" ON "SignatureProfile"("id", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureSigner_signatureRequestId_stepOrder_key" ON "SignatureSigner"("signatureRequestId", "stepOrder");

-- AddForeignKey
ALTER TABLE "SignatureWorkingCopy" ADD CONSTRAINT "SignatureWorkingCopy_signatureRequestId_fkey" FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureWorkingCopy" ADD CONSTRAINT "SignatureWorkingCopy_sourceVersionId_fkey" FOREIGN KEY ("sourceVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureWorkingCopyRevision" ADD CONSTRAINT "SignatureWorkingCopyRevision_signatureWorkingCopyId_fkey" FOREIGN KEY ("signatureWorkingCopyId") REFERENCES "SignatureWorkingCopy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureWorkingCopyRevision" ADD CONSTRAINT "SignatureWorkingCopyRevision_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSigner" ADD CONSTRAINT "SignatureSigner_signatureProfileId_signerUserId_fkey" FOREIGN KEY ("signatureProfileId", "signerUserId") REFERENCES "SignatureProfile"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSignerQrPlacement" ADD CONSTRAINT "SignatureSignerQrPlacement_signatureRequestId_signatureSig_fkey" FOREIGN KEY ("signatureRequestId", "signatureSignerId") REFERENCES "SignatureSigner"("signatureRequestId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSignerQrPlacement" ADD CONSTRAINT "SignatureSignerQrPlacement_configuredById_fkey" FOREIGN KEY ("configuredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSignerQrPlacement" ADD CONSTRAINT "SignatureSignerQrPlacement_signatureRequestId_fkey" FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
