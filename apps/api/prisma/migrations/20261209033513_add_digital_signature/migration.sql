-- CreateEnum
CREATE TYPE "SignatureRequestStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CORRECTION', 'APPROVED_FOR_SIGNATURE', 'IN_SIGNATURE', 'COMPLETED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SignatureSignerStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SignatureProfileStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "SignatureCorrectionType" AS ENUM ('REQUEST_UPDATED', 'DOCUMENT_REPLACED', 'SIGNER_ADDED', 'SIGNER_REMOVED', 'SIGNER_REPLACED', 'RETURNED_TO_REQUESTER', 'RESTARTED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'SIGNATURE_REQUEST_SUBMITTED';
ALTER TYPE "NotificationType" ADD VALUE 'SIGNATURE_REQUEST_RETURNED';
ALTER TYPE "NotificationType" ADD VALUE 'SIGNATURE_REQUEST_FORWARDED';
ALTER TYPE "NotificationType" ADD VALUE 'SIGNATURE_REQUEST_DECISION';
ALTER TYPE "NotificationType" ADD VALUE 'SIGNATURE_REQUEST_COMPLETED';
ALTER TYPE "NotificationType" ADD VALUE 'SIGNATURE_REQUEST_CANCELLED';
ALTER TYPE "NotificationType" ADD VALUE 'SIGNATURE_REQUEST_UPDATED';

-- CreateTable
CREATE TABLE "SignatureProfile" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "signatureStorageKey" TEXT NOT NULL,
    "signatureChecksum" TEXT NOT NULL,
    "status" "SignatureProfileStatus" NOT NULL DEFAULT 'ACTIVE',
    "confirmedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureRequest" (
    "id" UUID NOT NULL,
    "requestNumber" TEXT NOT NULL,
    "documentId" UUID NOT NULL,
    "documentVersionId" UUID NOT NULL,
    "requesterId" UUID NOT NULL,
    "reviewedById" UUID,
    "snapshotStorageKey" TEXT NOT NULL,
    "snapshotFileName" TEXT NOT NULL,
    "snapshotMimeType" TEXT NOT NULL,
    "snapshotFileSize" BIGINT NOT NULL,
    "snapshotChecksum" TEXT NOT NULL,
    "documentMajorVersion" INTEGER NOT NULL,
    "documentMinorVersion" INTEGER NOT NULL,
    "status" "SignatureRequestStatus" NOT NULL DEFAULT 'SUBMITTED',
    "requestNote" TEXT,
    "reviewNote" TEXT,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMP(3),
    "forwardedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "supersedesRequestId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureSigner" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "signerUserId" UUID NOT NULL,
    "signatureProfileId" UUID,
    "status" "SignatureSignerStatus" NOT NULL DEFAULT 'PENDING',
    "signatureSnapshotStorageKey" TEXT,
    "signatureSnapshotChecksum" TEXT,
    "decisionNote" TEXT,
    "actedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SignatureSigner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureCorrectionLog" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "correctionType" "SignatureCorrectionType" NOT NULL,
    "reason" TEXT NOT NULL,
    "beforeData" JSONB,
    "afterData" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignatureCorrectionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SignatureVerification" (
    "id" UUID NOT NULL,
    "signatureSignerId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "qrStorageKey" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignatureVerification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SignatureProfile_userId_key" ON "SignatureProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureProfile_signatureStorageKey_key" ON "SignatureProfile"("signatureStorageKey");

-- CreateIndex
CREATE INDEX "SignatureProfile_status_idx" ON "SignatureProfile"("status");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequest_requestNumber_key" ON "SignatureRequest"("requestNumber");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequest_snapshotStorageKey_key" ON "SignatureRequest"("snapshotStorageKey");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequest_supersedesRequestId_key" ON "SignatureRequest"("supersedesRequestId");

-- CreateIndex
CREATE INDEX "SignatureRequest_requesterId_status_idx" ON "SignatureRequest"("requesterId", "status");

-- CreateIndex
CREATE INDEX "SignatureRequest_status_submittedAt_idx" ON "SignatureRequest"("status", "submittedAt");

-- CreateIndex
CREATE INDEX "SignatureRequest_documentId_createdAt_idx" ON "SignatureRequest"("documentId", "createdAt");

-- CreateIndex
CREATE INDEX "SignatureRequest_documentVersionId_idx" ON "SignatureRequest"("documentVersionId");

-- CreateIndex
CREATE INDEX "SignatureRequest_reviewedById_idx" ON "SignatureRequest"("reviewedById");

-- CreateIndex
CREATE INDEX "SignatureRequest_supersedesRequestId_idx" ON "SignatureRequest"("supersedesRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureSigner_signatureSnapshotStorageKey_key" ON "SignatureSigner"("signatureSnapshotStorageKey");

-- CreateIndex
CREATE INDEX "SignatureSigner_signerUserId_status_idx" ON "SignatureSigner"("signerUserId", "status");

-- CreateIndex
CREATE INDEX "SignatureSigner_signatureRequestId_status_idx" ON "SignatureSigner"("signatureRequestId", "status");

-- CreateIndex
CREATE INDEX "SignatureSigner_signatureProfileId_idx" ON "SignatureSigner"("signatureProfileId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureSigner_signatureRequestId_signerUserId_key" ON "SignatureSigner"("signatureRequestId", "signerUserId");

-- CreateIndex
CREATE INDEX "SignatureCorrectionLog_signatureRequestId_createdAt_idx" ON "SignatureCorrectionLog"("signatureRequestId", "createdAt");

-- CreateIndex
CREATE INDEX "SignatureCorrectionLog_actorUserId_createdAt_idx" ON "SignatureCorrectionLog"("actorUserId", "createdAt");

-- CreateIndex
CREATE INDEX "SignatureCorrectionLog_correctionType_idx" ON "SignatureCorrectionLog"("correctionType");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureVerification_signatureSignerId_key" ON "SignatureVerification"("signatureSignerId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureVerification_tokenHash_key" ON "SignatureVerification"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureVerification_qrStorageKey_key" ON "SignatureVerification"("qrStorageKey");

-- CreateIndex
CREATE INDEX "SignatureVerification_issuedAt_idx" ON "SignatureVerification"("issuedAt");

-- AddForeignKey
ALTER TABLE "SignatureProfile" ADD CONSTRAINT "SignatureProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequest" ADD CONSTRAINT "SignatureRequest_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequest" ADD CONSTRAINT "SignatureRequest_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequest" ADD CONSTRAINT "SignatureRequest_requesterId_fkey" FOREIGN KEY ("requesterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequest" ADD CONSTRAINT "SignatureRequest_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequest" ADD CONSTRAINT "SignatureRequest_supersedesRequestId_fkey" FOREIGN KEY ("supersedesRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSigner" ADD CONSTRAINT "SignatureSigner_signatureRequestId_fkey" FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSigner" ADD CONSTRAINT "SignatureSigner_signerUserId_fkey" FOREIGN KEY ("signerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureSigner" ADD CONSTRAINT "SignatureSigner_signatureProfileId_fkey" FOREIGN KEY ("signatureProfileId") REFERENCES "SignatureProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureCorrectionLog" ADD CONSTRAINT "SignatureCorrectionLog_signatureRequestId_fkey" FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureCorrectionLog" ADD CONSTRAINT "SignatureCorrectionLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureVerification" ADD CONSTRAINT "SignatureVerification_signatureSignerId_fkey" FOREIGN KEY ("signatureSignerId") REFERENCES "SignatureSigner"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
