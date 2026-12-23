
import { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Server, ServerOptions } from 'socket.io';

import { RedisAdapterProvider } from './redis-adapter.provider.js';

export class RedisIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly redisAdapterProvider: RedisAdapterProvider,
  ) {
    super(app);
  }

  override createIOServer(
    port: number,
    options?: ServerOptions,
  ): Server {
    const server = super.createIOServer(port, options) as Server;

    server.adapter(this.redisAdapterProvider.createAdapter());

    return server;
  }
}
