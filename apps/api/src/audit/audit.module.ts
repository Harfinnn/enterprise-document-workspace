
import { Module, Global } from '@nestjs/common';

import { AuditLogService } from './audit-log.service.js';
import { AuditController } from './audit.controller.js';

import { AuthorizationModule } from '../authorization/authorization.module.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

@Global()
@Module({
  imports: [
    AuthorizationModule,
  ],
  controllers: [
    AuditController,
  ],
  providers: [
    AuditLogService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
  ],
  exports: [
    AuditLogService,
  ],
})
export class AuditModule {}
