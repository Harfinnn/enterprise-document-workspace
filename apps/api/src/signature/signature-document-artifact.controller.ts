import { Controller, Get, Header, Param, Patch, Req, StreamableFile, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';
import { RequireRoles } from '../auth/decorators/roles.decorator.js';
import { SignatureDocumentArtifactService } from './signature-document-artifact.service.js';

type AuthenticatedRequest = Request & { user: { id: string } };

@Controller('signature-requests')
export class SignatureDocumentArtifactController {
  constructor(private readonly artifacts: SignatureDocumentArtifactService) {}

  @Get(':requestId/final-pdf')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @RequirePermissions('document.download')
  @Header('Cache-Control', 'no-store, max-age=0')
  async download(@Param('requestId') requestId: string, @Req() req: AuthenticatedRequest) {
    const result = await this.artifacts.download(requestId, req.user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
    return new StreamableFile(result.buffer, {
      type: result.mimeType,
      disposition: `attachment; filename="${result.fileName}"`,
    });
  }

  @Patch(':requestId/final-artifact/revoke')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @RequireRoles('SUPERADMIN')
  @RequirePermissions('signature.artifact.revoke')
  revoke(@Param('requestId') requestId: string, @Req() req: AuthenticatedRequest) {
    return this.artifacts.revoke(requestId, req.user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
