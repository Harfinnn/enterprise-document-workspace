import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ForbiddenException, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

import { DashboardModule } from '../src/dashboard/dashboard.module.js';
import { DashboardService } from '../src/dashboard/dashboard.service.js';
import { AuditModule } from '../src/audit/audit.module.js';
import { AuditLogService } from '../src/audit/audit-log.service.js';
import { ApprovalsModule } from '../src/approvals/approvals.module.js';
import { ApprovalsService } from '../src/approvals/approvals.service.js';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../src/auth/guards/roles.guard.js';
import { PermissionsGuard } from '../src/auth/guards/permissions.guard.js';
import { PermissionService } from '../src/authorization/services/permission.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ApprovalsService as ApprovalsServiceType } from '../src/approvals/approvals.service.js';
import { AuditLogService as AuditLogServiceType } from '../src/audit/audit-log.service.js';
import { DocumentsService } from '../src/documents/documents.service.js';

const jwtSecret = 'guard-wiring-test-secret';

interface TestActor {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
  mustChangePassword: boolean;
  isActive: boolean;
  departmentId: string | null;
}

const actors = new Map<string, TestActor>();

class TestJwtStrategy extends PassportStrategy(Strategy) {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: jwtSecret,
      issuer: 'edw-api',
      audience: 'edw-client',
    });
  }

  validate(payload: { sub: string }) {
    const actor = actors.get(payload.sub);
    if (!actor) return null;
    return {
      id: actor.id,
      email: actor.email,
      roles: actor.roles,
      permissions: actor.permissions,
      mustChangePassword: actor.mustChangePassword,
    };
  }
}

