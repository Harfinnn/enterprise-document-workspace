import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module.js';
import { resolve } from 'node:path';
import { static as expressStatic } from 'express';
import { RedisIoAdapter } from './redis/redis-io.adapter.js';
import { RedisAdapterProvider } from './redis/redis-adapter.provider.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const redisAdapterProvider = app.get(RedisAdapterProvider);

  await redisAdapterProvider.initialize();

  app.useWebSocketAdapter(new RedisIoAdapter(app, redisAdapterProvider));

  app.use(
    '/uploads',
    expressStatic(resolve(process.cwd(), 'storage', 'public')),
  );

  const allowedOrigins = (
    process.env.CORS_ORIGINS ??
    'http://localhost:5173,https://localhost:5173'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.enableCors({
    origin: allowedOrigins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    credentials: true,
  });

  app.setGlobalPrefix('api');

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  app.enableShutdownHooks();

  await app.listen(process.env.PORT ?? 3000, '0.0.0.0');

  console.log('EDW API running on port 3000');
}

void bootstrap();
