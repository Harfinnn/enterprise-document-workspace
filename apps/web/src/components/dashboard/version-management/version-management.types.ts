export type ManagedVersion = {
  id: string;
  majorVersion: number;
  minorVersion: number;
  isOriginal: boolean;
  isObsolete: boolean;
  sharedToAllAt?: string | null;
  obsoleteAt: string | null;
  obsoleteReason: string | null;
  originalFileName: string;
  mimeType: string;
  fileSize: string;
  documentDate: string | null;
  expiredAt: string | null;
  changeNotes: string | null;
  createdAt: string;
  uploadedBy: { id: string; fullName: string } | null;
};

export type VersionManagementDocument = {
  id: string;
  ownerId: string;
  workspaceType: "PERSONAL" | "DEPARTMENT" | "GLOBAL";
  departmentId: string | null;
  documentNumber: string;
  title: string;
  description: string | null;
  status: string;
  updatedAt: string;
  currentMajorVersion: number;
  currentMinorVersion: number;
  documentType: { id: string; name: string; code: string };
  department: { id: string; name: string; code: string } | null;
  versions: ManagedVersion[];
};
