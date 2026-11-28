
import axios from "axios";

import type {
  DepartmentListResponse,
  DepartmentDetailResponse,
  CreateDepartmentPayload,
  UpdateDepartmentPayload,
} from "./department-management.types";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

function getAuthConfig() {
  const accessToken = sessionStorage.getItem("edw_access_token");

  return {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  };
}

export async function getDepartments(
  page = 1,
  limit = 10,
  search?: string,
  status?: "ACTIVE" | "INACTIVE",
): Promise<DepartmentListResponse> {
  const response = await axios.get<DepartmentListResponse>(
    `${API_URL}/departments`,
    {
      ...getAuthConfig(),
      params: {
        page,
        limit,
        ...(search?.trim() ? { search: search.trim() } : {}),
        ...(status ? { status } : {}),
      },
    },
  );

  return response.data;
}

export async function getDepartmentDetail(
  id: string,
): Promise<DepartmentDetailResponse> {
  const response = await axios.get<DepartmentDetailResponse>(
    `${API_URL}/departments/${id}`,
    getAuthConfig(),
  );

  return response.data;
}

export async function createDepartment(
  payload: CreateDepartmentPayload,
) {
  const response = await axios.post(
    `${API_URL}/departments`,
    payload,
    getAuthConfig(),
  );

  return response.data;
}

export async function updateDepartment(
  id: string,
  payload: UpdateDepartmentPayload,
) {
  const response = await axios.patch(
    `${API_URL}/departments/${id}`,
    payload,
    getAuthConfig(),
  );

  return response.data;
}

export async function updateDepartmentStatus(
  id: string,
  isActive: boolean,
) {
  const response = await axios.patch(
    `${API_URL}/departments/${id}/status`,
    { isActive },
    getAuthConfig(),
  );

  return response.data;
}
