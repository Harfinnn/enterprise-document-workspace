import {
  Body,
  Controller,
  Get,
  Headers,
  Ip,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { UsersService } from './users.service.js';

import { UsersQueryDto } from './dto/users-query.dto.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { UpdateUserRolesDto } from './dto/update-user-roles.dto.js';
import { UpdateUserStatusDto } from './dto/update-user-status.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

import { RequireRoles } from '../auth/decorators/roles.decorator.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

import { CreateUserDto } from './dto/create-user.dto.js';

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@RequireRoles('IT_SUPERADMIN')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  // ==========================================
  // USER LIST
  // ==========================================

  @Get()
  @RequirePermissions('user.read')
  async findAll(@Query() query: UsersQueryDto) {
    return this.usersService.findAll(query);
  }

  // ==========================================
  // CREATE USER
  // ==========================================

  @Post()
  @RequirePermissions('user.create')
  async createUser(
    @Body() dto: CreateUserDto,
    @CurrentUser() user: { id: string },
    @Ip() ipAddress: string,
    @Headers('user-agent') userAgent?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    return this.usersService.createUser(dto, {
      actorUserId: user.id,
      ipAddress,
      userAgent,
      requestId,
    });
  }

  // ==========================================
  // ROLE LIST
  // ==========================================

  @Get('roles')
  @RequirePermissions('user.read')
  async findRoles() {
    return this.usersService.findRoles();
  }

  // ==========================================
  // DEPARTMENT LIST
  // ==========================================

  @Get('departments')
  @RequirePermissions('user.read')
  async findDepartments() {
    return this.usersService.findDepartments();
  }

  @Get('document-upload-departments')
  @RequireRoles('IT_SUPERADMIN', 'DOCUMENT_CONTROL')
  @RequirePermissions('document.upload')
  async findDocumentUploadDepartments() {
    return this.usersService.findDocumentUploadDepartments();
  }

  // ==========================================
  // USER DETAIL
  // ==========================================

  @Get(':id')
  @RequirePermissions('user.read')
  async findOne(@Param('id') id: string) {
    return this.usersService.findOne(id);
  }

  // ==========================================
  // UPDATE USER PROFILE
  // ==========================================

  @Patch(':id')
  @RequirePermissions('user.update')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: { id: string },
    @Ip() ipAddress: string,
    @Headers('user-agent') userAgent?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    return this.usersService.update(id, dto, {
      actorUserId: user.id,
      ipAddress,
      userAgent,
      requestId,
    });
  }

  // ==========================================
  // UPDATE USER ROLES
  // ==========================================

  @Patch(':id/roles')
  @RequirePermissions('user.role.assign')
  async updateRoles(
    @Param('id') id: string,
    @Body() dto: UpdateUserRolesDto,
    @CurrentUser() user: { id: string },
    @Ip() ipAddress: string,
    @Headers('user-agent') userAgent?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    return this.usersService.updateRoles(id, dto, {
      actorUserId: user.id,
      ipAddress,
      userAgent,
      requestId,
    });
  }

  // ==========================================
  // UPDATE ACCOUNT STATUS
  // ==========================================

  @Patch(':id/status')
  @RequirePermissions('user.status.manage')
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
    @CurrentUser() user: { id: string },
    @Ip() ipAddress: string,
    @Headers('user-agent') userAgent?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    return this.usersService.updateStatus(id, dto, {
      actorUserId: user.id,
      ipAddress,
      userAgent,
      requestId,
    });
  }

  // ==========================================
  // RESEND ACTIVATION EMAIL
  // ==========================================

  @Post(':id/resend-activation')
  @RequirePermissions('user.activation.manage')
  async resendActivation(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
    @Ip() ipAddress: string,
    @Headers('user-agent') userAgent?: string,
  ) {
    return this.usersService.resendActivation(id, {
      actorUserId: user.id,
      ipAddress,
      userAgent,
    });
  }
}
