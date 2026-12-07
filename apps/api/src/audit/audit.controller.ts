import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';

import { AuditLogService } from './audit-log.service.js';
import { AuditLogsQueryDto } from './dto/audit-logs-query.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

import { RequireRoles } from '../auth/decorators/roles.decorator.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';

@Controller('audit-logs')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@RequireRoles('IT_SUPERADMIN', 'DOCUMENT_CONTROL')
export class AuditController {
  constructor(private readonly auditLogService: AuditLogService) {}

  // ==========================================
  // STATISTICS
  // ==========================================

  @Get('statistics')
  @RequirePermissions('audit.read')
  async getStatistics() {
    return this.auditLogService.getStatistics();
  }

  // ==========================================
  // AUDIT LOG LIST
  // ==========================================

  @Get()
  @RequirePermissions('audit.read')
  async findAll(@Query() query: AuditLogsQueryDto) {
    return this.auditLogService.findAll(query);
  }

  // ==========================================
  // AUDIT LOG DETAIL
  // ==========================================

  @Get(':id')
  @RequirePermissions('audit.read')
  async findById(@Param('id', ParseUUIDPipe) id: string) {
    return this.auditLogService.findById(id);
  }
}
