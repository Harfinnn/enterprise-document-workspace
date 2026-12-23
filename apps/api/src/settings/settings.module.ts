
import { Module } from '@nestjs/common';

import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

import { AuthorizationModule } from '../authorization/authorization.module.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

@Module({
  imports: [
    AuthorizationModule,
  ],
  controllers: [
    SettingsController,
  ],
  providers: [
    SettingsService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
  ],
  exports: [
    SettingsService,
  ],
})
export class SettingsModule {}
