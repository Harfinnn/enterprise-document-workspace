CREATE TYPE "DocumentVersionAudienceScope" AS ENUM (
  'ALL_USERS',
  'ROLE_SET',
  'DEPARTMENT_ROLE_SET'
);

CREATE TABLE "DocumentVersionAudienceGrant" (
  "id" UUID NOT NULL,
  "documentVersionId" UUID NOT NULL,
  "sharedByUserId" UUID,
  "scope" "DocumentVersionAudienceScope" NOT NULL,
  "departmentId" UUID,
  "isLegacy" BOOLEAN NOT NULL DEFAULT FALSE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revokedAt" TIMESTAMP(3),
  CONSTRAINT "DocumentVersionAudienceGrant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DocumentVersionAudienceRole" (
  "audienceGrantId" UUID NOT NULL,
  "roleId" UUID NOT NULL,
  CONSTRAINT "DocumentVersionAudienceRole_pkey" PRIMARY KEY ("audienceGrantId", "roleId")
);

CREATE INDEX "DocumentVersionAudienceGrant_documentVersionId_revokedAt_idx"
  ON "DocumentVersionAudienceGrant"("documentVersionId", "revokedAt");
CREATE INDEX "DocumentVersionAudienceGrant_sharedByUserId_revokedAt_idx"
  ON "DocumentVersionAudienceGrant"("sharedByUserId", "revokedAt");
CREATE INDEX "DocumentVersionAudienceGrant_departmentId_revokedAt_idx"
  ON "DocumentVersionAudienceGrant"("departmentId", "revokedAt");
CREATE INDEX "DocumentVersionAudienceRole_roleId_audienceGrantId_idx"
  ON "DocumentVersionAudienceRole"("roleId", "audienceGrantId");

ALTER TABLE "DocumentVersionAudienceGrant"
  ADD CONSTRAINT "DocumentVersionAudienceGrant_documentVersionId_fkey"
  FOREIGN KEY ("documentVersionId") REFERENCES "DocumentVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentVersionAudienceGrant"
  ADD CONSTRAINT "DocumentVersionAudienceGrant_sharedByUserId_fkey"
  FOREIGN KEY ("sharedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "DocumentVersionAudienceGrant"
  ADD CONSTRAINT "DocumentVersionAudienceGrant_departmentId_fkey"
  FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DocumentVersionAudienceRole"
  ADD CONSTRAINT "DocumentVersionAudienceRole_audienceGrantId_fkey"
  FOREIGN KEY ("audienceGrantId") REFERENCES "DocumentVersionAudienceGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DocumentVersionAudienceRole"
  ADD CONSTRAINT "DocumentVersionAudienceRole_roleId_fkey"
  FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve legacy version-level global sharing. Document.sharedToAllAt is untouched.
INSERT INTO "DocumentVersionAudienceGrant"
  ("id", "documentVersionId", "sharedByUserId", "scope", "isLegacy", "createdAt")
SELECT gen_random_uuid(), "id", "sharedToAllById", 'ALL_USERS', TRUE, "sharedToAllAt"
FROM "DocumentVersion"
WHERE "sharedToAllAt" IS NOT NULL;
