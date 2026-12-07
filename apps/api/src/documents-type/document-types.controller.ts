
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

import { DocumentTypesService } from './document-types.service.js';

import { CreateDocumentTypeDto } from './dto/create-document-type.dto.js';
import { UpdateDocumentTypeDto } from './dto/update-document-type.dto.js';
import { UpdateDocumentTypeStatusDto } from './dto/update-document-type-status.dto.js';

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

@Controller('document-types')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@RequireRoles('IT_SUPERADMIN')
export class DocumentTypesController {
  constructor(
    private readonly documentTypesService: DocumentTypesService,
  ) {}

  private getMetadata(req: AuthenticatedRequest, userId: string) {
    return {
      actorUserId: userId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    };
  }

  @Get()
  @RequirePermissions('document-type.read')
  findAll(
    @Query('page') page = '1',
    @Query('limit') limit = '10',
    @Query('search') search?: string,
    @Query('status') status?: string,
  ) {
    return this.documentTypesService.findAll(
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
    return this.documentTypesService.getWorkflowOptions();
  }

  @Get(':id')
  @RequirePermissions('document-type.read')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.documentTypesService.findOne(id);
  }

  @Post()
  @RequirePermissions('document-type.create')
  create(
    @Body() dto: CreateDocumentTypeDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.documentTypesService.create(
      dto,
      this.getMetadata(req, user.id),
    );
  }

  @Patch(':id')
  @RequirePermissions('document-type.update')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDocumentTypeDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.documentTypesService.update(
      id,
      dto,
      this.getMetadata(req, user.id),
    );
  }

  @Patch(':id/status')
  @RequirePermissions('document-type.update')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDocumentTypeStatusDto,
    @Req() req: AuthenticatedRequest,
    @CurrentUser() user: { id: string },
  ) {
    return this.documentTypesService.updateStatus(
      id,
      dto,
      this.getMetadata(req, user.id),
    );
  }
}
