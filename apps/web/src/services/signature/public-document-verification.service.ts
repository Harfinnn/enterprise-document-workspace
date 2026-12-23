import { API_URL } from '../api';

export type PublicDocumentVerificationStatus = 'VALID' | 'REVOKED' | 'INVALID';
export interface PublicDocumentVerification {
  status: PublicDocumentVerificationStatus;
  valid: boolean;
  revoked: boolean;
  issuedAt?: string;
  sha256?: string;
}

export async function getPublicDocumentVerification(identifier: string): Promise<PublicDocumentVerification> {
  const response = await fetch(
    `${API_URL}/public/document-verification/${encodeURIComponent(identifier)}`,
    { headers: { Accept: 'application/json' }, cache: 'no-store' },
  );
  if (!response.ok) {
    throw new Error(response.status === 429
      ? 'Terlalu banyak permintaan. Coba kembali sebentar lagi.'
      : 'Verifikasi belum dapat dimuat. Coba kembali.');
  }
  return response.json() as Promise<PublicDocumentVerification>;
}
