export interface ComparisonDocument {
  id: string;
  documentNumber: string;
  title: string;
  updatedAt: string;
  currentMajorVersion: number;
  currentMinorVersion: number;
  documentType: { id: string; name: string; code: string };
  department: { id: string; name: string; code: string } | null;
  _count: { versions: number };
}

export interface ComparisonVersion {
  id: string;
  majorVersion: number;
  minorVersion: number;
  isOriginal: boolean;
  originalFileName: string;
  mimeType: string;
  fileSize: string;
  createdAt: string;
  uploadedBy: { id: string; fullName: string };
  label: string;
  comparisonSupported: boolean;
}

export interface ComparisonResult {
  documentId: string;
  fromVersion: {
    id: string;
    label: string;
    fileName: string;
    mimeType: string;
    createdAt: string;
    documentDate: string | null;
    uploadedBy: { id: string; fullName: string };
  };
  toVersion: ComparisonResult["fromVersion"];
  summary: { added: number; removed: number; modified: number; unchanged: number };
  changes: Array<{
    type: "added" | "removed" | "modified" | "unchanged";
    fromText: string | null;
    toText: string | null;
  }>;
}

export interface ComparisonDocumentPage {
  data: ComparisonDocument[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}
