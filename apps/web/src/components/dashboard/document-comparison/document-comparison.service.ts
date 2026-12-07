import { apiFetch } from "../../../services/api";
import type {
  ComparisonDocumentPage,
  ComparisonResult,
  ComparisonVersion,
} from "./document-comparison.types";

const API_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

async function readResponse<T>(response: Response, fallback: string): Promise<T> {
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const message = Array.isArray(result?.message)
      ? result.message.join(", ")
      : result?.message;
    throw new Error(message || fallback);
  }
  return result as T;
}

export async function getComparisonDocuments(search: string, page: number) {
  const query = new URLSearchParams({ search, page: String(page), limit: "50" });
  return readResponse<ComparisonDocumentPage>(
    await apiFetch(`${API_URL}/documents/comparison/documents?${query}`),
    "Gagal memuat daftar dokumen.",
  );
}

export async function getComparisonVersions(documentId: string) {
  const result = await readResponse<{ data: ComparisonVersion[] }>(
    await apiFetch(`${API_URL}/documents/${documentId}/comparison/versions`),
    "Gagal memuat versi dokumen.",
  );
  return result.data;
}

export async function compareVersions(
  documentId: string,
  fromVersionId: string,
  toVersionId: string,
) {
  const response = await apiFetch(`${API_URL}/documents/${documentId}/comparison`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fromVersionId, toVersionId }),
  });
  return readResponse<{ data: ComparisonResult }>(response, "Gagal membandingkan dokumen.");
}
