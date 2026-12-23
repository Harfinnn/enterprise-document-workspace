-- CreateTable
CREATE TABLE "SignatureRequestProposedSigner" (
    "id" UUID NOT NULL,
    "signatureRequestId" UUID NOT NULL,
    "signerUserId" UUID NOT NULL,
    "stepOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignatureRequestProposedSigner_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SignatureRequestProposedSigner_signerUserId_idx" ON "SignatureRequestProposedSigner"("signerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequestProposedSigner_signatureRequestId_signerUse_key" ON "SignatureRequestProposedSigner"("signatureRequestId", "signerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "SignatureRequestProposedSigner_signatureRequestId_stepOrder_key" ON "SignatureRequestProposedSigner"("signatureRequestId", "stepOrder");

-- AddForeignKey
ALTER TABLE "SignatureRequestProposedSigner" ADD CONSTRAINT "SignatureRequestProposedSigner_signatureRequestId_fkey" FOREIGN KEY ("signatureRequestId") REFERENCES "SignatureRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SignatureRequestProposedSigner" ADD CONSTRAINT "SignatureRequestProposedSigner_signerUserId_fkey" FOREIGN KEY ("signerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
