import { apiFetch } from "../../../services/api";
import type { VersionManagementDocument } from "./version-management.types";

const API_URL = import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

async function readResponse<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = Array.isArray(body?.message) ? body.message.join(", ") : body?.message;
    throw new Error(message || fallback);
  }
  return body as T;
}

export async function getVersionManagement(documentId: string) {
  return readResponse<VersionManagementDocument>(
    await apiFetch(`${API_URL}/documents/${documentId}/version-management`),
    "Gagal memuat Version Management.",
  );
}

export async function downloadVersion(documentId: string, versionId: string, fileName: string) {
  const response = await apiFetch(`${API_URL}/documents/${documentId}/versions/${versionId}/download`);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.message || "Gagal mengunduh versi dokumen.");
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
