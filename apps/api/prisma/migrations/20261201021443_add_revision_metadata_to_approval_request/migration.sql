-- CreateEnum
CREATE TYPE "RevisionType" AS ENUM ('MAJOR', 'MINOR');

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN     "changeNotes" TEXT,
ADD COLUMN     "documentDate" DATE,
ADD COLUMN     "expiredAt" DATE,
ADD COLUMN     "revisionType" "RevisionType";
