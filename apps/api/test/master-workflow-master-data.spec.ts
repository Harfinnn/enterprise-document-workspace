import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AccessControlController } from '../src/access-control/access-control.controller.js';
import { AccessControlService } from '../src/access-control/access-control.service.js';
import { RolesGuard } from '../src/auth/guards/roles.guard.js';
import { PermissionsGuard } from '../src/auth/guards/permissions.guard.js';
import { DepartmentsController } from '../src/departments/departments.controller.js';
import { DepartmentsService } from '../src/departments/departments.service.js';
import { DocumentTypesController } from '../src/documents-type/document-types.controller.js';
import { DocumentTypesService } from '../src/documents-type/document-types.service.js';
import { ApprovalsController } from '../src/approvals/approvals.controller.js';
import { PERMISSIONS_KEY } from '../src/auth/decorators/permissions.decorator.js';

type Actor = { id: string; roles: string[]; permissions: string[] };

function requestContext(handler: Function, controller: Function, actor: Actor) {
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user: actor }) }),
  } as unknown as ExecutionContext;
}

function makePermissionGuard(actor: Actor) {
  const permissionService = {
    hasAllPermissions: vi.fn(
      async (userId: string, required: string[]) =>
        userId === actor.id &&
        required.every((code) => actor.permissions.includes(code)),
    ),
  };
  return {
    guard: new PermissionsGuard(new Reflector(), permissionService as never),
    permissionService,
  };
}

