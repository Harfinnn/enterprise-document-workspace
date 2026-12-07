
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PermissionService } from './services/permission.service.js';
import { AntiLockoutService } from './services/anti-lockout.service.js';

@Module({
  imports: [PrismaModule],
  providers: [PermissionService, AntiLockoutService],
  exports: [PermissionService, AntiLockoutService],
})
export class AuthorizationModule {}
