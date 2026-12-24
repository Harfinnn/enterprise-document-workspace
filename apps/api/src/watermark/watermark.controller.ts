
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';

import { WatermarkService } from './watermark.service.js';
import { CreateWatermarkTemplateDto } from './dto/create-watermark-template.dto.js';
import { UpdateWatermarkTemplateDto } from './dto/update-watermark-template.dto.js';

interface AuthenticatedRequest extends Request {
  user: {
    id: string;
  };
}

@Controller('watermark/templates')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class WatermarkController {
  constructor(
    private readonly watermarkService: WatermarkService,
  ) {}

  private getMetadata(req: AuthenticatedRequest) {
    return {
      actorUserId: req.user.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get()
  @RequirePermissions('watermark.template.read')
  findAll() {
    return this.watermarkService.findAll();
  }

  @Get('default')
  @RequirePermissions('watermark.template.read')
  findDefault() {
    return this.watermarkService.findDefault();
  }

  @Get(':id')
  @RequirePermissions('watermark.template.read')
  findOne(@Param('id') id: string) {
    return this.watermarkService.findOne(id);
  }

  @Post()
  @RequirePermissions('watermark.template.create')
  create(
    @Body() dto: CreateWatermarkTemplateDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.watermarkService.create(
      dto,
      this.getMetadata(req),
    );
  }

  @Patch(':id')
  @RequirePermissions('watermark.template.update')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateWatermarkTemplateDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.watermarkService.update(
      id,
      dto,
      this.getMetadata(req),
    );
  }

  @Patch(':id/default')
  @RequirePermissions('watermark.template.set_default')
  setDefault(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.watermarkService.setDefault(
      id,
      this.getMetadata(req),
    );
  }

  @Delete(':id')
  @RequirePermissions('watermark.template.delete')
  remove(
    @Param('id') id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.watermarkService.remove(
      id,
      this.getMetadata(req),
    );
  }
}
