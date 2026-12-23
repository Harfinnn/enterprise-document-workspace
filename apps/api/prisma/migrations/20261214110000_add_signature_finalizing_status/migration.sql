-- Add one value per migration to remain compatible with older PostgreSQL
-- versions that cannot use multiple newly-added enum values in one migration.
ALTER TYPE "SignatureRequestStatus" ADD VALUE 'FINALIZING';
