import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import type { ConnectionOptions } from 'bullmq';

import { SIGNATURE_FINALIZATION_QUEUE } from './signature-finalization.constants.js';
import { SignatureFinalizationQueue } from './signature-finalization-queue.service.js';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: getQueueRedisConnection(config),
        prefix: config.get<string>(
          'SIGNATURE_FINALIZATION_QUEUE_PREFIX',
          'edw',
        ),
      }),
    }),
    BullModule.registerQueue({
      name: SIGNATURE_FINALIZATION_QUEUE,
      defaultJobOptions: {
        attempts: 5,
        backoff: {
          type: 'exponential',
          delay: 5_000,
        },
        removeOnComplete: {
          age: 24 * 60 * 60,
          count: 1_000,
        },
        removeOnFail: {
          age: 7 * 24 * 60 * 60,
          count: 5_000,
        },
      },
    }),
  ],
  providers: [SignatureFinalizationQueue],
  exports: [SignatureFinalizationQueue],
})
export class SignatureFinalizationQueueModule {}

export function getQueueRedisConnection(
  config: ConfigService,
): ConnectionOptions {
  const host = config.get<string>('REDIS_HOST', '127.0.0.1');
  const port = Number(config.get<string>('REDIS_PORT') ?? 6379);
  const password = config.get<string>('REDIS_PASSWORD');

  if (!password) {
    throw new Error(
      'REDIS_PASSWORD is not configured for the finalization queue.',
    );
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('REDIS_PORT is invalid for the finalization queue.');
  }

  return {
    host,
    port,
    password,
    enableReadyCheck: true,
    // BullMQ worker connections must remain available while waiting for jobs.
    maxRetriesPerRequest: null,
    retryStrategy: (attempt: number) => Math.min(attempt * 500, 5_000),
  };
}
