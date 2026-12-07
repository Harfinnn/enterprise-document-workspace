import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AccessControlModule } from '../src/access-control/access-control.module.js';
import { AccessControlService } from '../src/access-control/access-control.service.js';
import { PermissionService } from '../src/authorization/services/permission.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const secret = 'access-control-permissions-test-secret';
const actors = new Map<
  string,
  { id: string; email: string; permissions: string[] }
>();

class AccessControlTestStrategy extends PassportStrategy(Strategy) {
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
    if (!actor) return null;
    return {
      ...actor,
      roles: ['CUSTOM_ACCESS_ADMIN'],
      mustChangePassword: false,
    };
  }
}

describe('Access Control permission authorization (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  const accessControl = {
    findAllRoles: vi.fn().mockResolvedValue([{ id: 'role-1' }]),
    assignRolePermissions: vi.fn().mockResolvedValue({ roleId: 'role-1' }),
  };

  beforeAll(async () => {
    actors.clear();
    actors.set('access-admin', {
      id: 'access-admin',
      email: 'access-admin@example.test',
      permissions: ['role.read', 'permission.read', 'role.permission.assign'],
    });
    actors.set('missing-role-read', {
      id: 'missing-role-read',
      email: 'missing-role-read@example.test',
      permissions: ['permission.read', 'role.permission.assign'],
    });
    actors.set('missing-assignment', {
      id: 'missing-assignment',
      email: 'missing-assignment@example.test',
      permissions: ['role.read', 'permission.read'],
    });

    const module = await Test.createTestingModule({
      imports: [
        AccessControlModule,
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret,
          signOptions: { issuer: 'edw-api', audience: 'edw-client' },
        }),
      ],
      providers: [
        AccessControlTestStrategy,
        { provide: ConfigService, useValue: { getOrThrow: () => secret } },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(PermissionService)
      .useValue({
        hasAllPermissions: vi.fn(async (userId: string, required: string[]) =>
          required.every((permission) =>
            actors.get(userId)?.permissions.includes(permission),
          ),
        ),
      })
      .overrideProvider(AccessControlService)
      .useValue(accessControl)
      .compile();

    app = module.createNestApplication();
    await app.init();
    jwt = module.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
    actors.clear();
  });

  async function token(id: string) {
    return jwt.signAsync({ sub: id, email: actors.get(id)?.email });
  }

  it('rejects anonymous access to the role catalog', async () => {
    await request(app.getHttpServer()).get('/access-control/roles').expect(401);
    expect(accessControl.findAllRoles).not.toHaveBeenCalled();
  });

  it('requires role.read for GET /access-control/roles', async () => {
    await request(app.getHttpServer())
      .get('/access-control/roles')
      .set('Authorization', `Bearer ${await token('missing-role-read')}`)
      .expect(403);
    expect(accessControl.findAllRoles).not.toHaveBeenCalled();
  });

  it('allows a non-IT role with role.read to use Role Management', async () => {
    await request(app.getHttpServer())
      .get('/access-control/roles')
      .set('Authorization', `Bearer ${await token('access-admin')}`)
      .expect(200)
      .expect(({ body }) => expect(body.data).toEqual([{ id: 'role-1' }]));
    expect(accessControl.findAllRoles).toHaveBeenCalledOnce();
  });

  it('requires role.permission.assign on the permission assignment endpoint', async () => {
    await request(app.getHttpServer())
      .put('/access-control/roles/role-1/permissions')
      .set('Authorization', `Bearer ${await token('missing-assignment')}`)
      .send({ permissionIds: [] })
      .expect(403);
    expect(accessControl.assignRolePermissions).not.toHaveBeenCalled();
  });

  it('allows a non-IT role with role.permission.assign to assign permissions', async () => {
    await request(app.getHttpServer())
      .put('/access-control/roles/role-1/permissions')
      .set('Authorization', `Bearer ${await token('access-admin')}`)
      .set('x-request-id', 'request-1')
      .send({ permissionIds: ['permission-1'] })
      .expect(200);
    expect(accessControl.assignRolePermissions).toHaveBeenCalledWith(
      'role-1',
      ['permission-1'],
      'access-admin',
      expect.objectContaining({ requestId: 'request-1' }),
    );
  });
});
