export type PublicDocumentVerificationStatus = 'VALID' | 'REVOKED' | 'INVALID';

/** Deliberately excludes internal identifiers, document metadata, and storage details. */
export class PublicDocumentVerificationResponseDto {
  status!: PublicDocumentVerificationStatus;
  valid!: boolean;
  revoked!: boolean;
  issuedAt?: string;
  sha256?: string;
}
