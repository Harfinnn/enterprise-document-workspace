-- Kept separate from the other SignatureRequestStatus enum addition for
-- compatibility with older PostgreSQL migration behavior.
ALTER TYPE "SignatureRequestStatus" ADD VALUE 'FINALIZATION_FAILED';
