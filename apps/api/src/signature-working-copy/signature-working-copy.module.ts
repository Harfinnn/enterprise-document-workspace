import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { SignatureQrDocxVerifierModule } from '../signature/signature-qr-docx-verifier.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { SignatureModule } from '../signature/signature.module.js';
import { DocxCompletionWatermarkService } from './docx-completion-watermark.service.js';
import {
  OPENDOC_DOCX_TO_PDF_CONVERTER,
  OpenDocDocxToPdfConverter,
} from './opendoc-docx.converter.js';
import {
  PDF_PAGE_RASTERIZER,
  PdfWatermarkFlattenerService,
  PopplerPdfPageRasterizer,
} from './pdf-watermark-flattener.service.js';

import { SigningWorkingCopyStorageModule } from './signing-working-copy-storage.module.js';
import { SigningWorkingCopyService } from './signing-working-copy.service.js';
import { SigningWorkingCopyController } from './signing-working-copy.controller.js';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    AuditModule,
    DocumentsModule,
    SignatureQrDocxVerifierModule,
    SigningWorkingCopyStorageModule,
    AuthModule,
    AuthorizationModule,
    NotificationsModule,
    forwardRef(() => SignatureModule),
  ],
  controllers: [
    SigningWorkingCopyController,
  ],
  providers: [
    SigningWorkingCopyService,
    DocxCompletionWatermarkService,
    OpenDocDocxToPdfConverter,
    {
      provide: OPENDOC_DOCX_TO_PDF_CONVERTER,
      useExisting: OpenDocDocxToPdfConverter,
    },
    PopplerPdfPageRasterizer,
    { provide: PDF_PAGE_RASTERIZER, useExisting: PopplerPdfPageRasterizer },
    PdfWatermarkFlattenerService,
  ],
  exports: [
    SigningWorkingCopyService,
    PdfWatermarkFlattenerService,
  ],
})
export class SignatureWorkingCopyModule {}