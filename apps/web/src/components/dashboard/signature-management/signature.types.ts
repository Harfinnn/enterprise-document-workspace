export type SignatureRequestStatus =
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "NEEDS_CORRECTION"
  | "PENDING_MANAGEMENT_REVIEW"
  | "APPROVED_FOR_SIGNATURE"
  | "IN_SIGNATURE"
  | "COMPLETED"
  | "FINALIZING"
  | "FINALIZATION_FAILED"
  | "REJECTED"
  | "CANCELLED";

export type SignatureSignerStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED";

export interface SignaturePagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface SignaturePaginatedResponse<T> {
  data: T[];
  meta: SignaturePagination;
}

export interface SignatureDocument {
  id: string;
  documentNumber: string;
  title: string;
}

export interface SignatureRequester {
  id: string;
  fullName?: string;
  employeeNo?: string | null;
}

export interface SignatureProposedSigner {
  id: string;
  stepOrder: number;
  signer: {
    id: string;
    fullName: string;
    employeeNo: string | null;
    department: {
      id: string;
      name: string;
    } | null;
  };
}

export interface IncomingSignatureRequest {
  id: string;
  requestNumber: string;
  status: SignatureRequestStatus;
  requestNote: string | null;
  submittedAt: string;
  documentMajorVersion: number;
  documentMinorVersion: number;
  document: SignatureDocument;
  requester: {
    id: string;
  };
}

export interface SignatureRequestSigner {
  id: string;
  user: {
    id: string;
    fullName: string;
    employeeNo: string | null;
    department?: {
      id: string;
      name: string;
    } | null;
  };
  status: SignatureSignerStatus;
  decisionNote: string | null;
  actedAt: string | null;
  assignedAt: string;
  signature: {
    recorded: boolean;
    checksum: string;
    profileId: string | null;
  } | null;
}

export interface SignatureRequestDetail {
  id: string;
  requesterId: string;
  requestNumber: string;
  reviewedById: string | null;
  status: SignatureRequestStatus;

  requestNote: string | null;
  reviewNote: string | null;

  submittedAt: string;
  reviewedAt: string | null;
  forwardedAt: string | null;
  completedAt: string | null;

  documentMajorVersion: number;
  documentMinorVersion: number;

  snapshotFileName: string;
  snapshotMimeType: string;
  snapshotFileSize: number | string;
  snapshotChecksum: string;

  document: SignatureDocument;

  // Exact submitted document version; Incoming preview must never pick latest.
  documentVersion: {
    id: string;
    majorVersion: number;
    minorVersion: number;
    originalFileName: string;
    mimeType: string;
  } | null;

  requester: {
    id: string;
    fullName: string;
    employeeNo: string | null;
    department: {
      id: string;
      name: string;
    } | null;
  };

  proposedSigners: SignatureProposedSigner[];

  // Final signatory yang ditetapkan oleh Document Control
  signers: SignatureRequestSigner[];
}

export interface SignatureRequestDetailResponse {
  data: SignatureRequestDetail;
}

export interface MySignatureTask {
  id: string;
  status: SignatureSignerStatus;
  createdAt: string;
  signatureRequest: {
    id: string;
    requestNumber: string;
    status: SignatureRequestStatus;
    requestNote: string | null;
    documentMajorVersion: number;
    documentMinorVersion: number;
    snapshotFileName: string;
    snapshotMimeType: string;
    document: SignatureDocument;
    requester: SignatureRequester;
  };
}

export interface ManagementReviewTask {
  id: string;
  requestNumber: string;
  status: "PENDING_MANAGEMENT_REVIEW";
  managementReviewStatus: "PENDING";
  managementReviewNote: string | null;
  forwardedAt: string | null;
  requestNote: string | null;
  documentMajorVersion: number;
  documentMinorVersion: number;
  snapshotFileName: string;
  snapshotMimeType: string;

  document: {
    id: string;
    documentNumber: string;
    title: string;
  };

  requester: {
    id: string;
    fullName: string;
    employeeNo: string | null;
  };

