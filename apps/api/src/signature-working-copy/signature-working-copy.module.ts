import { Module, forwardRef } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { SignatureQrDocxVerifierModule } from '../signature/signature-qr-docx-verifier.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { SignatureModule } from '../signature/signature.module.js';
import { DocxCompletionWatermarkService } from './docx-completion-watermark.service.js';

import { SigningWorkingCopyStorageModule } from './signing-working-copy-storage.module.js';
import { SigningWorkingCopyService } from './signing-working-copy.service.js';
import { SigningWorkingCopyController } from './signing-working-copy.controller.js';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    DocumentsModule,
    SignatureQrDocxVerifierModule,
    SigningWorkingCopyStorageModule,
    AuthModule,
    AuthorizationModule,
    forwardRef(() => SignatureModule),
  ],
  controllers: [
    SigningWorkingCopyController,
  ],
  providers: [
    SigningWorkingCopyService,
    DocxCompletionWatermarkService
  ],
  exports: [
    SigningWorkingCopyService,
  ],
})
export class SignatureWorkingCopyModule {}