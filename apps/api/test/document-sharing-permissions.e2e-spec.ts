import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { DocumentsModule } from '../src/documents/documents.module.js';
import { DocumentsService } from '../src/documents/documents.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PermissionService } from '../src/authorization/services/permission.service.js';

const secret = 'document-sharing-auth-test-secret';
type Actor = { id: string; permissions: string[] };
const actors = new Map<string, Actor>();

class SharingTestJwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: secret,
      issuer: 'edw-api',
      audience: 'edw-client',
    });
  }

  validate(payload: { sub: string }) {
    const actor = actors.get(payload.sub);
    return actor ? { id: actor.id, email: `${actor.id}@example.test` } : null;
  }
}

describe('document sharing permission routes (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  const service = {
    shareWithUsers: vi.fn().mockResolvedValue({ message: 'shared' }),
    searchShareRecipients: vi.fn().mockResolvedValue({ data: [] }),
    getDocumentShares: vi.fn().mockResolvedValue({ data: [] }),
    revokeUserShare: vi.fn().mockResolvedValue({ message: 'revoked' }),
    shareAll: vi.fn().mockResolvedValue({ message: 'shared all' }),
    unshareAll: vi.fn().mockResolvedValue({ message: 'unshared all' }),
    listVersionAudienceGrants: vi.fn().mockResolvedValue({ data: [] }),
    revokeVersionAudienceGrant: vi
      .fn()
      .mockResolvedValue({ message: 'grant revoked' }),
  };
  const hasAllPermissions = vi.fn(
    async (userId: string, requested: string[]) => {
      const actor = actors.get(userId);
      return (
        !!actor &&
        requested.every((permission) => actor.permissions.includes(permission))
      );
    },
  );

  beforeAll(async () => {
    actors.clear();
    actors.set('read-only', {
      id: 'read-only',
      permissions: ['document.read'],
    });
    actors.set('share-authorized', {
      id: 'share-authorized',
      permissions: ['document.share'],
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        DocumentsModule,
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret,
          signOptions: { issuer: 'edw-api', audience: 'edw-client' },
        }),
      ],
      providers: [SharingTestJwtStrategy],
    })
      .overrideProvider(DocumentsService)
      .useValue(service)
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(PermissionService)
      .useValue({ hasAllPermissions })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    jwt = moduleFixture.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
  });

  async function tokenFor(actorId: string) {
    return jwt.signAsync({ sub: actorId });
  }

  const endpoints = [
    {
      method: 'post',
      path: '/documents/doc/versions/ver/shares',
      body: { userIds: [] },
    },
    { method: 'get', path: '/documents/doc/share-recipients?search=ab' },
    { method: 'get', path: '/documents/doc/versions/ver/shares' },
    { method: 'delete', path: '/documents/doc/versions/ver/shares/user' },
    { method: 'post', path: '/documents/doc/versions/ver/share-all' },
    { method: 'delete', path: '/documents/doc/versions/ver/share-all' },
    { method: 'get', path: '/documents/doc/versions/ver/share-audiences' },
    { method: 'delete', path: '/documents/doc/versions/ver/share-all/grant' },
  ] as const;

  function execute(endpoint: (typeof endpoints)[number], token?: string) {
    let call = request(app.getHttpServer())[endpoint.method](endpoint.path);
    if ('body' in endpoint) call = call.send(endpoint.body) as typeof call;
    if (token)
      call = call.set('Authorization', `Bearer ${token}`) as typeof call;
    return call;
  }

  it('rejects anonymous requests on every direct-share and Share All endpoint', async () => {
    for (const endpoint of endpoints) await execute(endpoint).expect(401);
    expect(service.shareWithUsers).not.toHaveBeenCalled();
  });

  it('rejects document.read-only users on every sharing endpoint', async () => {
    const token = await tokenFor('read-only');
    for (const endpoint of endpoints)
      await execute(endpoint, token).expect(403);
    expect(service.shareWithUsers).not.toHaveBeenCalled();
    expect(service.shareAll).not.toHaveBeenCalled();
  });

  it('allows document.share through endpoint authorization', async () => {
    const token = await tokenFor('share-authorized');
    await execute(endpoints[0], token).expect(201);
    expect(service.shareWithUsers).toHaveBeenCalled();
  });
});
