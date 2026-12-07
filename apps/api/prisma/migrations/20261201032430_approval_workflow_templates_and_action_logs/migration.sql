/*
  Warnings:

  - You are about to drop the column `documentTypeId` on the `ApprovalWorkflow` table. All the data in the column will be lost.
  - A unique constraint covering the columns `[name,version]` on the table `ApprovalWorkflow` will be added. If there are existing duplicate values, this will fail.

*/
-- CreateEnum
CREATE TYPE "ApprovalDecisionAction" AS ENUM ('APPROVE', 'REJECT', 'RETURN_TO_SUBMITTER', 'ROLLBACK_TO_PREVIOUS');

-- AlterEnum
ALTER TYPE "ApprovalRequestStatus" ADD VALUE 'RETURNED';

-- DropForeignKey
ALTER TABLE "ApprovalWorkflow" DROP CONSTRAINT "ApprovalWorkflow_documentTypeId_fkey";

-- DropIndex
DROP INDEX "ApprovalWorkflow_documentTypeId_version_key";

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "currentStepOrder" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "ApprovalWorkflow" DROP COLUMN "documentTypeId";

-- CreateTable
CREATE TABLE "ApprovalWorkflowDocumentType" (
    "id" UUID NOT NULL,
    "workflowId" UUID NOT NULL,
    "documentTypeId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalWorkflowDocumentType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalActionLog" (
    "id" UUID NOT NULL,
    "approvalRequestId" UUID NOT NULL,
    "actorUserId" UUID NOT NULL,
    "action" "ApprovalDecisionAction" NOT NULL,
    "comments" TEXT NOT NULL,
    "fromStepOrder" INTEGER,
    "targetStepOrder" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalActionLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalWorkflowDocumentType_documentTypeId_idx" ON "ApprovalWorkflowDocumentType"("documentTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalWorkflowDocumentType_workflowId_documentTypeId_key" ON "ApprovalWorkflowDocumentType"("workflowId", "documentTypeId");

-- CreateIndex
CREATE INDEX "ApprovalActionLog_approvalRequestId_createdAt_idx" ON "ApprovalActionLog"("approvalRequestId", "createdAt");

-- CreateIndex
CREATE INDEX "ApprovalActionLog_actorUserId_idx" ON "ApprovalActionLog"("actorUserId");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalWorkflow_name_version_key" ON "ApprovalWorkflow"("name", "version");

-- AddForeignKey
ALTER TABLE "ApprovalWorkflowDocumentType" ADD CONSTRAINT "ApprovalWorkflowDocumentType_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "ApprovalWorkflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalWorkflowDocumentType" ADD CONSTRAINT "ApprovalWorkflowDocumentType_documentTypeId_fkey" FOREIGN KEY ("documentTypeId") REFERENCES "DocumentType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalActionLog" ADD CONSTRAINT "ApprovalActionLog_approvalRequestId_fkey" FOREIGN KEY ("approvalRequestId") REFERENCES "ApprovalRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalActionLog" ADD CONSTRAINT "ApprovalActionLog_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
