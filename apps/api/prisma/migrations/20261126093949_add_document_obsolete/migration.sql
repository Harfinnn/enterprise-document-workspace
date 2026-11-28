-- AlterEnum
ALTER TYPE "DocumentStatus" ADD VALUE 'OBSOLETE';

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "obsoleteAt" TIMESTAMP(3),
ADD COLUMN     "obsoleteReason" TEXT,
ADD COLUMN     "obsoletedById" UUID;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_obsoletedById_fkey" FOREIGN KEY ("obsoletedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
