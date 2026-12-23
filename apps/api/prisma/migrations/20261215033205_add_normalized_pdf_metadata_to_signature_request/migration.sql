/*
  Warnings:

  - A unique constraint covering the columns `[normalizedPdfStorageKey]` on the table `SignatureRequest` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "SignatureQrPlacementMode" AS ENUM ('AUTO', 'APPENDIX', 'MANUAL');

-- AlterTable
ALTER TABLE "SignatureRequest" ADD COLUMN     "normalizationConverterName" TEXT,
ADD COLUMN     "normalizationConverterVersion" TEXT,
ADD COLUMN     "normalizedAt" TIMESTAMP(3),
ADD COLUMN     "normalizedPdfChecksumSha256" TEXT,
ADD COLUMN     "normalizedPdfPageCount" INTEGER,
ADD COLUMN     "normalizedPdfPages" JSONB,
ADD COLUMN     "normalizedPdfStorageKey" TEXT;

-- CreateTable
CREATE TABLE "SignatureRequestQrPlacement" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "placementMode" "SignatureQrPlacementMode" NOT NULL DEFAULT 'APPENDIX',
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

    CONSTRAINT "SignatureRequestQrPlacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequestQrPlacement_signatureRequestId_key" ON "SignatureRequestQrPlacement"("signatureRequestId");

-- CreateIndex
CREATE INDEX "SignatureRequestQrPlacement_createdById_createdAt_idx" ON "SignatureRequestQrPlacement"("createdById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequest_normalizedPdfStorageKey_key" ON "SignatureRequest"("normalizedPdfStorageKey");

-- RenameForeignKey
ALTER TABLE "SignatureRequestSignerPlacement" RENAME CONSTRAINT "SignatureRequestSignerPlacement_signatureSignerId_signatureRequ" TO "SignatureRequestSignerPlacement_signatureRequestId_signatu_fkey";

-- AddForeignKey
ALTER TABLE "SignatureRequestQrPlacement" ADD CONSTRAINT "SignatureRequestQrPlacement_signatureRequestId_fkey" FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequestQrPlacement" ADD CONSTRAINT "SignatureRequestQrPlacement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "SignatureRequestSignerPlacement_signatureRequestId_placementMod" RENAME TO "SignatureRequestSignerPlacement_signatureRequestId_placemen_idx";

-- RenameIndex
ALTER INDEX "SignatureRequestSignerPlacement_signatureRequestId_signatureSig" RENAME TO "SignatureRequestSignerPlacement_signatureRequestId_signatur_key";

-- RenameIndex
ALTER INDEX "SignatureRequestSignerPlacement_signatureRequestId_visualOrder_" RENAME TO "SignatureRequestSignerPlacement_signatureRequestId_visualOr_key";
