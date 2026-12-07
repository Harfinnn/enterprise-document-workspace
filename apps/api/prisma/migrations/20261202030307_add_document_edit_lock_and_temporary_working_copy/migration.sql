-- CreateTable
CREATE TABLE "DocumentEditLock" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "lockToken" TEXT NOT NULL,
    "lastHeartbeatAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentEditLock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TemporaryWorkingCopy" (
    "id" UUID NOT NULL,
    "documentId" UUID NOT NULL,
    "sourceVersionId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "originalFileName" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "checksumSha256" TEXT NOT NULL,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TemporaryWorkingCopy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentEditLock_documentId_key" ON "DocumentEditLock"("documentId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentEditLock_lockToken_key" ON "DocumentEditLock"("lockToken");

-- CreateIndex
CREATE INDEX "DocumentEditLock_userId_idx" ON "DocumentEditLock"("userId");

-- CreateIndex
CREATE INDEX "DocumentEditLock_expiresAt_idx" ON "DocumentEditLock"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "TemporaryWorkingCopy_storageKey_key" ON "TemporaryWorkingCopy"("storageKey");

-- CreateIndex
CREATE INDEX "TemporaryWorkingCopy_documentId_createdById_idx" ON "TemporaryWorkingCopy"("documentId", "createdById");

-- CreateIndex
CREATE INDEX "TemporaryWorkingCopy_sourceVersionId_idx" ON "TemporaryWorkingCopy"("sourceVersionId");

-- CreateIndex
CREATE INDEX "TemporaryWorkingCopy_createdById_idx" ON "TemporaryWorkingCopy"("createdById");

-- CreateIndex
CREATE INDEX "TemporaryWorkingCopy_expiresAt_idx" ON "TemporaryWorkingCopy"("expiresAt");

-- AddForeignKey
ALTER TABLE "DocumentEditLock" ADD CONSTRAINT "DocumentEditLock_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentEditLock" ADD CONSTRAINT "DocumentEditLock_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TemporaryWorkingCopy" ADD CONSTRAINT "TemporaryWorkingCopy_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TemporaryWorkingCopy" ADD CONSTRAINT "TemporaryWorkingCopy_sourceVersionId_fkey" FOREIGN KEY ("sourceVersionId") REFERENCES "DocumentVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TemporaryWorkingCopy" ADD CONSTRAINT "TemporaryWorkingCopy_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
