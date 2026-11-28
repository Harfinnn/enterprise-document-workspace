
const API_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:3000/api";

interface RefreshResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  refreshTokenExpiresAt: string;
}

let refreshPromise: Promise<string | null> | null = null;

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

    return data.accessToken;
  } catch {
    return null;
  }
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
    refreshPromise = refreshAccessToken().finally(() => {
      refreshPromise = null;
    });
  }

  const newToken = await refreshPromise;

  if (!newToken) {
    window.dispatchEvent(new Event("edw:session-expired"));
    return response;
  }

  response = await makeRequest(newToken);

  if (response.status === 401) {
    window.dispatchEvent(new Event("edw:session-expired"));
  }

  return response;
}
