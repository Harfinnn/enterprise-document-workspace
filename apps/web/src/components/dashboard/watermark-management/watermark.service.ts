import { API_URL, apiFetch } from "../../../services/api";
import type {
  CreateWatermarkTemplatePayload,
  UpdateWatermarkTemplatePayload,
  WatermarkTemplate,
  WatermarkTemplateListResponse,
} from "./watermark.types";

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await apiFetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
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

export async function getWatermarkTemplates(): Promise<WatermarkTemplateListResponse> {
  return request<WatermarkTemplateListResponse>("/watermark/templates");
}

export async function getDefaultWatermarkTemplate(): Promise<WatermarkTemplate | null> {
  return request<WatermarkTemplate | null>("/watermark/templates/default");
}

export async function getWatermarkTemplate(
  id: string,
): Promise<WatermarkTemplate> {
  return request<WatermarkTemplate>(`/watermark/templates/${id}`);
}

export async function createWatermarkTemplate(
  payload: CreateWatermarkTemplatePayload,
): Promise<WatermarkTemplate> {
  return request<WatermarkTemplate>("/watermark/templates", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateWatermarkTemplate(
  id: string,
  payload: UpdateWatermarkTemplatePayload,
): Promise<WatermarkTemplate> {
  return request<WatermarkTemplate>(`/watermark/templates/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function setDefaultWatermarkTemplate(
  id: string,
): Promise<WatermarkTemplate> {
  return request<WatermarkTemplate>(`/watermark/templates/${id}/default`, {
    method: "PATCH",
  });
}

export async function deleteWatermarkTemplate(
  id: string,
): Promise<{ success: boolean; message: string }> {
  return request<{ success: boolean; message: string }>(
    `/watermark/templates/${id}`,
    {
      method: "DELETE",
    },
  );
}
