import {
  Controller,
  Get,
  Param,
  Put,
  Post,
  Body,
  UseGuards,
  Delete,
  Patch,
  ForbiddenException,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { AccessControlService } from './access-control.service.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

import { RequireRoles } from '../auth/decorators/roles.decorator.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';

import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/decorators/current-user.decorator.js';

import { AssignRolePermissionsDto } from './dto/assign-role-permissions.dto.js';
import { CreateRoleDto } from './dto/create-role.dto.js';
import { UpdateRoleDto } from './dto/update-role.dto.js';

@Controller('access-control')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class AccessControlController {
  constructor(private readonly accessControlService: AccessControlService) {}

  @Get('organizational-insights')
  @RequireRoles('MANAGEMENT')
  @RequirePermissions('organizational-insights.read')
  async getOrganizationalInsights(@CurrentUser() user: AuthenticatedUser) {
    const excludedRoles = [
      'SUPERADMIN',
      'DOCUMENT_CONTROL',
      'DEPARTMENT_HEAD',
      'USER',
    ];
    if (user.roles.some((role) => excludedRoles.includes(role))) {
      throw new ForbiddenException(
        'Organizational Insights hanya tersedia untuk MANAGEMENT.',
      );
    }
    return {
      success: true,
      data: await this.accessControlService.getOrganizationalInsights(),
    };
  }

  @Post('roles')
  @RequirePermissions('role.create')
  async createRole(
    @Body() dto: CreateRoleDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return {
      success: true,
      message: 'Role berhasil dibuat.',
      data: await this.accessControlService.createRole(dto, user.id, {
        requestId: req.get('x-request-id') ?? undefined,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? undefined,
      }),
    };
  }

  @Get('roles')
  @RequirePermissions('role.read')
  async findAllRoles() {
    return {
      success: true,
      data: await this.accessControlService.findAllRoles(),
    };
  }

  @Get('workflow-role-options')
  @RequireRoles('SUPERADMIN', 'DOCUMENT_CONTROL')
  @RequirePermissions('approval.workflow.manage')
  async findWorkflowRoleOptions() {
    return {
      success: true,
      data: await this.accessControlService.findWorkflowRoleOptions(),
    };
  }

  @Get('workflow-approver-options')
  @RequireRoles('SUPERADMIN', 'DOCUMENT_CONTROL')
  @RequirePermissions('approval.workflow.manage')
  async findWorkflowApproverOptions() {
    return {
      success: true,
      data: await this.accessControlService.findWorkflowApproverOptions(),
    };
  }

  @Get('permissions')
  @RequirePermissions('permission.read')
  async findAllPermissions() {
    return {
      success: true,
      data: await this.accessControlService.findAllPermissions(),
    };
  }

  @Get('roles/:roleId/permissions')
  @RequirePermissions('role.read')
  async findRolePermissions(@Param('roleId') roleId: string) {
    return {
      success: true,
      data: await this.accessControlService.findRolePermissions(roleId),
    };
  }

  @Put('roles/:roleId/permissions')
  @RequirePermissions('role.permission.assign')
  async assignRolePermissions(
    @Param('roleId') roleId: string,
    @Body() dto: AssignRolePermissionsDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return {
      success: true,
      data: await this.accessControlService.assignRolePermissions(
        roleId,
        dto.permissionIds,
        user.id,
        {
          requestId: req.get('x-request-id') ?? undefined,
          ipAddress: req.ip,
          userAgent: req.get('user-agent') ?? undefined,
        },
      ),
    };
  }

  @Delete('roles/:roleId')
  @RequirePermissions('role.delete')
  async deleteRole(
    @Param('roleId') roleId: string,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return {
      success: true,
      message: 'Role berhasil dihapus.',
      data: await this.accessControlService.deleteRole(roleId, user.id, {
        requestId: req.get('x-request-id') ?? undefined,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? undefined,
      }),
    };
  }

  @Patch('roles/:roleId')
  @RequirePermissions('role.update')
  async updateRole(
    @Param('roleId') roleId: string,
    @Body() dto: UpdateRoleDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return {
      success: true,
      message: 'Role berhasil diperbarui.',
      data: await this.accessControlService.updateRole(roleId, dto, user.id, {
        requestId: req.get('x-request-id') ?? undefined,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? undefined,
      }),
    };
  }
}
