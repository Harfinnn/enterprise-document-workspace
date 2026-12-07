-- CreateEnum
CREATE TYPE "WorkingCopyStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'PUBLISHED', 'DISCARDED');

-- CreateTable
CREATE TABLE "WorkingCopy" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "sourceVersionId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "checksumSha256" TEXT NOT NULL,
    "status" "WorkingCopyStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkingCopy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WorkingCopy_storageKey_key" ON "WorkingCopy"("storageKey");

-- CreateIndex
CREATE INDEX "WorkingCopy_documentId_status_idx" ON "WorkingCopy"("documentId", "status");

-- CreateIndex
CREATE INDEX "WorkingCopy_sourceVersionId_idx" ON "WorkingCopy"("sourceVersionId");

-- CreateIndex
CREATE INDEX "WorkingCopy_createdById_status_idx" ON "WorkingCopy"("createdById", "status");

-- AddForeignKey
ALTER TABLE "WorkingCopy" ADD CONSTRAINT "WorkingCopy_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkingCopy" ADD CONSTRAINT "WorkingCopy_sourceVersionId_fkey" FOREIGN KEY ("sourceVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkingCopy" ADD CONSTRAINT "WorkingCopy_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
