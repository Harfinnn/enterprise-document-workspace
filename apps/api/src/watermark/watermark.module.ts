
import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuthorizationModule } from '../authorization/authorization.module.js';
import { AuthModule } from '../auth/auth.module.js';

import { WatermarkController } from './watermark.controller.js';
import { WatermarkService } from './watermark.service.js';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    AuthorizationModule,
    AuthModule,
  ],
  controllers: [WatermarkController],
  providers: [WatermarkService],
  exports: [WatermarkService],
})
export class WatermarkModule {}
