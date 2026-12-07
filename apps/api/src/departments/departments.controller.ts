import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  Req,
  UseGuards,
  ParseUUIDPipe,
} from '@nestjs/common';

import type { Request } from 'express';

import { DepartmentsService } from './departments.service.js';

import { CreateDepartmentDto } from './dto/create-department.dto.js';
import { UpdateDepartmentDto } from './dto/update-department.dto.js';
import { UpdateDepartmentStatusDto } from './dto/update-department-status.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

import { RequireRoles } from '../auth/decorators/roles.decorator.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

interface AuthenticatedRequest extends Request {
  user: {
    sub?: string;
    userId?: string;
    id?: string;
  };
}

@Controller('departments')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@RequireRoles('IT_SUPERADMIN')
export class DepartmentsController {
  constructor(private readonly departmentsService: DepartmentsService) {}

  private getMetadata(req: AuthenticatedRequest, userId: string) {
    return {
      actorUserId: userId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get()
  @RequirePermissions('department.read')
  findAll(
    @Query('page') page = '1',
    @Query('limit') limit = '10',
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    return this.departmentsService.findAll(
      Number(page),
      Number(limit),
      search,
      status,
    );
  }

  @Get('workflow-options')
  @RequireRoles('IT_SUPERADMIN', 'DOCUMENT_CONTROL')
  @RequirePermissions('approval.workflow.manage')
  getWorkflowOptions() {
    return this.departmentsService.getWorkflowOptions();
  }

  @Get(':id')
  @RequirePermissions('department.read')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.departmentsService.findOne(id);
  }

  @Post()
  @RequirePermissions('department.create')
  create(
    @Body() dto: CreateDepartmentDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.departmentsService.create(dto, this.getMetadata(req, user.id));
  }

  @Patch(':id')
  @RequirePermissions('department.update')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDepartmentDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.departmentsService.update(
      id,
      dto,
      this.getMetadata(req, user.id),
    );
  }

  @Patch(':id/status')
  @RequirePermissions('department.update')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDepartmentStatusDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.departmentsService.updateStatus(
      id,
      dto,
      this.getMetadata(req, user.id),
    );
  }
}
