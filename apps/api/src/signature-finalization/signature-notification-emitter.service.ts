import { Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { Server } from 'socket.io';
import { RedisAdapterProvider } from '../redis/redis-adapter.provider.js';

@Injectable()
export class SignatureNotificationEmitter implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(SignatureNotificationEmitter.name);
  private server?: Server;

  constructor(private readonly redisAdapter: RedisAdapterProvider) {}

  onModuleInit(): void {
    this.server = new Server({ adapter: this.redisAdapter.createAdapter() });
  }

  async emit(recipientId: string, notification: unknown): Promise<void> {
    if (!this.server) return;
    this.server.of('/notifications').to(`user:${recipientId}`).emit('notification:new', notification);
  }

  async onApplicationShutdown(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    this.server = undefined;
    this.logger.log('Signature notification emitter closed.');
  }
}
