import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ArtifactStorageService } from './artifact-storage.service.js';

@Module({ imports: [ConfigModule], providers: [ArtifactStorageService], exports: [ArtifactStorageService] })
export class ArtifactStorageModule {}
