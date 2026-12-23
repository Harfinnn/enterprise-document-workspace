import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';

import { PrismaModule } from './prisma/prisma.module.js';
import { SignatureFinalizationModule } from './signature-finalization/signature-finalization.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    SignatureFinalizationModule,
  ],
  controllers: [],
})
export class SignatureFinalizationWorkerModule {}
