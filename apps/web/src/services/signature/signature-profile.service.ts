
import { API_URL, apiFetch } from "../api";

const BASE_URL = `${API_URL}/signature-profile`;

async function getErrorMessage(response: Response): Promise<string> {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    const data: unknown = await response.json().catch(() => null);

    if (data && typeof data === "object" && "message" in data) {
      const message = data.message;

      if (Array.isArray(message)) return message.join(", ");
      if (typeof message === "string") return message;
    }
  } else {
    const message = await response.text().catch(() => "");
    if (message) return message;
  }

  return "Terjadi kesalahan saat memproses profil tanda tangan.";
}

async function request<T = unknown>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await apiFetch(`${BASE_URL}${endpoint}`, options);

  if (!response.ok) {
    throw new Error(await getErrorMessage(response));
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    return response.json() as Promise<T>;
  }

  return undefined as T;
}

async function requestBlob(endpoint: string): Promise<Blob> {
  const response = await apiFetch(`${BASE_URL}${endpoint}`);

  if (!response.ok) {
    throw new Error(await getErrorMessage(response));
  }

  return response.blob();
}

export const SignatureProfileService = {
  getMyProfile() {
    return request("/me");
  },

  getMyImage() {
    return requestBlob("/me/image");
  },

  uploadProfile(file: File) {
    const formData = new FormData();
    formData.append("file", file);

    return request("/me", {
      method: "POST",
      body: formData,
    });
  },

  deleteProfile() {
    return request("/me", {
      method: "DELETE",
    });
  },
};
