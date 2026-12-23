
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';

import type { Request } from 'express';

import { SettingsService } from './settings.service.js';

import { UpdateSettingDto } from './dto/update-setting.dto.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

import { RequireRoles } from '../auth/decorators/roles.decorator.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
  };
}

@Controller('settings')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@RequireRoles('SUPERADMIN')
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
  ) {}

  private getMetadata(
    req: AuthenticatedRequest,
    userId: string,
  ) {
    return {
      actorUserId: userId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get()
  @RequirePermissions('system.config.read')
  findAll() {
    return this.settingsService.findAll();
  }

  @Get('category/:category')
  @RequirePermissions('system.config.read')
  findByCategory(
    @Param('category') category: string,
  ) {
    return this.settingsService.findByCategory(category);
  }

  @Patch('bulk')
  @RequirePermissions('system.config.manage')
  updateMany(
    @Body() dto: UpdateSettingsDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.settingsService.updateMany(
      dto.settings,
      this.getMetadata(req, user.id),
    );
  }

  @Patch(':key')
  @RequirePermissions('system.config.manage')
  updateOne(
    @Param('key') key: string,
    @Body() dto: UpdateSettingDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.settingsService.updateOne(
      key,
      dto.value,
      this.getMetadata(req, user.id),
    );
  }
}
