
import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { DocumentNormalizationModule } from '../documents/document-normalization.module.js';

import { SignatureProfileController } from './signature-profile.controller.js';
import { PublicSignatureVerificationController } from './public-signature-verification.controller.js';
import { SignatureProfileService } from './signature-profile.service.js';

import { SignatureRequestController } from './signature-request.controller.js';
import { SignatureRequestService } from './signature-request.service.js';

import { SignatureFinalizationModule } from '../signature-finalization/signature-finalization.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { TransactionalOutboxModule } from '../signature-finalization/transactional-outbox.module.js';

import { PublicDocumentVerificationController } from './public-document-verification.controller.js';
import { PublicDocumentVerificationService } from './public-document-verification.service.js';

import { SignatureDocumentArtifactController } from './signature-document-artifact.controller.js';
import { SignatureDocumentArtifactService } from './signature-document-artifact.service.js';

import { SignatureQrDocxVerifierModule } from './signature-qr-docx-verifier.module.js';
import { ArtifactStorageModule } from '../signature-finalization/artifact-storage.module.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { AuthModule } from '../auth/auth.module.js';

import { SignatureWorkingCopyModule } from '../signature-working-copy/signature-working-copy.module.js';
import { SignatureSignerQrPlacementService } from './signature-signer-qr-placement.service.js';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    DocumentsModule,
    DocumentNormalizationModule,
    NotificationsModule,
    AuthorizationModule,
    TransactionalOutboxModule,
    ArtifactStorageModule,
    AuthModule,
    SignatureFinalizationModule,
    SignatureQrDocxVerifierModule,
    SignatureWorkingCopyModule,
  ],
  controllers: [
    SignatureProfileController,
    PublicSignatureVerificationController,
    PublicDocumentVerificationController,
    SignatureDocumentArtifactController,
    SignatureRequestController,
  ],
  providers: [
    SignatureProfileService,
    SignatureRequestService,
    PublicDocumentVerificationService,
    SignatureDocumentArtifactService,
    SignatureSignerQrPlacementService,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [
    SignatureProfileService,
    SignatureRequestService,
  ],
})
export class SignatureModule {}
