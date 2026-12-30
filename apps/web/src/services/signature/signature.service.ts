import { API_URL, apiFetch } from "../api";

import type { SignatureRequestDetailResponse } from "../../components/dashboard/signature-management/signature.types";
import type { SignatureStoredPlacement } from "../../components/dashboard/signature-management/signature.types";

const BASE_URL = `${API_URL}/signature-requests`;

interface PaginationParams {
  page?: number;
  limit?: number;
}

interface ForwardSignatureRequestPayload {
  reviewNote?: string;
  signerUserIds: string[];
}

export interface SignatoryCandidate {
  id: string;
  fullName: string;
  employeeNo: string | null;
  department: {
    id: string;
    name: string;
  } | null;
}

export function buildForwardSignatureRequestPayload(
  reviewNote: string | undefined,
  signerUserIds: string[],
): ForwardSignatureRequestPayload {
  const payload: ForwardSignatureRequestPayload = { signerUserIds };
  if (reviewNote?.trim()) payload.reviewNote = reviewNote.trim();
  return payload;
}

function buildHeaders(options: RequestInit): Headers {
  const headers = new Headers(options.headers);

  if (options.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  return headers;
}

async function getErrorMessage(response: Response): Promise<string> {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    const data: unknown = await response.json().catch(() => null);

    if (data && typeof data === "object" && "message" in data) {
      const message = data.message;

      if (Array.isArray(message)) {
        return message.join(", ");
      }

      if (typeof message === "string") {
        return message;
      }
    }
  } else {
    const message = await response.text().catch(() => "");

    if (message) return message;
  }

  return "Terjadi kesalahan saat memproses permintaan tanda tangan.";
}

async function requestJson<T = unknown>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await apiFetch(`${BASE_URL}${endpoint}`, {
    ...options,
    headers: buildHeaders(options),
  });

  if (!response.ok) {
    throw new Error(await getErrorMessage(response));
  }

  return response.json() as Promise<T>;
}

async function requestBlob(endpoint: string): Promise<Blob> {
  const response = await apiFetch(`${BASE_URL}${endpoint}`);

  if (!response.ok) {
    throw new Error(await getErrorMessage(response));
  }

  return response.blob();
}

function buildQuery(params: PaginationParams = {}) {
  const query = new URLSearchParams({
    page: String(params.page ?? 1),
    limit: String(params.limit ?? 10),
  });

  return `?${query.toString()}`;
}

function encodeId(id: string) {
  return encodeURIComponent(id);
}

