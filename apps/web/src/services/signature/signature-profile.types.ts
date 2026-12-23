
export type SignatureProfileStatus = "ACTIVE" | "INACTIVE";

export interface SignatureProfile {
  id: string;
  status: SignatureProfileStatus;
  confirmedAt: string | null;
  createdAt: string;
  updatedAt: string;
  signatureChecksum: string;
  publicVerificationIdentifier: string;
}

export interface SignatureProfileResponse {
  data: SignatureProfile | null;
}

export interface SignatureProfileMutationResponse {
  message: string;
  data: {
    id: string;
    status: SignatureProfileStatus;
    confirmedAt?: string | null;
    updatedAt?: string;
    signatureChecksum?: string;
    publicVerificationIdentifier?: string;
  };
}
