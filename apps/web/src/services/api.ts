import axios, { type AxiosError, type AxiosRequestConfig } from "axios";

export const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

interface RefreshResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshTokenExpiresAt: string;
}

let refreshPromise: Promise<string | null> | null = null;
let profileSyncPromise: Promise<ProfileSyncResult> | null = null;
let profileSyncHandler:
  | ((accessToken: string) => Promise<ProfileSyncResult>)
  | null = null;

export type ProfileSyncResult =
  | "synced"
  | "expired"
  | "password-change-required"
  | "unavailable";

export function registerProfileSyncHandler(
  handler: (accessToken: string) => Promise<ProfileSyncResult>,
) {
  profileSyncHandler = handler;
  return () => {
    if (profileSyncHandler === handler) profileSyncHandler = null;
  };
}

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = sessionStorage.getItem("edw_refresh_token");

  if (!refreshToken) return null;

  try {
    const response = await fetch(`${API_URL}/auth/refresh`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.ok) return null;

    const data: RefreshResponse = await response.json();

    if (!data.accessToken || !data.refreshToken) return null;

    sessionStorage.setItem("edw_access_token", data.accessToken);
    sessionStorage.setItem("edw_refresh_token", data.refreshToken);

    // Beri tahu koneksi realtime bahwa access token telah diperbarui.
    window.dispatchEvent(
      new CustomEvent("edw:access-token-updated", {
        detail: { accessToken: data.accessToken },
      }),
    );

    return data.accessToken;
  } catch {
    return null;
  }
}

function isProfileRequest(input: RequestInfo | URL) {
  const path = String(input).split("?")[0];
  return path.endsWith("/auth/me");
}

async function syncProfileAfterRefresh(accessToken: string) {
  if (!profileSyncHandler) return "synced" as const;

  if (!profileSyncPromise) {
    profileSyncPromise = profileSyncHandler(accessToken).finally(() => {
      profileSyncPromise = null;
    });
  }

  return profileSyncPromise;
}

export function installAxiosSessionRefreshInterceptor() {
  const interceptorId = axios.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const config = error.config as
        | (AxiosRequestConfig & { _edwSessionRetry?: boolean })
        | undefined;
      const requestUrl = config ? axios.getUri(config) : "";
      const isPublicEndpoint = [
        "/auth/login",
        "/auth/refresh",
        "/auth/forgot-password",
        "/auth/reset-password",
        "/auth/activate-account",
        "/registration",
      ].some((path) => requestUrl.includes(path));

      if (
        error.response?.status !== 401 ||
        !config ||
        config._edwSessionRetry ||
        isPublicEndpoint
      ) {
        return Promise.reject(error);
      }

      config._edwSessionRetry = true;
      try {
        const headers = new Headers(config.headers as HeadersInit | undefined);
        const body = config.data as BodyInit | undefined;
        if (typeof FormData !== "undefined" && body instanceof FormData) {
          headers.delete("Content-Type");
        }

        const response = await apiFetch(requestUrl, {
          method: config.method?.toUpperCase() ?? "GET",
          headers,
          ...(body !== undefined ? { body } : {}),
        });
        const contentType = response.headers.get("content-type") ?? "";
        const text = await response.text();
        const data = text
          ? contentType.includes("application/json")
            ? JSON.parse(text)
            : text
          : null;

        if (!response.ok) {
          return Promise.reject({
            ...error,
            response: {
              ...error.response,
              status: response.status,
              statusText: response.statusText,
              headers: response.headers,
              data,
              config,
            },
          });
        }

        return {
          ...error.response,
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
          data,
          config,
          request: error.request,
        };
      } catch (retryError) {
        return Promise.reject(retryError);
      }
    },
  );

  return () => axios.interceptors.response.eject(interceptorId);
}

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
): Promise<Response> {
  const makeRequest = (token: string | null) => {
    const headers = new Headers(init.headers);

    if (token) {
      headers.set("Authorization", `Bearer ${token}`);
    }

    return fetch(input, {
      ...init,
      headers,
    });
  };

  const currentToken = sessionStorage.getItem("edw_access_token");

  let response = await makeRequest(currentToken);

  if (response.status !== 401) {
    return response;
  }

  if (!refreshPromise) {
    window.dispatchEvent(new Event("edw:session-sync-start"));
    refreshPromise = refreshAccessToken().finally(() => {
      refreshPromise = null;
    });
  }

  const newToken = await refreshPromise;

  if (!newToken) {
    window.dispatchEvent(new Event("edw:session-expired"));
    return response;
  }

  if (!isProfileRequest(input)) {
    const syncResult = await syncProfileAfterRefresh(newToken);
    if (syncResult === "expired") {
      window.dispatchEvent(new Event("edw:session-expired"));
      return response;
    }
    if (syncResult === "unavailable") {
      window.dispatchEvent(new Event("edw:profile-sync-failed"));
      return response;
    }
  }

  response = await makeRequest(newToken);

  if (response.status === 401) {
    window.dispatchEvent(new Event("edw:session-expired"));
  }

  return response;
}