describe('Authorization guard wiring (e2e)', () => {
  let app: INestApplication<App>;
  let jwt: JwtService;
  let dashboardService: { getOverview: ReturnType<typeof vi.fn> };
  let auditLogService: {
    getStatistics: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
  };
  let approvalsService: { submitApproval: ReturnType<typeof vi.fn> };
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn> };
  };

  beforeAll(async () => {
    actors.clear();
    actors.set('it-admin', {
      id: 'it-admin',
      email: 'it-admin@example.test',
      roles: ['IT_SUPERADMIN'],
      permissions: ['audit.read', 'approval.submit'],
      mustChangePassword: false,
      isActive: true,
      departmentId: 'department-1',
    });
    actors.set('document-control', {
      id: 'document-control',
      email: 'document-control@example.test',
      roles: ['DOCUMENT_CONTROL'],
      permissions: ['audit.read', 'approval.submit'],
      mustChangePassword: false,
      isActive: true,
      departmentId: 'department-1',
    });
    actors.set('department-head', {
      id: 'department-head',
      email: 'department-head@example.test',
      roles: ['DEPARTMENT_HEAD'],
      permissions: ['approval.submit'],
      mustChangePassword: false,
      isActive: true,
      departmentId: 'department-1',
    });
    actors.set('ordinary-user', {
      id: 'ordinary-user',
      email: 'ordinary@example.test',
      roles: ['USER'],
      permissions: ['audit.read', 'approval.submit'],
      mustChangePassword: false,
      isActive: true,
      departmentId: 'department-1',
    });
    actors.set('no-audit-permission', {
      id: 'no-audit-permission',
      email: 'no-audit@example.test',
      roles: ['DOCUMENT_CONTROL'],
      permissions: [],
      mustChangePassword: false,
      isActive: true,
      departmentId: 'department-1',
    });

    prisma = {
      user: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const actor = actors.get(where.id);
          if (!actor) return null;
          return {
            id: actor.id,
            email: actor.email,
            isActive: actor.isActive,
            mustChangePassword: actor.mustChangePassword,
            userRoles: actor.roles.map((code) => ({
              role: {
                code,
                rolePermissions: actor.permissions.map((code) => ({
                  permission: { code },
                })),
              },
            })),
          };
        }),
      },
    };
    dashboardService = { getOverview: vi.fn().mockResolvedValue({ ok: true }) };
    auditLogService = {
      getStatistics: vi.fn().mockResolvedValue({ ok: true }),
      findAll: vi.fn().mockResolvedValue({ data: [] }),
      findById: vi.fn().mockResolvedValue({ id: 'audit-entry' }),
    };
    approvalsService = {
      submitApproval: vi.fn().mockResolvedValue({ id: 'approval-request' }),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        DashboardModule,
        AuditModule,
        ApprovalsModule,
        PassportModule.register({ defaultStrategy: 'jwt' }),
        JwtModule.register({
          secret: jwtSecret,
          signOptions: { issuer: 'edw-api', audience: 'edw-client' },
        }),
      ],
      providers: [
        TestJwtStrategy,
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => jwtSecret },
        },
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(PermissionService)
      .useValue({
        hasAllPermissions: vi.fn(async (userId: string, required: string[]) =>
          (actors.get(userId)?.permissions ?? []).filter((permission) =>
            required.includes(permission),
          ).length === required.length,
        ),
      })
      .overrideProvider(DashboardService)
      .useValue(dashboardService)
      .overrideProvider(AuditLogService)
      .useValue(auditLogService)
      .overrideProvider(ApprovalsService)
      .useValue(approvalsService)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    jwt = moduleFixture.get(JwtService);
  });

  afterAll(async () => {
    await app.close();
    actors.clear();
  });

  async function token(actorId: string): Promise<string> {
    return jwt.signAsync({ sub: actorId, email: actors.get(actorId)?.email });
  }

  it('resolves each declared guard from its owning production module', () => {
    const dashboard = app.select(DashboardModule);
    const audit = app.select(AuditModule);
    const approvals = app.select(ApprovalsModule);

    expect(dashboard.get(JwtAuthGuard)).toBeInstanceOf(JwtAuthGuard);
    expect(dashboard.get(RolesGuard)).toBeInstanceOf(RolesGuard);
    expect(audit.get(JwtAuthGuard)).toBeInstanceOf(JwtAuthGuard);
    expect(audit.get(RolesGuard)).toBeInstanceOf(RolesGuard);
    expect(audit.get(PermissionsGuard)).toBeInstanceOf(PermissionsGuard);
    expect(approvals.get(JwtAuthGuard)).toBeInstanceOf(JwtAuthGuard);
    expect(approvals.get(RolesGuard)).toBeInstanceOf(RolesGuard);
    expect(approvals.get(PermissionsGuard)).toBeInstanceOf(PermissionsGuard);
  });

  describe('Dashboard GET /dashboard/overview', () => {
    it('rejects an anonymous request', async () => {
      await request(app.getHttpServer()).get('/dashboard/overview').expect(401);
      expect(dashboardService.getOverview).not.toHaveBeenCalled();
    });

    it('rejects an authenticated user without IT_SUPERADMIN role', async () => {
      await request(app.getHttpServer())
        .get('/dashboard/overview')
        .set('Authorization', `Bearer ${await token('ordinary-user')}`)
        .expect(403);
      expect(dashboardService.getOverview).not.toHaveBeenCalled();
    });

    it('allows an authenticated IT_SUPERADMIN', async () => {
      await request(app.getHttpServer())
        .get('/dashboard/overview')
        .set('Authorization', `Bearer ${await token('it-admin')}`)
        .expect(200)
        .expect(({ body }) => expect(body.data).toEqual({ ok: true }));
      expect(dashboardService.getOverview).toHaveBeenCalledOnce();
    });
  });

  describe('Audit GET /audit-logs', () => {
    it('rejects an anonymous request', async () => {
      await request(app.getHttpServer()).get('/audit-logs').expect(401);
      expect(auditLogService.findAll).not.toHaveBeenCalled();
    });

    it('rejects an authorized role without audit.read', async () => {
      await request(app.getHttpServer())
        .get('/audit-logs')
        .set('Authorization', `Bearer ${await token('no-audit-permission')}`)
        .expect(403);
      expect(auditLogService.findAll).not.toHaveBeenCalled();
    });

    it('allows a user with an allowed role and audit.read', async () => {
      await request(app.getHttpServer())
        .get('/audit-logs')
        .set('Authorization', `Bearer ${await token('document-control')}`)
        .expect(200)
        .expect(({ body }) => expect(body.data).toEqual([]));
      expect(auditLogService.findAll).toHaveBeenCalledOnce();
    });
  });

  describe('Approvals submit route', () => {
    const submitPath =
      '/approvals/documents/document-1/working-copies/copy-1/submit';
    const submitBody = {
      documentDate: '2026-12-04T00:00:00.000Z',
      revisionType: 'MINOR',
    };

    it('rejects a user who misses the DEPARTMENT_HEAD role metadata', async () => {
      await request(app.getHttpServer())
        .post(submitPath)
        .set('Authorization', `Bearer ${await token('document-control')}`)
        .send(submitBody)
        .expect(403);
      expect(approvalsService.submitApproval).not.toHaveBeenCalled();
    });

    it('runs the route for a Department Head with approval.submit', async () => {
      await request(app.getHttpServer())
        .post(submitPath)
        .set('Authorization', `Bearer ${await token('department-head')}`)
        .send(submitBody)
        .expect(201)
        .expect(({ body }) => expect(body).toEqual({ id: 'approval-request' }));
      expect(approvalsService.submitApproval).toHaveBeenCalledWith(
        'document-1',
        'copy-1',
        submitBody,
        'department-head',
      );
    });
  });
});

