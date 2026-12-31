import { Module } from '@nestjs/common';

import { ApprovalsController } from './approvals.controller.js';
import { ApprovalsService } from './approvals.service.js';
import { ApprovalWhatsappNotificationService } from './approval-whatsapp-notification.service.js';

import { AuthorizationModule } from '../authorization/authorization.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { DocumentsModule } from '../documents/documents.module.js';

import { SettingsModule } from '../settings/settings.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { WhatsAppModule } from '../whatsapp/whatsapp.module.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

@Module({
  imports: [
    AuthorizationModule,
    AuditModule,
    DocumentsModule,
    SettingsModule,
    NotificationsModule,
    WhatsAppModule,
  ],
  controllers: [ApprovalsController],
  providers: [
    ApprovalsService,
    ApprovalWhatsappNotificationService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
  ],
})
export class ApprovalsModule {}
