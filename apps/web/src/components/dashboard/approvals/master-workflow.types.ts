export type WorkflowClassification =
  | "PUBLIC"
  | "INTERNAL"
  | "CONFIDENTIAL"
  | "HIGHLY_CONFIDENTIAL";

export type WorkflowDepartmentScope =
  | "DOCUMENT_DEPARTMENT"
  | "ANY_DEPARTMENT"
  | "SPECIFIC_DEPARTMENT";

export interface WorkflowDocumentType {
  id: string;
  code: string;
  name: string;
}

export interface WorkflowRole {
  id: string;
  code: string;
  name: string;
}

export interface WorkflowDepartment {
  id: string;
  code: string;
  name: string;
}

export interface WorkflowApprover {
  id: string;
  name: string;
  email: string;
  roles?: WorkflowRole[];
  department?: WorkflowDepartment | null;
}

export interface WorkflowStep {
  id?: string;
  stepOrder: number;
  name: string;
  actionType: "APPROVAL";
  approverRoleId?: string;
  approverRole?: WorkflowRole;
  assignedUserId?: string | null;
  assignedUser?: WorkflowApprover | null;
  departmentScope: WorkflowDepartmentScope;
  specificDepartmentId?: string | null;
  specificDepartment?: WorkflowDepartment | null;
}

export interface ApprovalWorkflow {
  id: string;
  name: string;
  description: string | null;
  version: number;
  isActive: boolean;
  appliesToAllDocumentTypes: boolean;
  createdAt: string;
  updatedAt: string;
  documentTypes: WorkflowDocumentType[];
  steps: WorkflowStep[];
  totalSteps: number;
  totalRequests: number;
  classifications: WorkflowClassification[];
}

export interface WorkflowListResponse {
  data: ApprovalWorkflow[];
  total: number;
}

export interface WorkflowDetailResponse {
  data: ApprovalWorkflow;
}

export interface WorkflowPayload {
  name: string;
  description?: string;
  classifications: WorkflowClassification[];
  appliesToAllDocumentTypes: boolean;
  documentTypeIds: string[];
  steps: {
    stepOrder: number;
    name: string;
    actionType: "APPROVAL";
    assignedUserId?: string;
    approverRoleId?: string;
    departmentScope: WorkflowDepartmentScope;
    specificDepartmentId?: string;
  }[];
}

export interface MasterDataResponse<T> {
  data: T[];
}