describe('ApprovalsService.submitApproval authorization constraints', () => {
  function serviceWith(prisma: Record<string, any>) {
    return new ApprovalsServiceType(
      prisma as any,
      {} as AuditLogServiceType,
      {} as DocumentsService,
    );
  }

  const dto = {
    documentDate: '2026-12-04T00:00:00.000Z',
    revisionType: 'MINOR',
  } as any;

  it('continues to reject a non-Department Head at the service boundary', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-1',
          isActive: true,
          departmentId: 'department-1',
          userRoles: [{ role: { code: 'DOCUMENT_CONTROL' } }],
        }),
      },
      workingCopy: { findFirst: vi.fn() },
    };

    await expect(
      serviceWith(prisma).submitApproval('document-1', 'copy-1', dto, 'user-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.workingCopy.findFirst).not.toHaveBeenCalled();
  });

  it('continues to enforce ownership/resource scope and workflow existence', async () => {
    const user = {
      id: 'department-head',
      isActive: true,
      departmentId: 'department-1',
      userRoles: [{ role: { code: 'DEPARTMENT_HEAD' } }],
    };
    const resourcePrisma = {
      user: { findUnique: vi.fn().mockResolvedValue(user) },
      workingCopy: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'copy-1',
          documentId: 'document-1',
          createdById: 'department-head',
          status: 'DRAFT',
          document: {
            id: 'document-1',
            workspaceType: 'PERSONAL',
            ownerId: 'another-user',
            departmentId: null,
            documentTypeId: 'type-1',
          },
        }),
      },
      approvalWorkflow: { findMany: vi.fn() },
    };
    await expect(
      serviceWith(resourcePrisma).submitApproval(
        'document-1',
        'copy-1',
        dto,
        'department-head',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(resourcePrisma.approvalWorkflow.findMany).not.toHaveBeenCalled();

    const workflowPrisma = {
      user: { findUnique: vi.fn().mockResolvedValue(user) },
      workingCopy: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'copy-1',
          documentId: 'document-1',
          createdById: 'department-head',
          status: 'DRAFT',
          document: {
            id: 'document-1',
            workspaceType: 'PERSONAL',
            ownerId: 'department-head',
            departmentId: null,
            documentTypeId: 'type-1',
          },
        }),
      },
      approvalWorkflow: { findMany: vi.fn().mockResolvedValue([]) },
    };
    await expect(
      serviceWith(workflowPrisma).submitApproval(
        'document-1',
        'copy-1',
        dto,
        'department-head',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