describe('Master Workflow master-data authorization', () => {
  it('limits workflow role options to roles capable of approval and minimum fields', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'role-dc', code: 'DOCUMENT_CONTROL', name: 'Document Control' },
      ]);
    const service = new AccessControlService(
      { role: { findMany } } as never,
      {} as never,
      {} as never,
    );

    await expect(service.findWorkflowRoleOptions()).resolves.toEqual([
      { id: 'role-dc', code: 'DOCUMENT_CONTROL', name: 'Document Control' },
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: {
        rolePermissions: {
          some: { permission: { code: 'approval.execute' } },
        },
      },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true },
    });
  });

  it('serves only active workflow department options without administration data', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: 'department-1', code: 'FIN', name: 'Finance' },
      ]);
    const service = new DepartmentsService(
      { department: { findMany } } as never,
      {} as never,
    );

    await expect(service.getWorkflowOptions()).resolves.toEqual({
      data: [{ id: 'department-1', code: 'FIN', name: 'Finance' }],
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true },
    });
  });

  it('serves only active document-type workflow options without counts or summary', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([{ id: 'type-1', code: 'POLICY', name: 'Policy' }]);
    const service = new DocumentTypesService(
      { documentType: { findMany } } as never,
      {} as never,
    );

    await expect(service.getWorkflowOptions()).resolves.toEqual({
      data: [{ id: 'type-1', code: 'POLICY', name: 'Policy' }],
    });
    expect(findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true },
    });
  });

  it('allows DOCUMENT_CONTROL workflow options but keeps role and document-type administration restricted', async () => {
    const documentControl: Actor = {
      id: 'dc-1',
      roles: ['DOCUMENT_CONTROL'],
      permissions: [
        'approval.workflow.manage',
        'document-type.read',
        'document-type.create',
        'document-type.update',
      ],
    };
    const reflector = new Reflector();
    const roleGuard = new RolesGuard(reflector);
    const { guard: permissionGuard } = makePermissionGuard(documentControl);

    const roleOptionsContext = requestContext(
      AccessControlController.prototype.findWorkflowRoleOptions,
      AccessControlController,
      documentControl,
    );
    expect(roleGuard.canActivate(roleOptionsContext)).toBe(true);
    await expect(permissionGuard.canActivate(roleOptionsContext)).resolves.toBe(
      true,
    );

    const typeOptionsContext = requestContext(
      DocumentTypesController.prototype.getWorkflowOptions,
      DocumentTypesController,
      documentControl,
    );
    expect(roleGuard.canActivate(typeOptionsContext)).toBe(true);
    await expect(permissionGuard.canActivate(typeOptionsContext)).resolves.toBe(
      true,
    );

    const departmentOptionsContext = requestContext(
      DepartmentsController.prototype.getWorkflowOptions,
      DepartmentsController,
      documentControl,
    );
    expect(roleGuard.canActivate(departmentOptionsContext)).toBe(true);
    await expect(
      permissionGuard.canActivate(departmentOptionsContext),
    ).resolves.toBe(true);

    const roleAdminContext = requestContext(
      AccessControlController.prototype.findAllRoles,
      AccessControlController,
      documentControl,
    );
    expect(roleGuard.canActivate(roleAdminContext)).toBe(true);
    await expect(
      permissionGuard.canActivate(roleAdminContext),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const typeAdminContext = requestContext(
      DocumentTypesController.prototype.findAll,
      DocumentTypesController,
      documentControl,
    );
    expect(() => roleGuard.canActivate(typeAdminContext)).toThrow(
      ForbiddenException,
    );
  });

  it('requires both workflow role and permission, while IT_SUPERADMIN remains allowed', async () => {
    const reflector = new Reflector();
    const handler = AccessControlController.prototype.findWorkflowRoleOptions;
    const dcWithoutPermission: Actor = {
      id: 'dc-no-perm',
      roles: ['DOCUMENT_CONTROL'],
      permissions: [],
    };
    const noPermissionContext = requestContext(
      handler,
      AccessControlController,
      dcWithoutPermission,
    );
    expect(new RolesGuard(reflector).canActivate(noPermissionContext)).toBe(
      true,
    );
    await expect(
      makePermissionGuard(dcWithoutPermission).guard.canActivate(
        noPermissionContext,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const wrongRole: Actor = {
      id: 'user-workflow',
      roles: ['USER'],
      permissions: ['approval.workflow.manage'],
    };
    const wrongRoleContext = requestContext(
      handler,
      AccessControlController,
      wrongRole,
    );
    expect(() =>
      new RolesGuard(reflector).canActivate(wrongRoleContext),
    ).toThrow(ForbiddenException);

    const it: Actor = {
      id: 'it-admin',
      roles: ['IT_SUPERADMIN'],
      permissions: ['approval.workflow.manage'],
    };
    const itContext = requestContext(handler, AccessControlController, it);
    expect(new RolesGuard(reflector).canActivate(itContext)).toBe(true);
    await expect(
      makePermissionGuard(it).guard.canActivate(itContext),
    ).resolves.toBe(true);

    const itRoleAdmin: Actor = {
      ...it,
      permissions: ['role.read'],
    };
    const itRoleAdminContext = requestContext(
      AccessControlController.prototype.findAllRoles,
      AccessControlController,
      itRoleAdmin,
    );
    await expect(
      makePermissionGuard(itRoleAdmin).guard.canActivate(itRoleAdminContext),
    ).resolves.toBe(true);

    const itDocumentTypes: Actor = {
      ...it,
      permissions: ['document-type.read'],
    };
    const itDocumentTypesContext = requestContext(
      DocumentTypesController.prototype.findAll,
      DocumentTypesController,
      itDocumentTypes,
    );
    expect(new RolesGuard(reflector).canActivate(itDocumentTypesContext)).toBe(
      true,
    );
    await expect(
      makePermissionGuard(itDocumentTypes).guard.canActivate(
        itDocumentTypesContext,
      ),
    ).resolves.toBe(true);
  });

  it('preserves workflow create and update authorization', async () => {
    const requiredWorkflowPermission = ['approval.workflow.manage'];
    const createWorkflow = ApprovalsController.prototype.createWorkflow;
    const updateWorkflow = ApprovalsController.prototype.updateWorkflow;
    const archiveWorkflow = ApprovalsController.prototype.archiveWorkflow;
    expect(Reflect.getMetadata(PERMISSIONS_KEY, createWorkflow)).toEqual(
      requiredWorkflowPermission,
    );
    expect(Reflect.getMetadata(PERMISSIONS_KEY, updateWorkflow)).toEqual(
      requiredWorkflowPermission,
    );
    expect(Reflect.getMetadata(PERMISSIONS_KEY, archiveWorkflow)).toEqual(
      requiredWorkflowPermission,
    );

    const documentControl: Actor = {
      id: 'dc-1',
      roles: ['DOCUMENT_CONTROL'],
      permissions: [
        'approval.workflow.manage',
        'document-type.read',
        'document-type.create',
        'document-type.update',
      ],
    };
    const guard = makePermissionGuard(documentControl).guard;
    await expect(
      guard.canActivate(
        requestContext(createWorkflow, ApprovalsController, documentControl),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        requestContext(updateWorkflow, ApprovalsController, documentControl),
      ),
    ).resolves.toBe(true);

    const userWithoutPermission: Actor = {
      id: 'ordinary-user',
      roles: ['USER'],
      permissions: [],
    };
    const deniedGuard = makePermissionGuard(userWithoutPermission).guard;
    await expect(
      deniedGuard.canActivate(
        requestContext(
          archiveWorkflow,
          ApprovalsController,
          userWithoutPermission,
        ),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
