
import { API_URL, apiFetch } from "../../../services/api";
import type {
  SystemSetting,
  UpdateSettingsPayload,
} from "./settings.types";

async function parseResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  const data = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message =
      typeof data === "object" && data !== null && "message" in data
        ? (data as { message: string | string[] }).message
        : "Permintaan ke server gagal.";

    throw new Error(
      Array.isArray(message) ? message.join(", ") : String(message),
    );
  }

  return data as T;
}


export async function getSystemSettings(): Promise<SystemSetting[]> {
  const response = await apiFetch(`${API_URL}/settings`);

  const result = await parseResponse<{
    data: SystemSetting[];
  }>(response);

  return result.data;
}

export async function updateSystemSettings(
  payload: UpdateSettingsPayload,
): Promise<unknown> {
  const response = await apiFetch(`${API_URL}/settings/bulk`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  return parseResponse<unknown>(response);
}
