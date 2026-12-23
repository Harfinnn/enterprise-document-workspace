import { Controller, Get, Header, Param } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { SignatureProfileService } from './signature-profile.service.js';

@Controller('public/signature-verification')
export class PublicSignatureVerificationController {
  constructor(private readonly signatureProfileService: SignatureProfileService) {}

  @Get(':identifier')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store, max-age=0')
  @Header('Pragma', 'no-cache')
  verify(@Param('identifier') identifier: string) {
    return this.signatureProfileService.getPublicVerification(identifier);
  }
}
