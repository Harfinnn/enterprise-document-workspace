import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { SigningWorkingCopyStorageService } from './signing-working-copy-storage.service.js';

@Module({
  imports: [ConfigModule],
  providers: [SigningWorkingCopyStorageService],
  exports: [SigningWorkingCopyStorageService],
})
export class SigningWorkingCopyStorageModule {}
