-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "idempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Notification_idempotencyKey_key" ON "Notification"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Notification_recipientId_type_readAt_idx" ON "Notification"("recipientId", "type", "readAt");
