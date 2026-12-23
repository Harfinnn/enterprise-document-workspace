import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';

export type SignatureQrVerificationErrorCode =
  | 'INVALID_DOCX'
  | 'INVALID_XML'
  | 'INVALID_DRAWING_ID'
  | 'DUPLICATE_DRAWING_ID'
  | 'MISSING_RELATIONSHIP'
  | 'EXTERNAL_RELATIONSHIP'
  | 'INVALID_RELATIONSHIP'
  | 'INVALID_DRAWING_GEOMETRY'
  | 'INVALID_IMAGE'
  | 'QR_NOT_FOUND'
  | 'QR_AMBIGUOUS'
  | 'QR_PAYLOAD_MISMATCH'
  | 'UNSUPPORTED_VERIFICATION_ORIGIN'
  | 'RESOURCE_LIMIT_EXCEEDED'
  | 'QR_DECODER_UNAVAILABLE';

export class SignatureQrVerificationError extends BadRequestException {
  constructor(
    readonly code: SignatureQrVerificationErrorCode,
    message: string,
  ) {
    super({ statusCode: 400, code, message });
  }
}

export class SignatureQrDecoderUnavailableError extends ServiceUnavailableException {
  constructor() {
    super({
      statusCode: 503,
      code: 'QR_DECODER_UNAVAILABLE',
      message: 'QR verification is temporarily unavailable.',
    });
  }
}

export function qrVerificationError(
  code: SignatureQrVerificationErrorCode,
  message: string,
): SignatureQrVerificationError {
  return new SignatureQrVerificationError(code, message);
}
