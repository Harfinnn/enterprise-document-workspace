import { Controller, Get, Header, Param } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { PublicDocumentVerificationService } from './public-document-verification.service.js';

@Controller('public/document-verification')
export class PublicDocumentVerificationController {
  constructor(private readonly verification: PublicDocumentVerificationService) {}

  @Get(':identifier')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store, max-age=0')
  @Header('Pragma', 'no-cache')
  verify(@Param('identifier') identifier: string) {
    return this.verification.verify(identifier);
  }
}
