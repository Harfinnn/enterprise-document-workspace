-- Preserve the workflow identity on each approval request before making its
-- master-workflow reference nullable.
ALTER TABLE "ApprovalRequest"
ADD COLUMN "workflowName" TEXT,
ADD COLUMN "workflowVersion" INTEGER;

UPDATE "ApprovalRequest" AS request
SET
    "workflowName" = workflow."name",
    "workflowVersion" = workflow."version"
FROM "ApprovalWorkflow" AS workflow
WHERE request."workflowId" = workflow."id";

ALTER TABLE "ApprovalRequest"
ALTER COLUMN "workflowName" SET NOT NULL,
ALTER COLUMN "workflowVersion" SET NOT NULL;

ALTER TABLE "ApprovalRequest"
DROP CONSTRAINT "ApprovalRequest_workflowId_fkey";

ALTER TABLE "ApprovalRequest"
ALTER COLUMN "workflowId" DROP NOT NULL;

ALTER TABLE "ApprovalRequest"
ADD CONSTRAINT "ApprovalRequest_workflowId_fkey"
FOREIGN KEY ("workflowId") REFERENCES "ApprovalWorkflow"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
