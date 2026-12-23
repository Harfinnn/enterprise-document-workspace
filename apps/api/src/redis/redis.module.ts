import {
  Inject,
  Injectable,
  Logger,
  Module,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

import { REDIS_CLIENT } from './redis.constants.js';

import { RedisAdapterProvider } from './redis-adapter.provider.js';

@Injectable()
class RedisConnectionLifecycle implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(RedisConnectionLifecycle.name);

  constructor(
    @Inject(REDIS_CLIENT)
    private readonly redis: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.redis.connect();
    await this.redis.ping();

    this.logger.log('Redis connection established successfully');
  }

  async onApplicationShutdown(): Promise<void> {
    this.logger.log('Closing Redis connection...');

    if (this.redis.status === 'ready') {
      await this.redis.quit();
      return;
    }

    this.redis.disconnect();
  }
}

@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      inject: [ConfigService],
      useFactory: (configService: ConfigService): Redis => {
        const host = configService.get<string>('REDIS_HOST', '127.0.0.1');

        const port = Number(configService.get<string>('REDIS_PORT') ?? 6379);

        const password = configService.get<string>('REDIS_PASSWORD');

        if (!password) {
          throw new Error('REDIS_PASSWORD is not configured');
        }

        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          throw new Error('REDIS_PORT is invalid');
        }

        return new Redis({
          host,
          port,
          password,
          lazyConnect: true,
          enableReadyCheck: true,
          retryStrategy(times: number) {
            return Math.min(times * 500, 5000);
          },
        });
      },
    },
    RedisConnectionLifecycle,
    RedisAdapterProvider,
  ],
  exports: [REDIS_CLIENT, RedisAdapterProvider],
})
export class RedisModule {}
