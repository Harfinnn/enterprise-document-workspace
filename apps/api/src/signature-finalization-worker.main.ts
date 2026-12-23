import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { SignatureFinalizationWorkerModule } from './signature-finalization-worker.module.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(
    SignatureFinalizationWorkerModule,
  );
  app.enableShutdownHooks();
  new Logger('SignatureFinalizationWorker').log(
    'Signature finalization worker process started without an HTTP server.',
  );
}

void bootstrap().catch(() => {
  // Do not print configuration values or full Redis connection errors.
  new Logger('SignatureFinalizationWorker').error(
    'Signature finalization worker failed to start.',
  );
  process.exitCode = 1;
});
