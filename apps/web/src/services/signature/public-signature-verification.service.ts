import { API_URL } from "../api";

export type PublicSignatureVerificationStatus = "ACTIVE" | "INACTIVE" | "INVALID";

export interface PublicSignatureVerification {
  status: PublicSignatureVerificationStatus;
  owner?: {
    name: string;
    position: string | null;
    department: string | null;
  };
  fingerprint?: string;
  updatedAt?: string;
}

export async function getPublicSignatureVerification(identifier: string) {
  const response = await fetch(
    `${API_URL}/public/signature-verification/${encodeURIComponent(identifier)}`,
    { headers: { Accept: "application/json" }, cache: "no-store" },
  );

  if (!response.ok) {
    throw new Error(
      response.status === 429
        ? "Terlalu banyak permintaan. Silakan coba kembali sebentar lagi."
        : "Verifikasi belum dapat dimuat. Silakan coba kembali.",
    );
  }

  return (await response.json()) as PublicSignatureVerification;
}
