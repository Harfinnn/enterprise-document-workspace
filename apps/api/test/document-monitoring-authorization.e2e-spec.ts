import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { DocumentsModule } from '../src/documents/documents.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PermissionService } from '../src/authorization/services/permission.service.js';

const secret = 'document-monitoring-auth-test-secret';

type Actor = {
  id: string;
  roles: string[];
  permissions: string[];
  departmentId: string | null;
};

const actors = new Map<string, Actor>();

class MonitoringTestJwtStrategy extends PassportStrategy(Strategy) {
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
      id: actor.id,
      email: `${actor.id}@example.test`,
      roles: actor.roles,
      permissions: actor.permissions,
      mustChangePassword: false,
    };
  }
}

describe('Document monitoring authorization (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn> };
    document: {
      count: ReturnType<typeof vi.fn>;
      groupBy: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
    };
    department: { findMany: ReturnType<typeof vi.fn> };
  };
  const hasAllPermissions = vi.fn(async (userId: string, requested: string[]) => {
    const actor = actors.get(userId);
    return !!actor && requested.every((permission) => actor.permissions.includes(permission));
  });

  beforeAll(async () => {
    actors.clear();
    actors.set('management-authorized', {
      id: 'management-authorized',
      roles: ['MANAGEMENT'],
      permissions: ['organizational-insights.read'],
      departmentId: 'department-a',
    });
    actors.set('management-no-permission', {
      id: 'management-no-permission',
      roles: ['MANAGEMENT'],
      permissions: [],
      departmentId: 'department-a',
    });
    actors.set('department-head-b', {
      id: 'department-head-b',
      roles: ['DEPARTMENT_HEAD'],
      permissions: ['organizational-insights.read'],
      departmentId: 'department-b',
    });

    prisma = {
      user: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const actor = actors.get(where.id);
          return actor
            ? {
                isActive: true,
                userRoles: actor.roles.map((code) => ({ role: { code } })),
              }
            : null;
        }),
      },
      document: {
        count: vi.fn().mockResolvedValue(0),
        groupBy: vi.fn().mockResolvedValue([]),
        findMany: vi.fn().mockResolvedValue([]),
      },
      department: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'department-a', code: 'A', name: 'Department A' },
        ]),
      },
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        DocumentsModule,
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret,
          signOptions: { issuer: 'edw-api', audience: 'edw-client' },
        }),
      ],
      providers: [MonitoringTestJwtStrategy],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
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

  async function bearerFor(actorId: string) {
    return jwt.signAsync({ sub: actorId });
  }

  const routes = [
    '/documents/monitoring/statistics',
    '/documents/monitoring/departments',
    '/documents/monitoring?page=1&limit=10',
  ];

  it('rejects anonymous requests on all monitoring endpoints', async () => {
    for (const route of routes) {
      await request(app.getHttpServer()).get(route).expect(401);
    }
  });

  it('rejects a Management user without organizational-insights.read', async () => {
    const token = await bearerFor('management-no-permission');
    for (const route of routes) {
      await request(app.getHttpServer())
        .get(route)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    }
    expect(prisma.document.count).not.toHaveBeenCalled();
    expect(prisma.document.findMany).not.toHaveBeenCalled();
  });

  it('allows Management with permission on statistics, departments, and list', async () => {
    const token = await bearerFor('management-authorized');
    for (const route of routes) {
      await request(app.getHttpServer())
        .get(route)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
    }
    expect(prisma.document.count).toHaveBeenCalled();
    expect(prisma.department.findMany).toHaveBeenCalled();
    expect(prisma.document.findMany).toHaveBeenCalled();
  });

  it('does not expose organization-wide data to a user from another department', async () => {
    const token = await bearerFor('department-head-b');
    prisma.document.count.mockClear();
    prisma.document.findMany.mockClear();
    prisma.department.findMany.mockClear();

    for (const route of routes) {
      await request(app.getHttpServer())
        .get(route)
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    }
    expect(prisma.document.count).not.toHaveBeenCalled();
    expect(prisma.document.findMany).not.toHaveBeenCalled();
    expect(prisma.department.findMany).not.toHaveBeenCalled();
  });
});
