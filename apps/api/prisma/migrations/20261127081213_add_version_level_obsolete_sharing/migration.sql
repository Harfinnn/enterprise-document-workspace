-- AlterTable
ALTER TABLE "DocumentShare" ADD COLUMN     "documentVersionId" UUID;

-- AlterTable
ALTER TABLE "DocumentVersion" ADD COLUMN     "isObsolete" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "obsoleteAt" TIMESTAMP(3),
ADD COLUMN     "obsoleteReason" TEXT,
ADD COLUMN     "obsoletedById" UUID,
ADD COLUMN     "sharedToAllAt" TIMESTAMP(3),
ADD COLUMN     "sharedToAllById" UUID;

-- CreateIndex
CREATE INDEX "DocumentShare_documentVersionId_revokedAt_idx" ON "DocumentShare"("documentVersionId", "revokedAt");

-- AddForeignKey
ALTER TABLE "DocumentShare" ADD CONSTRAINT "DocumentShare_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_sharedToAllById_fkey" FOREIGN KEY ("sharedToAllById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentVersion" ADD CONSTRAINT "DocumentVersion_obsoletedById_fkey" FOREIGN KEY ("obsoletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
