export type DepartmentStatus = "ALL" | "ACTIVE" | "INACTIVE";

export interface ManagedDepartment {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count: {
    users: number;
    documents: number;
  };
}

export interface DepartmentPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface DepartmentListResponse {
  data: ManagedDepartment[];
  meta: DepartmentPaginationMeta;
  summary: {
    total: number;
    active: number;
    inactive: number;
  };
}

export interface DepartmentDetailResponse {
  data: ManagedDepartment;
}

export interface CreateDepartmentPayload {
  code: string;
  name: string;
}

export interface UpdateDepartmentPayload {
  code?: string;
  name?: string;
}

export interface UpdateDepartmentStatusPayload {
  isActive: boolean;
}
