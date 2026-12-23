import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PermissionService } from './services/permission.service.js';
import { AntiLockoutService } from './services/anti-lockout.service.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

@Module({
  imports: [PrismaModule],
  providers: [PermissionService, AntiLockoutService, PermissionsGuard],
  exports: [PermissionService, AntiLockoutService, PermissionsGuard],
})
export class AuthorizationModule {}
