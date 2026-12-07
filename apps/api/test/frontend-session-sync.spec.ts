import {
  apiFetch,
  registerProfileSyncHandler,
  type ProfileSyncResult,
} from '../../web/src/services/api.js';

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('frontend access-token refresh and profile synchronization', () => {
  const values = new Map<string, string>();
  let dispatch: ReturnType<typeof vi.fn>;
  let events: EventTarget;

  beforeEach(() => {
    values.clear();
    values.set('edw_access_token', 'old-access');
    values.set('edw_refresh_token', 'old-refresh');
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    events = new EventTarget();
    dispatch = vi.fn((event: Event) => events.dispatchEvent(event));
    vi.stubGlobal('window', { dispatchEvent: dispatch });
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('syncs the latest profile once before concurrent protected requests retry', async () => {
    let profile: { roles: string[]; permissions: string[] } = {
      roles: ['USER'],
      permissions: [],
    };
    const calls: string[] = [];
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push(url);
      const authorization = new Headers(init?.headers).get('Authorization');

      if (url.endsWith('/auth/refresh')) {
        return response({ accessToken: 'new-access', refreshToken: 'new-refresh' });
      }
      if (url.endsWith('/auth/me')) {
        expect(authorization).toBe('Bearer new-access');
        return response({
          user: { roles: ['USER', 'DOCUMENT_CONTROL'], permissions: ['document.version.read'] },
        });
      }
      if (authorization === 'Bearer old-access') return response({}, 401);
      if (authorization === 'Bearer new-access') {
        expect(profile.roles).toContain('DOCUMENT_CONTROL');
        expect(profile.permissions).toContain('document.version.read');
        return response({ ok: true });
      }
      return response({}, 401);
    });

    const unregister = registerProfileSyncHandler(async (accessToken) => {
      expect(accessToken).toBe('new-access');
      const profileResponse = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!profileResponse.ok) return 'expired' satisfies ProfileSyncResult;
      profile = (await profileResponse.json()).user;
      return 'synced';
    });

    try {
      const [first, second] = await Promise.all([
        apiFetch('/api/documents/one'),
        apiFetch('/api/documents/two'),
      ]);

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(calls.filter((url) => url.endsWith('/auth/refresh'))).toHaveLength(1);
      expect(calls.filter((url) => url.endsWith('/auth/me'))).toHaveLength(1);
      expect(values.get('edw_access_token')).toBe('new-access');
      expect(values.get('edw_refresh_token')).toBe('new-refresh');
    } finally {
      unregister();
    }
  });

  it('uses the refreshed /auth/me response itself during session restoration', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const authorization = new Headers(init?.headers).get('Authorization');
      if (url.endsWith('/auth/refresh')) {
        return response({ accessToken: 'restored-access', refreshToken: 'restored-refresh' });
      }
      if (authorization === 'Bearer old-access') return response({}, 401);
      if (url.endsWith('/auth/me') && authorization === 'Bearer restored-access') {
        return response({ user: { roles: ['IT_SUPERADMIN', 'MANAGEMENT'], permissions: ['user.read'] } });
      }
      return response({}, 401);
    });
    const handler = vi.fn(async () => 'synced' as const);
    const unregister = registerProfileSyncHandler(handler);

    try {
      const restored = await apiFetch('/api/auth/me');
      const { user } = await restored.json();
      expect(user.roles).toEqual(['IT_SUPERADMIN', 'MANAGEMENT']);
      expect(handler).not.toHaveBeenCalled();
      expect(restored.status).toBe(200);
    } finally {
      unregister();
    }
  });

  it('does not retry a protected request when profile revalidation says the token is invalid', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/auth/refresh')) {
        return response({ accessToken: 'new-access', refreshToken: 'new-refresh' });
      }
      if (url.endsWith('/auth/me')) return response({}, 401);
      return response({}, 401);
    });
    const unregister = registerProfileSyncHandler(async () => 'expired');
    const expired = vi.fn();
    events.addEventListener('edw:session-expired', expired);

    try {
      const result = await apiFetch('/api/users');
      expect(result.status).toBe(401);
      expect(expired).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/api/users'))).toHaveLength(1);
    } finally {
      unregister();
    }
  });
});
