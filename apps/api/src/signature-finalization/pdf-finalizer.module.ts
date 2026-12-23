import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { PdfFinalizerService } from './pdf-finalizer.service.js';

@Module({
  imports: [ConfigModule],
  providers: [PdfFinalizerService],
  exports: [PdfFinalizerService],
})
export class PdfFinalizerModule {}
