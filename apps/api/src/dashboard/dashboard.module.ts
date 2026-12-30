
import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { SignatureFinalizationModule } from '../signature-finalization/signature-finalization.module.js';

import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';

@Module({
  imports: [
    PrismaModule,
    RedisModule,
    SignatureFinalizationModule,
  ],
  controllers: [
    DashboardController,
  ],
  providers: [
    DashboardService,
    JwtAuthGuard,
    RolesGuard,
  ],
})
export class DashboardModule {}
