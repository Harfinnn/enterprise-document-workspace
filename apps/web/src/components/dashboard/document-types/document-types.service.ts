
import type {
  CreateDocumentTypePayload,
  DocumentTypeResponse,
} from "./document-types.types";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const token = sessionStorage.getItem("edw_access_token");

  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const result = await response.json().catch(() => null);

  if (!response.ok) {
    const message = result?.message;

    throw new Error(
      Array.isArray(message)
        ? message.join(", ")
        : message || "Terjadi kesalahan pada server.",
    );
  }

  return result as T;
}

export async function getDocumentTypes(
  page = 1,
  limit = 10,
  search = "",
  status?: "ACTIVE" | "INACTIVE",
) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });

  if (search) params.set("search", search);
  if (status) params.set("status", status);

  return request<DocumentTypeResponse>(
    `/document-types?${params.toString()}`,
  );
}

export async function createDocumentType(
  payload: CreateDocumentTypePayload,
) {
  return request("/document-types", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateDocumentType(
  id: string,
  payload: CreateDocumentTypePayload,
) {
  return request(`/document-types/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function updateDocumentTypeStatus(
  id: string,
  isActive: boolean,
) {
  return request(`/document-types/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ isActive }),
  });
}
