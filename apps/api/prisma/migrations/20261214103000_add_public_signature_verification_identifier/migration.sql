ALTER TABLE "SignatureProfile"
ADD COLUMN "publicVerificationIdentifier" TEXT;

UPDATE "SignatureProfile"
SET "publicVerificationIdentifier" = gen_random_uuid()::TEXT
WHERE "publicVerificationIdentifier" IS NULL;

ALTER TABLE "SignatureProfile"
ALTER COLUMN "publicVerificationIdentifier" SET NOT NULL;

CREATE UNIQUE INDEX "SignatureProfile_publicVerificationIdentifier_key"
ON "SignatureProfile"("publicVerificationIdentifier");
