
export type DocumentTypeStatus = "ALL" | "ACTIVE" | "INACTIVE";

export interface ManagedDocumentType {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  _count: {
    documents: number;
    workflows: number;
  };
}

export interface CreateDocumentTypePayload {
  code: string;
  name: string;
  description?: string;
}

export interface DocumentTypeResponse {
  data: ManagedDocumentType[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  summary: {
    total: number;
    active: number;
    inactive: number;
  };
}
