import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { Test, TestingModule } from '@nestjs/testing';
import { ExtractJwt, Strategy } from 'passport-jwt';
import request from 'supertest';
import type { App } from 'supertest/types.js';

import { AuditLogService } from '../src/audit/audit-log.service.js';
import { PermissionService } from '../src/authorization/services/permission.service.js';
import { DepartmentsController } from '../src/departments/departments.controller.js';
import { DepartmentsService } from '../src/departments/departments.service.js';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/auth/guards/roles.guard.js';
import { PermissionsGuard } from '../src/auth/guards/permissions.guard.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const secret = 'departments-auth-test-secret';

type Actor = { id: string; roles: string[]; permissions: string[] };
const actors = new Map<string, Actor>();

class DepartmentsTestJwtStrategy extends PassportStrategy(Strategy) {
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

describe('Departments authorization (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  const findMany = vi.fn();
  const count = vi.fn();
  const hasAllPermissions = vi.fn(async (userId: string, requested: string[]) => {
    const actor = actors.get(userId);
    return !!actor && requested.every((permission) => actor.permissions.includes(permission));
  });

  beforeAll(async () => {
    actors.clear();
    actors.set('it-admin', {
      id: 'it-admin',
      roles: ['IT_SUPERADMIN'],
      permissions: ['department.read', 'department.create', 'department.update', 'approval.workflow.manage'],
    });
    actors.set('document-control', {
      id: 'document-control',
      roles: ['DOCUMENT_CONTROL'],
      permissions: ['approval.workflow.manage'],
    });
    actors.set('document-control-with-department-read', {
      id: 'document-control-with-department-read',
      roles: ['DOCUMENT_CONTROL'],
      permissions: ['department.read', 'approval.workflow.manage'],
    });
    actors.set('it-without-department-read', {
      id: 'it-without-department-read',
      roles: ['IT_SUPERADMIN'],
      permissions: ['approval.workflow.manage'],
    });
    actors.set('document-control-no-workflow-permission', {
      id: 'document-control-no-workflow-permission',
      roles: ['DOCUMENT_CONTROL'],
      permissions: [],
    });
    actors.set('user-with-workflow-permission', {
      id: 'user-with-workflow-permission',
      roles: ['USER'],
      permissions: ['approval.workflow.manage'],
    });

    findMany.mockImplementation(async (args: Record<string, unknown>) => {
      if ('select' in args) {
        return [{ id: 'department-a', code: 'A', name: 'Department A' }];
      }
      return [{
        id: 'department-a',
        code: 'A',
        name: 'Department A',
        isActive: true,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        _count: { users: 3, documents: 4 },
      }];
    });
    count.mockResolvedValue(1);

    const prisma = {
      user: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const actor = actors.get(where.id);
          return actor
            ? { isActive: true, userRoles: actor.roles.map((code) => ({ role: { code } })) }
            : null;
        }),
      },
      department: { findMany, count },
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret,
          signOptions: { issuer: 'edw-api', audience: 'edw-client' },
        }),
      ],
      controllers: [DepartmentsController],
      providers: [
        DepartmentsTestJwtStrategy,
        DepartmentsService,
        JwtAuthGuard,
        RolesGuard,
        PermissionsGuard,
        { provide: AuditLogService, useValue: { log: vi.fn() } },
        { provide: PrismaService, useValue: prisma },
        { provide: PermissionService, useValue: { hasAllPermissions } },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    jwt = moduleFixture.get(JwtService);
  });

  afterAll(async () => {
    await app?.close();
  });

  async function tokenFor(actorId: string) {
    return jwt.signAsync({ sub: actorId });
  }

  it('allows Document Control to load workflow options with only minimum fields', async () => {
    const token = await tokenFor('document-control');
    const response = await request(app.getHttpServer())
      .get('/departments/workflow-options')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body).toEqual({
      data: [{ id: 'department-a', code: 'A', name: 'Department A' }],
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true },
    });
    expect(JSON.stringify(response.body)).not.toMatch(/summary|_count|users|documents|isActive/);
  });

  it('rejects anonymous, missing-permission, and non-allowlisted users on workflow options', async () => {
    await request(app.getHttpServer()).get('/departments/workflow-options').expect(401);

    const noPermissionToken = await tokenFor('document-control-no-workflow-permission');
    await request(app.getHttpServer())
      .get('/departments/workflow-options')
      .set('Authorization', `Bearer ${noPermissionToken}`)
      .expect(403);

    const wrongRoleToken = await tokenFor('user-with-workflow-permission');
    await request(app.getHttpServer())
      .get('/departments/workflow-options')
      .set('Authorization', `Bearer ${wrongRoleToken}`)
      .expect(403);
  });

  it('keeps administration data behind department.read and IT role authorization', async () => {
    const itToken = await tokenFor('it-admin');
    const response = await request(app.getHttpServer())
      .get('/departments?page=1&limit=10')
      .set('Authorization', `Bearer ${itToken}`)
      .expect(200);
    expect(response.body.data[0]._count).toEqual({ users: 3, documents: 4 });
    expect(response.body.summary).toEqual({ total: 1, active: 1, inactive: 1 });

    const dcToken = await tokenFor('document-control');
    await request(app.getHttpServer())
      .get('/departments?page=1&limit=10')
      .set('Authorization', `Bearer ${dcToken}`)
      .expect(403);

    const dcWithReadToken = await tokenFor('document-control-with-department-read');
    await request(app.getHttpServer())
      .get('/departments?page=1&limit=10')
      .set('Authorization', `Bearer ${dcWithReadToken}`)
      .expect(403);

    const itWithoutReadToken = await tokenFor('it-without-department-read');
    await request(app.getHttpServer())
      .get('/departments?page=1&limit=10')
      .set('Authorization', `Bearer ${itWithoutReadToken}`)
      .expect(403);
  });

  it('keeps Department Control workflow options separate from administration data', async () => {
    const token = await tokenFor('document-control');
    findMany.mockClear();
    count.mockClear();

    await request(app.getHttpServer())
      .get('/departments/workflow-options')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(count).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0]).toHaveProperty('select');
  });
});
