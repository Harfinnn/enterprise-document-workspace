import { Module } from '@nestjs/common';

import { DocumentsController } from './documents.controller.js';
import { DocumentsService } from './documents.service.js';
import { DocumentNormalizationModule } from './document-normalization.module.js';
import { TemporaryWorkingCopyCleanupService } from './temporary-working-copy-cleanup.service.js';

import { AuthorizationModule } from '../authorization/authorization.module.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { AuditModule } from '../audit/audit.module.js';

@Module({
  imports: [AuthorizationModule, AuditModule, DocumentNormalizationModule],
  controllers: [DocumentsController],
  providers: [
    DocumentsService,
    TemporaryWorkingCopyCleanupService,
    JwtAuthGuard,
    PermissionsGuard,
  ],
  exports: [DocumentsService, DocumentNormalizationModule],
})
export class DocumentsModule {}