  signers: {
    id: string;
    signerUserId: string;
    status: SignatureSignerStatus;
    stepOrder: number;
    signer: {
      id: string;
      fullName: string;
      employeeNo: string | null;
    };
  }[];
}

export interface SignatureHistoryListItem {
  id: string;
  requestNumber: string;
  status: SignatureRequestStatus;
  requestNote: string | null;

  submittedAt: string;
  reviewedAt: string | null;
  completedAt: string | null;

  documentMajorVersion: number;
  documentMinorVersion: number;

  document: SignatureDocument;

  requester: {
    id: string;
    fullName: string;
    employeeNo: string | null;
  };

  reviewedBy: {
    id: string;
    fullName: string;
    employeeNo: string | null;
  } | null;

  proposedSigners: SignatureProposedSigner[];

  signers: {
    id: string;
    status: SignatureSignerStatus;
    actedAt: string | null;
    signer: {
      id: string;
      fullName: string;
      employeeNo: string | null;
    };
  }[];
}

export type SignatureHistoryListResponse =
  SignaturePaginatedResponse<SignatureHistoryListItem>;

export interface SignatureHistoryDetail {
  id: string;
  requestNumber: string;
  status: SignatureRequestStatus;

  document: {
    id: string;
    documentNumber: string;
    title: string;
    majorVersion: number;
    minorVersion: number;
  };

  requester: {
    id: string;
    fullName: string;
    employeeNo: string | null;
  };

  reviewer: {
    id: string;
    fullName: string;
    employeeNo: string | null;
  } | null;

  proposedSigners: {
    id: string;
    stepOrder: number;
    signerUserId: string;
    user: {
      id: string;
      fullName: string;
      employeeNo: string | null;
    };
  }[];

  notes: {
    request: string | null;
    review: string | null;
  };

  cancellation: {
    cancelledAt: string | null;
    cancelledBy: {
      id: string;
      fullName: string;
    } | null;
    reason: string | null;
  } | null;

  timeline: {
    submittedAt: string;
    reviewedAt: string | null;
    forwardedAt: string | null;
    completedAt: string | null;
    cancelledAt: string | null;
  };

  signers: SignatureRequestSigner[];
  normalizedPdf: {
    checksumSha256: string;
    pageCount: number;
    pages: {
      pageIndex: number;
      width: number;
      height: number;
      rotation: number;
      cropBox: { x: number; y: number; width: number; height: number };
    }[];
    converterName: string;
    converterVersion: string;
    normalizedAt: string;
  } | null;
  signerPlacements: SignatureStoredPlacement[];
  qrPlacement: SignatureStoredQrPlacement | null;
}

export interface SignatureStoredPlacement {
  signerUserId: string;
  placementMode: "OVERLAY" | "APPENDIX";
  visualOrder: number;
  pageIndex: number | null;
  x: number | null;
  y: number | null;
  width: number | null;
  height: number | null;
  pageWidth: number | null;
  pageHeight: number | null;
  pageRotation: number | null;
  cropBox: { x: number; y: number; width: number; height: number } | null;
  sourceSnapshotChecksum: string;
  coordinateVersion: number;
}

export interface SignatureStoredQrPlacement extends Omit<
  SignatureStoredPlacement,
  "signerUserId" | "visualOrder" | "placementMode"
> {
  placementMode: "AUTO" | "APPENDIX" | "MANUAL";
}

export interface SignatureHistoryDetailResponse {
  data: SignatureHistoryDetail;
}

export interface SignatureHistorySigner {
  id: string;
  status: SignatureSignerStatus;
  decisionNote: string | null;
  actedAt: string | null;
  createdAt: string;
  signatureSnapshotChecksum: string | null;
  signer: {
    id: string;
    fullName: string;
    employeeNo: string | null;
    department?: {
      id: string;
      name: string;
    } | null;
  };
}

export type SignatureManagementTab =
  | "submit"
  | "incoming"
  | "management-review"
  | "tasks"
  | "history"
  | "profile";
