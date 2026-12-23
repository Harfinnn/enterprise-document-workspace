import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SignatureArtifactLeaseService } from './signature-artifact-lease.service.js';
import { OutboxDispatcher } from './outbox-dispatcher.service.js';
import { SignatureFinalizationProcessor } from './signature-finalization.processor.js';
import { SignatureFinalizationQueueModule } from './signature-finalization-queue.module.js';
import { SignatureFinalizationReconciler } from './signature-finalization-reconciler.service.js';
import { TransactionalOutboxModule } from './transactional-outbox.module.js';
import { DocumentNormalizationModule } from '../documents/document-normalization.module.js';
import { PdfFinalizerModule } from './pdf-finalizer.module.js';
import { ArtifactStorageModule } from './artifact-storage.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { RedisModule } from '../redis/redis.module.js';
import { SignatureNotificationEmitter } from './signature-notification-emitter.service.js';
import { SignatureFinalizationFailureService } from './signature-finalization-failure.service.js';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { PostgresAdvisoryLockService, SIGNATURE_FINALIZATION_LOCK_POOL } from './postgres-advisory-lock.service.js';

@Module({
  imports: [
    PrismaModule,
    ConfigModule,
    TransactionalOutboxModule,
    SignatureFinalizationQueueModule,
    DocumentNormalizationModule,
    PdfFinalizerModule,
    AuditModule,
    RedisModule,
    ArtifactStorageModule,
  ],
  providers: [
    SignatureArtifactLeaseService,
    SignatureFinalizationProcessor,
    OutboxDispatcher,
    SignatureFinalizationReconciler,
    SignatureNotificationEmitter,
    SignatureFinalizationFailureService,
    {
      provide: SIGNATURE_FINALIZATION_LOCK_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new Pool({
        connectionString: config.getOrThrow<string>('DATABASE_URL'),
        max: 1,
        connectionTimeoutMillis: 5_000,
        idleTimeoutMillis: 10_000,
      }),
    },
    PostgresAdvisoryLockService,
  ],
  exports: [
    SignatureArtifactLeaseService,
    TransactionalOutboxModule,
    SignatureFinalizationQueueModule,
  ],
})
export class SignatureFinalizationModule {}
