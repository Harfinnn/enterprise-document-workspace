import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { AuditLogService } from '../audit/audit-log.service.js';
import { CreateRoleDto } from './dto/create-role.dto.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';
import { AntiLockoutService } from '../authorization/services/anti-lockout.service.js';
import { AuthorizationStateLockService } from '../authorization/services/authorization-state-lock.service.js';
import { normalizeRoleCode } from '../auth/role-code.js';

export interface AuthorizationMutationMetadata {
  requestId?: string;
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class AccessControlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly antiLockoutService: AntiLockoutService,
  ) {}

  async findAllRoles() {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        isSystem: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: {
            userRoles: true,
            rolePermissions: true,
          },
        },
      },
    });

    return roles.map((role) => ({
      id: role.id,
      code: normalizeRoleCode(role.code),
      name: role.name,
      description: role.description,
      isSystem: role.isSystem,
      userCount: role._count.userRoles,
      permissionCount: role._count.rolePermissions,
      createdAt: role.createdAt,
      updatedAt: role.updatedAt,
    }));
  }

  async findWorkflowRoleOptions() {
    return this.prisma.role.findMany({
      where: {
        rolePermissions: {
          some: {
            permission: { code: 'approval.execute' },
          },
        },
      },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
      },
    });
  }

  async findWorkflowApproverOptions() {
    const allowedRoleCodes = ['MANAGEMENT', 'DOCUMENT_CONTROL'];

    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        userRoles: {
          some: {
            role: {
              code: { in: allowedRoleCodes },
              rolePermissions: {
                some: {
                  permission: { code: 'approval.execute' },
                },
              },
            },
          },
        },
      },
      orderBy: { fullName: 'asc' },
      select: {
        id: true,
        fullName: true,
        email: true,
        department: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        userRoles: {
          where: {
            role: {
              code: { in: allowedRoleCodes },
              rolePermissions: {
                some: {
                  permission: { code: 'approval.execute' },
                },
              },
            },
          },
          select: {
            role: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
      },
    });

    return users.map((user) => ({
      id: user.id,
      name: user.fullName,
      email: user.email,
      roles: user.userRoles.map(({ role }) => role),
      department: user.department,
    }));
  }

  async findAllPermissions() {
    const permissions = await this.prisma.permission.findMany({
      orderBy: [{ module: 'asc' }, { code: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        module: true,
        description: true,
      },
    });

    return permissions;
  }

  async findRolePermissions(roleId: string) {
    const role = await this.prisma.role.findUnique({
      where: {
        id: roleId,
      },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        isSystem: true,
        rolePermissions: {
          select: {
            permission: {
              select: {
                id: true,
                code: true,
                name: true,
                module: true,
                description: true,
              },
            },
          },
        },
      },
    });

    if (!role) {
      throw new NotFoundException('Role tidak ditemukan.');
    }

    const permissions = role.rolePermissions
      .map((rp) => rp.permission)
      .sort((a, b) => {
        const moduleCompare = a.module.localeCompare(b.module);
        return moduleCompare !== 0
          ? moduleCompare
          : a.code.localeCompare(b.code);
      });

    return {
      role: {
        id: role.id,
        code: normalizeRoleCode(role.code),
        name: role.name,
        description: role.description,
        isSystem: role.isSystem,
      },
      permissions,
      permissionCount: permissions.length,
    };
  }

  async assignRolePermissions(
    roleId: string,
    permissionIds: string[],
    actorUserId: string,
    metadata: AuthorizationMutationMetadata = {},
  ) {
    const uniquePermissionIds = [...new Set(permissionIds)];
    const outcome = await this.prisma.$transaction(async (tx) => {
      await AuthorizationStateLockService.acquire(tx, {
        operation: 'access_control.assign_role_permissions',
        requestId: metadata.requestId,
      });

      const currentRole = await tx.role.findUnique({
        where: {
          id: roleId,
        },
        select: {
          id: true,
          code: true,
          name: true,
        },
      });

      if (!currentRole) {
        throw new NotFoundException('Role tidak ditemukan.');
      }

      const permissions = await tx.permission.findMany({
        where: { id: { in: uniquePermissionIds } },
        select: { id: true, code: true },
      });
      if (permissions.length !== uniquePermissionIds.length) {
        throw new BadRequestException(
          'Terdapat permission ID yang tidak valid atau tidak ditemukan.',
        );
      }

      const previousPermissions = await tx.rolePermission.findMany({
        where: { roleId },
        select: { permission: { select: { code: true } } },
      });
      const permissionCodes = permissions.map(({ code }) => code);
      const principalState = await this.antiLockoutService.project(
        tx,
        {
          kind: 'ROLE_PERMISSIONS_REPLACED',
          roleId,
          permissionCodes,
        },
        actorUserId,
      );
      const denialAudit = {
        requestId: metadata.requestId,
        roleCode: normalizeRoleCode(currentRole.code),
        previousPermissionCodes: previousPermissions
          .map(({ permission }) => permission.code)
          .sort(),
        requestedPermissionCodes: [...permissionCodes].sort(),
        activeRecoveryPrincipalCountBefore:
          principalState.currentPrincipalIds.length,
        activeRecoveryPrincipalCountAfter:
          principalState.projectedPrincipalIds.length,
        actorHasRecoveryAccessBefore:
          principalState.actorIsPrincipalBefore,
        actorHasRecoveryAccessAfter:
          principalState.actorIsPrincipalAfter,
        outcome: 'DENIED',
        reason: 'LAST_ACTIVE_RECOVERY_PRINCIPAL',
      };

      if (
        principalState.currentPrincipalIds.length > 0 &&
        principalState.projectedPrincipalIds.length === 0
      ) {
        return {
          denied: true as const,
          audit: {
            actorUserId,
            action: 'ROLE_PERMISSIONS_UPDATE_DENIED_ANTI_LOCKOUT',
            entityType: 'ROLE',
            entityId: roleId,
            metadata: denialAudit,
            ipAddress: metadata.ipAddress,
            userAgent: metadata.userAgent,
          },
        };
      }

      await tx.rolePermission.deleteMany({
        where: {
          roleId,
        },
      });

      if (uniquePermissionIds.length > 0) {
        await tx.rolePermission.createMany({
          data: uniquePermissionIds.map((permissionId) => ({
            roleId,
            permissionId,
          })),
        });
      }

      await this.auditLogService.logInTransaction(tx, {
        actorUserId,
        action: 'ROLE_PERMISSIONS_UPDATED',
        entityType: 'ROLE',
        entityId: roleId,
        metadata: {
          requestId: metadata.requestId,
          roleCode: normalizeRoleCode(currentRole.code),
          roleName: currentRole.name,
          previousPermissionCodes: denialAudit.previousPermissionCodes,
          newPermissionCodes: [...permissionCodes].sort(),
          activeRecoveryPrincipalCountBefore:
            principalState.currentPrincipalIds.length,
          activeRecoveryPrincipalCountAfter:
            principalState.projectedPrincipalIds.length,
          actorHasRecoveryAccessBefore:
            principalState.actorIsPrincipalBefore,
          actorHasRecoveryAccessAfter:
            principalState.actorIsPrincipalAfter,
          outcome: 'SUCCEEDED',
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });
      return { denied: false as const };
    });

    if (outcome.denied) {
      try {
        await this.auditLogService.logOrThrow(outcome.audit);
      } catch {
        throw new ServiceUnavailableException(
          'Perubahan ditolak karena administrator akses terakhir akan kehilangan akses; pencatatan audit gagal dan tidak ada perubahan yang diterapkan.',
        );
      }
      throw new ConflictException(
        'Perubahan ditolak karena akan menghilangkan seluruh administrator akses aktif.',
      );
    }

    return this.findRolePermissions(roleId);
  }

  async createRole(
    dto: CreateRoleDto,
    actorUserId: string,
    metadata: AuthorizationMutationMetadata = {},
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const role = await tx.role.create({
          data: {
            code: dto.code,
            name: dto.name,
            description: dto.description ?? null,
            isSystem: false,
          },
          select: {
            id: true,
            code: true,
            name: true,
            description: true,
            isSystem: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        await this.auditLogService.logInTransaction(tx, {
          actorUserId,
          action: 'ROLE_CREATED',
          entityType: 'ROLE',
          entityId: role.id,
          ipAddress: metadata.ipAddress,
          userAgent: metadata.userAgent,
          metadata: {
            requestId: metadata.requestId,
            code: normalizeRoleCode(role.code),
            name: role.name,
            isSystem: role.isSystem,
            outcome: 'SUCCEEDED',
          },
        });
        return role;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          `Role dengan code ${dto.code} sudah tersedia.`,
        );
      }
      throw error;
    }
  }

  async deleteRole(
    roleId: string,
    actorUserId: string,
    metadata: AuthorizationMutationMetadata = {},
  ) {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await AuthorizationStateLockService.acquire(tx, {
        operation: 'access_control.delete_role',
        requestId: metadata.requestId,
      });
      const currentRole = await tx.role.findUnique({
        where: {
          id: roleId,
        },
        select: {
          id: true,
          code: true,
          name: true,
          isSystem: true,
          _count: {
            select: {
              userRoles: true,
              workflowSteps: true,
              approvalSteps: true,
            },
          },
        },
      });

      if (!currentRole) {
        throw new NotFoundException('Role tidak ditemukan.');
      }

      if (currentRole.isSystem) {
        throw new ForbiddenException('System role tidak dapat dihapus.');
      }

      if (currentRole._count.userRoles > 0) {
        throw new BadRequestException(
          'Role tidak dapat dihapus karena masih digunakan oleh user.',
        );
      }

      if (
        currentRole._count.workflowSteps > 0 ||
        currentRole._count.approvalSteps > 0
      ) {
        throw new BadRequestException(
          'Role tidak dapat dihapus karena masih digunakan dalam konfigurasi workflow atau approval.',
        );
      }

      const previousPermissions = await tx.rolePermission.findMany({
        where: { roleId: currentRole.id },
        select: { permission: { select: { code: true } } },
      });
      const principalState = await this.antiLockoutService.project(
        tx,
        { kind: 'ROLE_DELETED', roleId: currentRole.id },
        actorUserId,
      );
      if (
        principalState.currentPrincipalIds.length > 0 &&
        principalState.projectedPrincipalIds.length === 0
      ) {
        return {
          denied: true as const,
          audit: {
            actorUserId,
            action: 'ROLE_DELETION_DENIED_ANTI_LOCKOUT',
            entityType: 'ROLE',
            entityId: roleId,
            ipAddress: metadata.ipAddress,
            userAgent: metadata.userAgent,
            metadata: {
              requestId: metadata.requestId,
              roleCode: normalizeRoleCode(currentRole.code),
              previousPermissionCodes: previousPermissions
                .map(({ permission }) => permission.code)
                .sort(),
              activeRecoveryPrincipalCountBefore:
                principalState.currentPrincipalIds.length,
              activeRecoveryPrincipalCountAfter:
                principalState.projectedPrincipalIds.length,
              actorHasRecoveryAccessBefore:
                principalState.actorIsPrincipalBefore,
              actorHasRecoveryAccessAfter:
                principalState.actorIsPrincipalAfter,
              outcome: 'DENIED',
              reason: 'LAST_ACTIVE_RECOVERY_PRINCIPAL',
            },
          },
        };
      }

      await tx.rolePermission.deleteMany({
        where: { roleId: currentRole.id },
      });

      await tx.role.delete({ where: { id: currentRole.id } });
      await this.auditLogService.logInTransaction(tx, {
        actorUserId,
        action: 'ROLE_DELETED',
        entityType: 'ROLE',
        entityId: currentRole.id,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        metadata: {
          requestId: metadata.requestId,
          code: normalizeRoleCode(currentRole.code),
          name: currentRole.name,
          isSystem: currentRole.isSystem,
          previousPermissionCodes: previousPermissions
            .map(({ permission }) => permission.code)
            .sort(),
          outcome: 'SUCCEEDED',
        },
      });
      return { denied: false as const, role: currentRole };
    });

    if (outcome.denied) {
      try {
        await this.auditLogService.logOrThrow(outcome.audit);
      } catch {
        throw new ServiceUnavailableException(
          'Penghapusan ditolak karena akan menghilangkan administrator akses terakhir; pencatatan audit gagal dan tidak ada perubahan yang diterapkan.',
        );
      }
      throw new ConflictException(
        'Penghapusan ditolak karena akan menghilangkan seluruh administrator akses aktif.',
      );
    }

    return {
      id: outcome.role.id,
      code: normalizeRoleCode(outcome.role.code),
      name: outcome.role.name,
      deleted: true,
    };
  }

  async updateRole(
    roleId: string,
    dto: UpdateRoleDto,
    actorUserId: string,
    metadata: AuthorizationMutationMetadata = {},
  ) {
    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.findUnique({
        where: {
          id: roleId,
        },
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          isSystem: true,
        },
      });

      if (!role) {
        throw new NotFoundException('Role tidak ditemukan.');
      }

      if (role.isSystem) {
        throw new ForbiddenException(
          'System role tidak dapat diubah melalui Custom Role Management.',
        );
      }

      const updatedRole = await tx.role.update({
        where: {
          id: roleId,
        },
        data: {
          ...(dto.name !== undefined && {
            name: dto.name,
          }),
          ...(dto.description !== undefined && {
            description: dto.description,
          }),
        },
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          isSystem: true,
          createdAt: true,
          updatedAt: true,
        },
    });

      await this.auditLogService.logInTransaction(tx, {
        actorUserId,
        action: 'ROLE_UPDATED',
        entityType: 'ROLE',
        entityId: role.id,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        metadata: {
          requestId: metadata.requestId,
          code: normalizeRoleCode(role.code),
          oldName: role.name,
          newName: updatedRole.name,
          oldDescription: role.description,
          newDescription: updatedRole.description,
          outcome: 'SUCCEEDED',
        },
      });

      return updatedRole;
    });
  }

  async getOrganizationalInsights() {
    const [users, departments, roles, permissions] = await Promise.all([
      this.prisma.user.findMany({
        select: {
          id: true,
          isActive: true,
          departmentId: true,
          userRoles: { select: { roleId: true } },
        },
      }),
      this.prisma.department.findMany({
        select: { id: true, code: true, name: true, isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.role.findMany({
        select: {
          id: true,
          code: true,
          name: true,
          isSystem: true,
          rolePermissions: { select: { permissionId: true } },
        },
        orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.permission.findMany({
        select: {
          id: true,
          code: true,
          name: true,
          module: true,
          rolePermissions: { select: { roleId: true } },
        },
        orderBy: [{ module: 'asc' }, { code: 'asc' }],
      }),
    ]);

    const percent = (count: number, total: number) =>
      total === 0 ? 0 : Math.round((count / total) * 10000) / 100;
    const userCountByRole = new Map<string, { total: number; active: number; inactive: number }>();
    const usersByDepartment = new Map<string, typeof users>();
    const usersWithRole = new Set<string>();
    let usersWithoutDepartment = 0;

    for (const user of users) {
      if (user.departmentId) {
        const members = usersByDepartment.get(user.departmentId) || [];
        members.push(user);
        usersByDepartment.set(user.departmentId, members);
      } else {
        usersWithoutDepartment += 1;
      }
      if (user.userRoles.length > 0) usersWithRole.add(user.id);
      for (const roleId of new Set(user.userRoles.map(({ roleId }) => roleId))) {
        const counts = userCountByRole.get(roleId) || { total: 0, active: 0, inactive: 0 };
        counts.total += 1;
        if (user.isActive) counts.active += 1;
        else counts.inactive += 1;
        userCountByRole.set(roleId, counts);
      }
    }

    const roleDistribution = roles.map((role) => {
      const counts = userCountByRole.get(role.id) || { total: 0, active: 0, inactive: 0 };
      return {
        roleId: role.id,
        roleCode: normalizeRoleCode(role.code),
        roleName: role.name,
        isSystem: role.isSystem,
        userCount: counts.total,
        activeUserCount: counts.active,
        inactiveUserCount: counts.inactive,
        permissionCount: role.rolePermissions.length,
        userPercentage: percent(counts.total, users.length),
      };
    });

    const departmentAnalysis = departments.map((department) => {
      const members = usersByDepartment.get(department.id) || [];
      const roleCounts = new Map<string, number>();
      for (const user of members) {
        for (const roleId of new Set(user.userRoles.map(({ roleId }) => roleId))) {
          roleCounts.set(roleId, (roleCounts.get(roleId) || 0) + 1);
        }
      }
      const activeUsers = members.filter((user) => user.isActive).length;
      return {
        departmentId: department.id,
        departmentCode: department.code,
        departmentName: department.name,
        isActive: department.isActive,
        totalUsers: members.length,
        activeUsers,
        inactiveUsers: members.length - activeUsers,
        usersWithoutRole: members.filter((user) => user.userRoles.length === 0).length,
        roleDistribution: roles.map((role) => ({
          roleId: role.id,
          roleCode: normalizeRoleCode(role.code),
          roleName: role.name,
          userCount: roleCounts.get(role.id) || 0,
        })),
      };
    });

    const assignedPermissionIds = new Set(
      permissions.filter((permission) => permission.rolePermissions.length > 0).map(({ id }) => id),
    );
    const modules = new Map<string, { permissionCount: number; assignedPermissionCount: number }>();
    for (const permission of permissions) {
      const counts = modules.get(permission.module) || { permissionCount: 0, assignedPermissionCount: 0 };
      counts.permissionCount += 1;
      if (permission.rolePermissions.length > 0) counts.assignedPermissionCount += 1;
      modules.set(permission.module, counts);
    }

    const usedRoles = roleDistribution.filter((role) => role.userCount > 0);
    const mostUsedRoles = [...usedRoles].sort((a, b) => b.userCount - a.userCount || a.roleName.localeCompare(b.roleName)).slice(0, 5);
    const leastUsedRoles = [...usedRoles].sort((a, b) => a.userCount - b.userCount || a.roleName.localeCompare(b.roleName)).slice(0, 5);
    const unusedRoles = roleDistribution.filter((role) => role.userCount === 0);
    const activeDepartments = departments.filter(({ isActive }) => isActive).length;
    const departmentsWithNoUsers = departmentAnalysis.filter(({ totalUsers }) => totalUsers === 0).length;
    const departmentsWithNoActiveUsers = departmentAnalysis.filter(({ activeUsers }) => activeUsers === 0).length;
    const rolesWithNoUsers = unusedRoles.length;
    const usersWithoutRoleCount = users.length - usersWithRole.size;

    return {
      overview: {
        totalRoles: roles.length,
        systemRoles: roles.filter(({ isSystem }) => isSystem).length,
        customRoles: roles.filter(({ isSystem }) => !isSystem).length,
        totalUsers: users.length,
        activeUsers: users.filter(({ isActive }) => isActive).length,
        inactiveUsers: users.filter(({ isActive }) => !isActive).length,
        usersWithRole: usersWithRole.size,
        usersWithoutRole: usersWithoutRoleCount,
        totalDepartments: departments.length,
        activeDepartments,
        totalPermissions: permissions.length,
        assignedRoleCount: roles.length - rolesWithNoUsers,
        unusedRoleCount: rolesWithNoUsers,
      },
      roleDistribution,
      departmentAnalysis,
      permissionInsights: {
        totalPermissions: permissions.length,
        assignedPermissions: assignedPermissionIds.size,
        unassignedPermissions: permissions.length - assignedPermissionIds.size,
        permissionsByModule: Array.from(modules, ([module, counts]) => ({
          module,
          permissionCount: counts.permissionCount,
          assignedPermissionCount: counts.assignedPermissionCount,
          unassignedPermissionCount: counts.permissionCount - counts.assignedPermissionCount,
        })).sort((a, b) => a.module.localeCompare(b.module)),
        rolePermissionDistribution: roles.map((role) => ({
          roleId: role.id,
          roleCode: normalizeRoleCode(role.code),
          roleName: role.name,
          permissionCount: role.rolePermissions.length,
          permissionPercentage: percent(role.rolePermissions.length, permissions.length),
        })),
      },
      roleUtilization: { mostUsedRoles, leastUsedRoles, unusedRoles },
      accessCoverage: {
        usersWithoutRole: usersWithoutRoleCount,
        usersWithoutDepartment,
        departmentsWithoutUsers: departmentsWithNoUsers,
        departmentsWithoutActiveUsers: departmentsWithNoActiveUsers,
        rolesWithoutUsers: rolesWithNoUsers,
        permissionsWithoutRole: permissions.length - assignedPermissionIds.size,
      },
    };
  }
}
