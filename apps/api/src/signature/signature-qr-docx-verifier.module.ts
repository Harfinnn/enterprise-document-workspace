
import { Module } from '@nestjs/common';

import { SignatureQrDocxVerifierService } from './signature-qr-docx-verifier.service.js';

@Module({
  providers: [SignatureQrDocxVerifierService],
  exports: [SignatureQrDocxVerifierService],
})
export class SignatureQrDocxVerifierModule {}
