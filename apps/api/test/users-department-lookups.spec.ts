import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AuditLogService } from '../src/audit/audit-log.service.js';
import { PermissionService } from '../src/authorization/services/permission.service.js';
import { AntiLockoutService } from '../src/authorization/services/anti-lockout.service.js';
import { RolesGuard } from '../src/auth/guards/roles.guard.js';
import { PermissionsGuard } from '../src/auth/guards/permissions.guard.js';
import { EmailService } from '../src/email/email.service.js';
import { EmailTemplateService } from '../src/email/email-template.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { UsersController } from '../src/users/users.controller.js';
import { UsersService } from '../src/users/users.service.js';

type Actor = { id: string; roles: string[]; permissions: string[] };

describe('Users department lookup authorization', () => {
  const actors = new Map<string, Actor>();
  const findMany = vi.fn().mockResolvedValue([
    { id: 'department-a', code: 'A', name: 'Department A' },
  ]);
  const hasAllPermissions = vi.fn(async (userId: string, requested: string[]) => {
    const actor = actors.get(userId);
    return !!actor && requested.every((permission) => actor.permissions.includes(permission));
  });
  let rolesGuard: RolesGuard;
  let permissionsGuard: PermissionsGuard;
  let controller: UsersController;

  beforeEach(() => {
    actors.clear();
    actors.set('it-user-reader', { id: 'it-user-reader', roles: ['IT_SUPERADMIN'], permissions: ['user.read'] });
    actors.set('it-no-user-reader', { id: 'it-no-user-reader', roles: ['IT_SUPERADMIN'], permissions: ['document.upload'] });
    actors.set('it-no-upload', { id: 'it-no-upload', roles: ['IT_SUPERADMIN'], permissions: ['user.read'] });
    actors.set('dc-uploader', { id: 'dc-uploader', roles: ['DOCUMENT_CONTROL'], permissions: ['document.upload'] });
    actors.set('dc-no-uploader', { id: 'dc-no-uploader', roles: ['DOCUMENT_CONTROL'], permissions: ['user.read'] });
    actors.set('user-uploader', { id: 'user-uploader', roles: ['USER'], permissions: ['document.upload', 'user.read'] });

    const prisma = { department: { findMany } } as unknown as PrismaService;
    const service = new UsersService(
      prisma,
      {} as AuditLogService,
      {} as EmailService,
      {} as EmailTemplateService,
      {} as AntiLockoutService,
    );
    controller = new UsersController(service);
    const reflector = new Reflector();
    rolesGuard = new RolesGuard(reflector);
    permissionsGuard = new PermissionsGuard(reflector, { hasAllPermissions } as unknown as PermissionService);
    hasAllPermissions.mockClear();
    findMany.mockClear();
  });

  async function authorize(methodName: 'findDepartments' | 'findDocumentUploadDepartments', actorId: string) {
    const actor = actors.get(actorId);
    if (!actor) throw new UnauthorizedException();
    const handler = UsersController.prototype[methodName];
    const context = {
      getHandler: () => handler,
      getClass: () => UsersController,
      switchToHttp: () => ({ getRequest: () => ({ user: actor }) }),
    } as never;
    if (!rolesGuard.canActivate(context)) throw new ForbiddenException();
    if (!(await permissionsGuard.canActivate(context))) throw new ForbiddenException();
  }

  it('requires user.read and IT role for User Management lookup', async () => {
    await expect(authorize('findDepartments', 'missing')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(authorize('findDepartments', 'it-no-user-reader')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(authorize('findDepartments', 'user-uploader')).rejects.toBeInstanceOf(ForbiddenException);
    await authorize('findDepartments', 'it-user-reader');
    await expect(controller.findDepartments()).resolves.toEqual({ data: [{ id: 'department-a', code: 'A', name: 'Department A' }] });
  });

  it('requires document.upload and IT/Document Control role for upload options', async () => {
    await authorize('findDocumentUploadDepartments', 'dc-uploader');
    await expect(controller.findDocumentUploadDepartments()).resolves.toEqual({ data: [{ id: 'department-a', code: 'A', name: 'Department A' }] });
    await expect(authorize('findDocumentUploadDepartments', 'it-no-upload')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(authorize('findDocumentUploadDepartments', 'user-uploader')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(authorize('findDocumentUploadDepartments', 'dc-no-uploader')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns only active department option fields without administration metadata', async () => {
    await authorize('findDocumentUploadDepartments', 'dc-uploader');
    await controller.findDocumentUploadDepartments();
    expect(findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true },
    });
  });
});
