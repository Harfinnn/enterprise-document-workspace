/*
  Warnings:

  - A unique constraint covering the columns `[signatureWorkingCopyId,idempotencyKeyHash]` on the table `SignatureWorkingCopyRevision` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "SignatureWorkingCopyRevision_signatureWorkingCopyId_createdById";

-- CreateIndex
CREATE UNIQUE INDEX "SignatureWorkingCopyRevision_signatureWorkingCopyId_idempot_key" ON "SignatureWorkingCopyRevision"("signatureWorkingCopyId", "idempotencyKeyHash");
