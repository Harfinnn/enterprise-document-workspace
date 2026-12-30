import { apiFetch } from "../../../services/api";
import type {
  ApprovalWorkflow,
  MasterDataResponse,
  WorkflowApprover,
  WorkflowDepartment,
  WorkflowDocumentType,
  WorkflowListResponse,
  WorkflowPayload,
} from "./master-workflow.types";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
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

export async function getWorkflows() {
  const response = await request<WorkflowListResponse>("/approvals/workflows");
  return Array.isArray(response.data) ? response.data : [];
}

export async function getWorkflow(id: string) {
  const response = await request<{ data: ApprovalWorkflow }>(
    `/approvals/workflows/${id}`,
  );
  return response.data;
}

export async function saveWorkflow(payload: WorkflowPayload, id?: string) {
  const response = await request<{ data: ApprovalWorkflow }>(
    id ? `/approvals/workflows/${id}` : "/approvals/workflows",
    {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify(payload),
    },
  );
  return response.data;
}

export async function setWorkflowActive(id: string, active: boolean) {
  const response = await request<{ data: ApprovalWorkflow }>(
    `/approvals/workflows/${id}/${active ? "activate" : "deactivate"}`,
    { method: "PATCH" },
  );
  return response.data;
}

export async function getWorkflowMasterData() {
  const [approversResponse, departmentsResponse, documentTypesResponse] =
    await Promise.all([
      request<MasterDataResponse<WorkflowApprover>>(
        "/access-control/workflow-approver-options",
      ),
      request<{ data: WorkflowDepartment[] }>(
        "/departments/workflow-options",
      ).then((response) => response.data || []),
      request<MasterDataResponse<WorkflowDocumentType>>(
        "/document-types/workflow-options",
      ).then((response) => response.data || []),
    ]);
  return {
    approvers: approversResponse.data || [],
    departments: departmentsResponse,
    documentTypes: documentTypesResponse,
  };
}


