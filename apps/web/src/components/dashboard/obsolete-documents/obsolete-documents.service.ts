
import axios from "axios";

const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

export interface ObsoleteDocument {
  id: string;
  majorVersion: number;
  minorVersion: number;
  originalFileName: string;
  isOriginal: boolean;
  isObsolete: boolean;
  obsoleteAt: string | null;
  obsoleteReason: string | null;

  obsoletedBy?: {
    id: string;
    fullName: string;
  } | null;

  document: {
    id: string;
    documentNumber: string;
    title: string;
    department?: {
      id: string;
      name: string;
    } | null;
    owner?: {
      id: string;
      fullName: string;
    } | null;
    documentType?: {
      id: string;
      name: string;
    } | null;
  };
}

export interface ObsoleteDocumentResponse {
  data: ObsoleteDocument[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export async function getObsoleteDocuments(
  page = 1,
  limit = 10,
  search = "",
): Promise<ObsoleteDocumentResponse> {
  const accessToken = sessionStorage.getItem("edw_access_token");

  const response = await axios.get<ObsoleteDocumentResponse>(
    `${API_URL}/documents/obsolete`,
    {
      params: {
        page,
        limit,
        ...(search.trim() ? { search: search.trim() } : {}),
      },
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  return response.data;
}