export const SignatureRequestService = {
  getIncomingRequests(params?: PaginationParams) {
    return requestJson(`/incoming${buildQuery(params)}`);
  },

  getMyTasks(params?: PaginationParams) {
    return requestJson(`/my-tasks${buildQuery(params)}`);
  },

  getManagementReviewTasks(params?: { page?: number; limit?: number }) {
    return requestJson(`/management-review-tasks${buildQuery(params)}`);
  },

  approveManagementReview(requestId: string, note?: string) {
    return requestJson(`/${encodeId(requestId)}/management-approve`, {
      method: "POST",
      body: JSON.stringify({ note }),
    });
  },

  requestManagementCorrection(requestId: string, reason: string) {
    return requestJson(`/${encodeId(requestId)}/management-correction`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  rejectManagementReview(requestId: string, reason: string) {
    return requestJson(`/${encodeId(requestId)}/management-reject`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  getDetail(requestId: string) {
    return requestJson<SignatureRequestDetailResponse>(
      `/${encodeId(requestId)}`,
    );
  },

  getWorkspaceStatus(requestId: string) {
    return requestJson(`/${encodeId(requestId)}/working-copy`);
  },

  initializeWorkingCopy(requestId: string) {
    return requestJson(`/${encodeId(requestId)}/working-copy/initialize`, {
      method: "POST",
    });
  },

  getWorkingCopyDocx(requestId: string, revision?: number) {
    const query =
      revision !== undefined
        ? `?revision=${encodeURIComponent(String(revision))}`
        : "";

    return requestBlob(`/${encodeId(requestId)}/working-copy/docx${query}`);
  },

  async saveWorkingCopyRevision(
    requestId: string,
    file: File,
    expectedRevision: number,
    idempotencyKey: string = crypto.randomUUID(),
  ) {
    const formData = new FormData();
    formData.append("file", file);
    formData.append("expectedRevision", String(expectedRevision));

    const response = await apiFetch(
      `${BASE_URL}/${encodeId(requestId)}/working-copy/revisions`,
      {
        method: "POST",
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
        body: formData,
      },
    );

    if (!response.ok) {
      const error = new Error(await getErrorMessage(response)) as Error & {
        status: number;
      };
      error.status = response.status;
      throw error;
    }

    return response.json();
  },

  lockWorkingCopy(requestId: string, expectedRevision: number) {
    return requestJson(`/${encodeId(requestId)}/working-copy/lock`, {
      method: "POST",
      body: JSON.stringify({ expectedRevision }),
    });
  },

  getSignatoryCandidates() {
    return requestJson<{ data: SignatoryCandidate[] }>("/signatory-candidates");
  },

  getHistoryList(params?: PaginationParams) {
    return requestJson(`/history${buildQuery(params)}`);
  },

  getHistory(requestId: string) {
    return requestJson<
      import("../../components/dashboard/signature-management/signature.types").SignatureHistoryDetailResponse
    >(`/${encodeId(requestId)}/history`);
  },

  submitRequest(
    documentId: string,
    documentVersionId: string,
    requestNote: string | undefined,
    proposedSignerUserIds?: string[],
  ) {
    return requestJson("", {
      method: "POST",
      body: JSON.stringify({
        documentId,
        documentVersionId,
        requestNote,
        proposedSignerUserIds: proposedSignerUserIds ?? [],
      }),
    });
  },

  takeRequest(requestId: string) {
    return requestJson(`/${encodeId(requestId)}/take`, {
      method: "POST",
    });
  },

  forwardRequest(
    requestId: string,
    reviewNote: string | undefined,
    signerUserIds: string[],
  ) {
    return requestJson(`/${encodeId(requestId)}/forward`, {
      method: "POST",
      body: JSON.stringify(
        buildForwardSignatureRequestPayload(reviewNote, signerUserIds),
      ),
    });
  },

  returnForCorrection(requestId: string, reason: string) {
    return requestJson(`/${encodeId(requestId)}/return`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  resubmitRequest(requestId: string, requestNote?: string) {
    return requestJson(`/${encodeId(requestId)}/resubmit`, {
      method: "POST",
      body: JSON.stringify({ requestNote }),
    });
  },

  assignSigners(
    requestId: string,
    signerUserIds: string[],
    reason: string,
    signerPlacements: SignatureStoredPlacement[],
  ) {
    return requestJson(`/${encodeId(requestId)}/assign-signers`, {
      method: "POST",
      body: JSON.stringify({
        signerUserIds,
        reason,
        signerPlacements,
      }),
    });
  },

  saveSignerPlacements(
    requestId: string,
    signerPlacements: SignatureStoredPlacement[],
  ) {
    return requestJson(`/${encodeId(requestId)}/placements`, {
      method: "PUT",
      body: JSON.stringify({ signerPlacements }),
    });
  },

  updateSigners(requestId: string, signerUserIds: string[], reason: string) {
    return requestJson(`/${encodeId(requestId)}/update-signers`, {
      method: "POST",
      body: JSON.stringify({ signerUserIds, reason }),
    });
  },

  cancelApproval(requestId: string, reason: string) {
    return requestJson(`/${encodeId(requestId)}/cancel-approval`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  cancelRequest(requestId: string, reason: string) {
    return requestJson(`/${encodeId(requestId)}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  signRequest(requestId: string) {
    return requestJson(`/${encodeId(requestId)}/sign`, {
      method: "POST",
    });
  },

  rejectRequest(requestId: string, reason: string) {
    return requestJson(`/${encodeId(requestId)}/reject`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  getSnapshot(requestId: string) {
    return requestBlob(`/${encodeId(requestId)}/snapshot`);
  },

  getNormalizedPdfPreview(requestId: string) {
    return requestBlob(`/${encodeId(requestId)}/normalized-pdf`);
  },

  getSignerSnapshot(requestId: string, signerId: string) {
    return requestBlob(
      `/${encodeId(requestId)}/signers/${encodeId(signerId)}/snapshot`,
    );
  },

  getFinalDocx(requestId: string) {
    return requestBlob(`/${encodeId(requestId)}/final-docx`);
  },

  getFinalPdf(requestId: string) {
    return requestBlob(`/${encodeId(requestId)}/final-docx/pdf`);
  },
};
