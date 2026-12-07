-- DropForeignKey
ALTER TABLE "ApprovalRequest" DROP CONSTRAINT "ApprovalRequest_documentVersionId_fkey";

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "publishedVersionId" UUID,
ADD COLUMN     "workingCopyId" UUID,
ALTER COLUMN "documentVersionId" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "ApprovalRequest_workingCopyId_idx" ON "ApprovalRequest"("workingCopyId");

-- CreateIndex
CREATE INDEX "ApprovalRequest_publishedVersionId_idx" ON "ApprovalRequest"("publishedVersionId");

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_documentVersionId_fkey" FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_workingCopyId_fkey" FOREIGN KEY ("workingCopyId") REFERENCES "WorkingCopy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_publishedVersionId_fkey" FOREIGN KEY ("publishedVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
