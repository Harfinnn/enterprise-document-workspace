CREATE TYPE "DocumentSourceOrigin" AS ENUM ('EDITOR', 'EXTERNAL_UPLOAD');

ALTER TABLE "DocumentVersion"
ADD COLUMN "sourceOrigin" "DocumentSourceOrigin";
