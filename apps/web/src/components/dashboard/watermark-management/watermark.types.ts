export type WatermarkHorizontalPosition = "left" | "center" | "right";
export type WatermarkVerticalPosition = "top" | "middle" | "bottom";
export type WatermarkPageMode = "all" | "last";

export type WatermarkFontWeight =
  | "regular"
  | "medium"
  | "semibold"
  | "bold";

export interface WatermarkConfig {
  content: {
    text: string;
    placeholders?: string[];
  };
  position: {
    horizontal: WatermarkHorizontalPosition;
    vertical: WatermarkVerticalPosition;
    offsetX: number;
    offsetY: number;
  };
  style: {
    fontFamily: string;
    fontSize: number;
    fontWeight: WatermarkFontWeight;
    color: string;
    opacity: number;
    rotation: number;
  };
  pages: {
    mode: WatermarkPageMode | "selected";
    selectedPages?: number[];
  };
  locked: boolean;
}

export interface WatermarkActorRef {
  id: string;
  fullName: string;
}

export interface WatermarkTemplate {
  id: string;
  name: string;
  description: string | null;
  version: number;
  config: WatermarkConfig;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: WatermarkActorRef | null;
  updatedBy: WatermarkActorRef | null;
  _count: {
    snapshots: number;
  };
}

export interface WatermarkTemplateListResponse {
  data: WatermarkTemplate[];
}

export interface CreateWatermarkTemplatePayload {
  name: string;
  description?: string;
  config: WatermarkConfig;
  isDefault?: boolean;
  isActive?: boolean;
}

export interface UpdateWatermarkTemplatePayload {
  name?: string;
  description?: string;
  config?: WatermarkConfig;
  isActive?: boolean;
}

export const WATERMARK_PLACEHOLDERS = [
  {
    token: "{{COMPLETED_AT}}",
    label: "Tanggal & Waktu Penyelesaian",
    description: "Format: DD-MM-YYYY HH:mm WIB",
  },
  {
    token: "{{COMPLETION_DATE}}",
    label: "Tanggal Penyelesaian",
    description: "Format: DD MMMM YYYY",
  },
  {
    token: "{{DOWNLOADED_AT}}",
    label: "Tanggal & Waktu Download",
    description: "Waktu dokumen diunduh",
  },
] as const;

export const DEFAULT_WATERMARK_CONFIG: WatermarkConfig = {
  content: {
    text: "CONTROLLED COPY - {{COMPLETED_AT}}",
    placeholders: ["{{COMPLETED_AT}}"],
  },
  position: {
    horizontal: "center",
    vertical: "middle",
    offsetX: 0,
    offsetY: 0,
  },
  style: {
    fontFamily: "Arial",
    fontSize: 36,
    fontWeight: "regular",
    color: "#64748B",
    opacity: 0.3,
    rotation: -45,
  },
  pages: {
    mode: "all",
  },
  locked: true,
};

export function extractWatermarkPlaceholders(text: string): string[] {
  const matches = text.match(/\{\{[A-Z_]+\}\}/g) ?? [];
  return Array.from(new Set(matches));
}

export function resolveWatermarkPreviewText(
  text: string,
  referenceDate: Date = new Date(),
): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(referenceDate);

  const downloadedAt =
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jakarta",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(referenceDate) + " WIB";

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  const completedAt = `${values.day}-${values.month}-${values.year} ${values.hour}:${values.minute} WIB`;
  const completionDate = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(referenceDate);

  const replacements: Record<string, string> = {
    "{{COMPLETED_AT}}": completedAt,
    "{{COMPLETION_DATE}}": completionDate,
    "{{DOWNLOADED_AT}}": downloadedAt,
  };

  return text.replace(
    /\{\{([A-Z_]+)\}\}/g,
    (placeholder) => replacements[placeholder] ?? placeholder,
  );
}
