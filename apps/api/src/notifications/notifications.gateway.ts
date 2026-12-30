import { Logger } from '@nestjs/common';

import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';

import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

import type { Namespace, Socket } from 'socket.io';

import { PrismaService } from '../prisma/prisma.service.js';

interface JwtPayload {
  sub?: string;
}

export function parseNotificationCorsOrigins(raw?: string): string[] {
  return (raw ?? 'http://localhost:5173,https://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

@WebSocketGateway({
  namespace: '/notifications',
  cors: {
    origin: parseNotificationCorsOrigins(process.env.CORS_ORIGINS),
    credentials: true,
  },
})
export class NotificationsGateway
  implements OnGatewayInit<Namespace>, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(NotificationsGateway.name);

  @WebSocketServer()
  server!: Namespace;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  afterInit(server: Namespace): void {
    const allowedOrigins = this.getAllowedOrigins();
    const serverWithOpts = server.server as unknown as
      | { opts?: { cors?: { origin?: string[]; credentials?: boolean } } }
      | undefined;

    if (serverWithOpts?.opts) {
      serverWithOpts.opts.cors = {
        origin: allowedOrigins,
        credentials: true,
      };
    }

    server.use((client, next) => {
      void this.authenticateClient(client)
        .then(() => next())
        .catch(() => {
          this.logger.warn(`Rejected notification connection: ${client.id}`);

          next(new Error('Unauthorized'));
        });
    });

    this.logger.log(
      `Notifications namespace initialized (CORS origins: ${allowedOrigins.join(', ')})`,
    );
  }

  getAllowedOrigins(): string[] {
    return parseNotificationCorsOrigins(
      this.configService.get<string>('CORS_ORIGINS'),
    );
  }

  private async authenticateClient(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token;

    if (typeof token !== 'string' || !token) {
      throw new Error('Access token is missing');
    }

    const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
      secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      issuer: 'edw-api',
      audience: 'edw-client',
    });

    if (!payload.sub) {
      throw new Error('Invalid token payload');
    }

    const user = await this.prisma.user.findUnique({
      where: {
        id: payload.sub,
      },
      select: {
        id: true,
        isActive: true,
        mustChangePassword: true,
      },
    });

    if (!user || !user.isActive || user.mustChangePassword) {
      throw new Error('User is not authorized');
    }

    client.data.userId = user.id;
  }

  async handleConnection(client: Socket): Promise<void> {
    const userId = client.data.userId as string;

    await client.join(`user:${userId}`);

    this.logger.log(`User ${userId} connected to notifications`);
  }

  handleDisconnect(client: Socket): void {
    const userId = client.data.userId as string | undefined;

    if (userId) {
      this.logger.log(`User ${userId} disconnected from notifications`);
    }
  }

  emitToUser(userId: string, notification: unknown): void {
    this.server.to(`user:${userId}`).emit('notification:new', notification);
  }
}
