-- AlterTable
ALTER TABLE "ApprovalStep" ADD COLUMN "assignedUserId" UUID;

-- CreateIndex
CREATE INDEX "ApprovalStep_assignedUserId_idx" ON "ApprovalStep"("assignedUserId");

-- AddForeignKey
ALTER TABLE "ApprovalStep" ADD CONSTRAINT "ApprovalStep_assignedUserId_fkey" FOREIGN KEY ("assignedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
