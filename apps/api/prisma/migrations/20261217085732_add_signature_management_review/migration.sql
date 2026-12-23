-- CreateEnum
CREATE TYPE "SignatureManagementReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "SignatureRequestStatus" ADD VALUE 'PENDING_MANAGEMENT_REVIEW';

-- AlterTable
ALTER TABLE "SignatureRequest" ADD COLUMN     "managementReviewNote" TEXT,
ADD COLUMN     "managementReviewStatus" "SignatureManagementReviewStatus",
ADD COLUMN     "managementReviewedAt" TIMESTAMP(3),
ADD COLUMN     "managementReviewerId" UUID;

-- CreateIndex
CREATE INDEX "SignatureRequest_managementReviewerId_managementReviewStatu_idx" ON "SignatureRequest"("managementReviewerId", "managementReviewStatus", "status");

-- AddForeignKey
ALTER TABLE "SignatureRequest" ADD CONSTRAINT "SignatureRequest_managementReviewerId_fkey" FOREIGN KEY ("managementReviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
