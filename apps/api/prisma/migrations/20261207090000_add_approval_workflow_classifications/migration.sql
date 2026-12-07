-- AlterTable
-- Match the Prisma schema default without changing existing workflow rows.
ALTER TABLE "ApprovalWorkflow"
ALTER COLUMN "appliesToAllDocumentTypes" SET DEFAULT true;

-- CreateTable
CREATE TABLE "ApprovalWorkflowClassification" (
    "id" UUID NOT NULL,
    "workflowId" UUID NOT NULL,
    "classification" "DocumentClassification" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApprovalWorkflowClassification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalWorkflowClassification_classification_idx"
ON "ApprovalWorkflowClassification"("classification");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalWorkflowClassification_workflowId_classification_key"
ON "ApprovalWorkflowClassification"("workflowId", "classification");

-- AddForeignKey
ALTER TABLE "ApprovalWorkflowClassification"
ADD CONSTRAINT "ApprovalWorkflowClassification_workflowId_fkey"
FOREIGN KEY ("workflowId") REFERENCES "ApprovalWorkflow"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
