-- AlterTable
ALTER TABLE "ApprovalStepInstance" ADD COLUMN     "departmentScope" "WorkflowDepartmentScope" NOT NULL DEFAULT 'DOCUMENT_DEPARTMENT',
ADD COLUMN     "specificDepartmentId" UUID;

-- CreateIndex
CREATE INDEX "ApprovalStepInstance_specificDepartmentId_idx" ON "ApprovalStepInstance"("specificDepartmentId");

-- AddForeignKey
ALTER TABLE "ApprovalStepInstance" ADD CONSTRAINT "ApprovalStepInstance_specificDepartmentId_fkey" FOREIGN KEY ("specificDepartmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
