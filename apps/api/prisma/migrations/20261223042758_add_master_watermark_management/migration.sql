-- CreateTable
CREATE TABLE "watermark_templates" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "config" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "watermark_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "signature_watermark_snapshots" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "templateId" UUID NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "configSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signature_watermark_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "watermark_templates_isActive_isDefault_idx" ON "watermark_templates"("isActive", "isDefault");

-- CreateIndex
CREATE INDEX "watermark_templates_createdById_idx" ON "watermark_templates"("createdById");

-- CreateIndex
CREATE UNIQUE INDEX "signature_watermark_snapshots_signatureRequestId_key" ON "signature_watermark_snapshots"("signatureRequestId");

-- CreateIndex
CREATE INDEX "signature_watermark_snapshots_templateId_createdAt_idx" ON "signature_watermark_snapshots"("templateId", "createdAt");

-- AddForeignKey
ALTER TABLE "watermark_templates" ADD CONSTRAINT "watermark_templates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "watermark_templates" ADD CONSTRAINT "watermark_templates_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_watermark_snapshots" ADD CONSTRAINT "signature_watermark_snapshots_signatureRequestId_fkey" FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signature_watermark_snapshots" ADD CONSTRAINT "signature_watermark_snapshots_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "watermark_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Ensure only one default watermark template exists globally
CREATE UNIQUE INDEX "watermark_templates_single_default_key"
ON "watermark_templates" ("isDefault")
WHERE "isDefault" = true;