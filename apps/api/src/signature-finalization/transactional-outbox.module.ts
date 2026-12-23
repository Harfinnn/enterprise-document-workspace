import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { TransactionalOutboxService } from './transactional-outbox.service.js';

@Module({
  imports: [PrismaModule],
  providers: [TransactionalOutboxService],
  exports: [TransactionalOutboxService],
})
export class TransactionalOutboxModule {}
