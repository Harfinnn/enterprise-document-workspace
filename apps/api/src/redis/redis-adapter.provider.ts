import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';

@Injectable()
export class RedisAdapterProvider
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(RedisAdapterProvider.name);

  private publisher?: Redis;
  private subscriber?: Redis;
  private initialized = false;

  constructor(
    private readonly configService: ConfigService,
  ) {}

  async initialize(): Promise<void> {
    if (this.initialized) return;

    const options = {
      host: this.configService.get<string>(
        'REDIS_HOST',
        '127.0.0.1',
      ),
      port: Number(
        this.configService.get<string>('REDIS_PORT') ?? 6379,
      ),
      password: this.configService.getOrThrow<string>(
        'REDIS_PASSWORD',
      ),
    };

    const publisher = new Redis(options);
    const subscriber = publisher.duplicate();

    this.publisher = publisher;
    this.subscriber = subscriber;

    try {
      await Promise.all([
        publisher.ping(),
        subscriber.ping(),
      ]);

      this.initialized = true;

      this.logger.log(
        'Redis Socket.IO adapter connections ready',
      );
    } catch (error) {
      publisher.disconnect();
      subscriber.disconnect();

      this.publisher = undefined;
      this.subscriber = undefined;

      throw error;
    }
  }

  async onModuleInit(): Promise<void> {
    await this.initialize();
  }

  createAdapter() {
    if (
      !this.initialized ||
      !this.publisher ||
      !this.subscriber
    ) {
      throw new Error(
        'Redis Socket.IO adapter has not been initialized',
      );
    }

    return createAdapter(
      this.publisher,
      this.subscriber,
    );
  }

  async onApplicationShutdown(): Promise<void> {
    this.logger.log(
      'Closing Redis adapter connections...',
    );

    await Promise.all([
      this.publisher?.quit(),
      this.subscriber?.quit(),
    ]);
  }
}