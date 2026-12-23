export type PublicSignatureVerificationStatus =
  | 'ACTIVE'
  | 'INACTIVE'
  | 'INVALID';

export interface PublicSignatureVerificationResponseDto {
  status: PublicSignatureVerificationStatus;
  owner?: {
    name: string;
    position: string | null;
    department: string | null;
  };
  fingerprint?: string;
  updatedAt?: Date;
}
