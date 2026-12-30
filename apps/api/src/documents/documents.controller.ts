import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  ParseIntPipe,
  DefaultValuePipe,
  Post,
  Put,
  Body,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
  Req,
  Res,
  Next,
  Delete,
} from '@nestjs/common';

import { resolve } from 'node:path';

import { DocumentsService } from './documents.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';
import { RequireRoles } from '../auth/decorators/roles.decorator.js';

import { FileInterceptor } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

import { UploadDocumentDto } from './dto/upload-document.dto.js';

import { UploadRevisionDto } from './dto/upload-revision.dto.js';

import { DocumentWorkspaceType } from '../generated/prisma/client.js';

import { ShareDocumentDto } from './dto/share-document.dto.js';

import { MarkObsoleteDto } from './dto/mark-obsolete.dto.js';
import { CompareDocumentVersionsDto } from './dto/compare-document-versions.dto.js';

@Controller('documents')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Get('comparison/documents')
  @RequirePermissions('document.version.read')
  findComparisonDocuments(
    @Req() req: Request & { user: { id: string } },
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.documentsService.findComparisonDocuments(
      req.user.id,
      search,
      Number(page) || 1,
      Number(limit) || 50,
    );
  }

  @Get(':id/comparison/versions')
  @RequirePermissions('document.version.read')
  getComparisonVersions(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.documentsService.getComparisonVersions(id, req.user.id);
  }

  @Post(':id/comparison')
  @RequirePermissions('document.version.read')
  compareDocumentVersions(
    @Param('id') id: string,
    @Body() dto: CompareDocumentVersionsDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.documentsService.compareDocumentVersions(id, dto, req.user.id);
  }

  // =====================================================
  // DOCUMENT MONITORING - MANAGEMENT
  // =====================================================

  @Get('monitoring/statistics')
  @RequirePermissions('organizational-insights.read')
  getMonitoringStatistics(
    @Req()
    req: Request & {
      user: { id: string };
    },
  ) {
    return this.documentsService.getMonitoringStatistics(req.user.id);
  }

  @Get('monitoring/departments')
  @RequirePermissions('organizational-insights.read')
  getMonitoringDepartments(
    @Req()
    req: Request & {
      user: { id: string };
    },
  ) {
    return this.documentsService.getMonitoringDepartments(req.user.id);
  }

  @Get('monitoring')
  @RequirePermissions('organizational-insights.read')
  findMonitoringDocuments(
    @Req()
    req: Request & {
      user: { id: string };
    },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('classification') classification?: string,
    @Query('departmentId') departmentId?: string,
    @Query('workspaceType') workspaceType?: string,
  ) {
    return this.documentsService.findMonitoringDocuments(req.user.id, {
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 10,
      search,
      status,
      classification,
      departmentId,
      workspaceType,
    });
  }

  // =====================================================
  // UPLOAD DOCUMENT
  // POST /documents/upload
  // =====================================================
  @Post('upload')
  @RequirePermissions('document.create', 'document.upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 20 * 1024 * 1024, // Maksimal 20 MB
        files: 1,
      },
      fileFilter: (_req, file, callback) => {
        const allowedMimeTypes = [
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ];

        if (!allowedMimeTypes.includes(file.mimetype)) {
          callback(
            new BadRequestException('Format file tidak didukung.'),
            false,
          );
          return;
        }

        callback(null, true);
      },
    }),
  )
  uploadDocument(
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadDocumentDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!file) {
      throw new BadRequestException('File dokumen wajib diunggah.');
    }

    return this.documentsService.upload(file, dto, req.user.id);
  }

  // =====================================================
  // UPLOAD DOCUMENT REVISION
  // POST /documents/:id/revisions
  // =====================================================
  @Post(':id/revisions')
  @RequirePermissions('document.version.upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 20 * 1024 * 1024,
        files: 1,
      },
      fileFilter: (_req, file, callback) => {
        const allowedMimeTypes = [
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ];

        if (!allowedMimeTypes.includes(file.mimetype)) {
          callback(
            new BadRequestException('Format file tidak didukung.'),
            false,
          );
          return;
        }

        callback(null, true);
      },
    }),
  )
  uploadRevision(
    @Param('id') id: string,
    @UploadedFile() file: Express.Multer.File,
    @Body() dto: UploadRevisionDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!file) {
      throw new BadRequestException('File revisi wajib diunggah.');
    }

    return this.documentsService.uploadRevision(id, file, dto, req.user.id);
  }

  // =====================================================
  // GET DOCUMENT LIST
  // GET /documents
  // =====================================================

  @Get()
  @RequirePermissions('document.read')
  findAll(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
    @Query('workspaceType') workspaceType?: DocumentWorkspaceType | 'ALL',
    @Query('departmentId') departmentId?: string,
  ) {
    return this.documentsService.findAll(
      page,
      limit,
      req.user.id,
      workspaceType,
      departmentId,
    );
  }

  // =====================================================
  // GET DOCUMENT TYPES
  // GET /documents/types
  // =====================================================
  @Get('types')
  @RequirePermissions('document.read')
  findAllTypes() {
    return this.documentsService.findAllTypes();
  }

  // =====================================================
  // GET DEPARTMENTS FOR DOCUMENT UPLOAD
  // GET /documents/departments
  // =====================================================

  @Get('departments')
  @RequirePermissions('document.read')
  findUploadDepartments(
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.findUploadDepartments(req.user.id);
  }

  // =====================================================
  // SHARE DOCUMENT TO USERS
  // =====================================================

  // POST /documents/:id/shares
  @Post(':id/versions/:versionId/shares')
  @RequirePermissions('document.share')
  shareWithUsers(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() dto: ShareDocumentDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.shareWithUsers(
      id,
      versionId,
      dto,
      req.user.id,
    );
  }

  // =====================================================
  // SEARCH SHARE RECIPIENTS
  // GET /documents/:id/share-recipients?search=keyword
  // =====================================================

  @Get(':id/share-recipients')
  @RequirePermissions('document.share')
  searchShareRecipients(
    @Param('id') id: string,
    @Query('search') search: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.searchShareRecipients(
      id,
      req.user.id,
      search ?? '',
    );
  }

  // GET /documents/:id/shares
  @Get(':id/versions/:versionId/shares')
  @RequirePermissions('document.share')
  getDocumentShares(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.getDocumentShares(id, versionId, req.user.id);
  }

  // DELETE /documents/:id/shares/:userId
  @Delete(':id/versions/:versionId/shares/:userId')
  @RequirePermissions('document.share')
  revokeUserShare(
    @Param('id') id: string,
    @Param('userId') recipientId: string,
    @Param('versionId') versionId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.revokeUserShare(
      id,
      versionId,
      recipientId,
      req.user.id,
    );
  }

  // =====================================================
  // SHARE ALL DOCUMENT
  // =====================================================

  @Get(':id/versions/:versionId/share-audiences')
  @RequirePermissions('document.share')
  listVersionAudienceGrants(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.documentsService.listVersionAudienceGrants(
      id,
      versionId,
      req.user.id,
    );
  }

  // POST /documents/:id/share-all
  @Post(':id/versions/:versionId/share-all')
  @RequirePermissions('document.share')
  shareAll(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.shareAll(id, versionId, req.user.id);
  }

  // =====================================================
  // UNSHARE ALL DOCUMENT
  // =====================================================

  // DELETE /documents/:id/share-all
  @Delete(':id/versions/:versionId/share-all')
  @RequirePermissions('document.share')
  unshareAll(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.unshareAll(id, versionId, req.user.id);
  }

  @Delete(':id/versions/:versionId/share-all/:grantId')
  @RequirePermissions('document.share')
  revokeVersionAudienceGrant(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Param('grantId') grantId: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.documentsService.revokeVersionAudienceGrant(
      id,
      versionId,
      grantId,
      req.user.id,
    );
  }

  // GET /documents/:id/edit-lock
  @Get(':id/edit-lock')
  @RequirePermissions('document.read')
  getDocumentEditLockStatus(@Param('id') id: string) {
    return this.documentsService.getDocumentEditLockStatus(id);
  }

  // =====================================================
  // DOCUMENT EDIT LOCK
  // =====================================================

  // POST /documents/:id/edit-lock
  @Post(':id/edit-lock')
  @RequirePermissions('document.update')
  acquireDocumentEditLock(
    @Param('id') id: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.acquireDocumentEditLock(id, req.user.id);
  }

  // POST /documents/:id/edit-lock/heartbeat
  @Post(':id/edit-lock/heartbeat')
  @RequirePermissions('document.update')
  heartbeatDocumentEditLock(
    @Param('id') id: string,
    @Body('lockToken') lockToken: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!lockToken) {
      throw new BadRequestException('Lock token wajib diisi.');
    }

    return this.documentsService.heartbeatDocumentEditLock(
      id,
      req.user.id,
      lockToken,
    );
  }

  // DELETE /documents/:id/edit-lock
  @Delete(':id/edit-lock')
  @RequirePermissions('document.update')
  releaseDocumentEditLock(
    @Param('id') id: string,
    @Body('lockToken') lockToken: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!lockToken) {
      throw new BadRequestException('Lock token wajib diisi.');
    }

    return this.documentsService.releaseDocumentEditLock(
      id,
      req.user.id,
      lockToken,
    );
  }

  // =====================================================
  // CREATE WORKING COPY
  // POST /documents/:id/versions/:versionId/working-copy
  // =====================================================

  @Post(':id/versions/:versionId/working-copy')
  @RequirePermissions('document.update')
  createWorkingCopy(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.createWorkingCopy(id, versionId, req.user.id);
  }

  // =====================================================
  // CREATE TEMPORARY WORKING COPY
  // POST /documents/:id/versions/:versionId/temporary-working-copy
  // =====================================================

  @Post(':id/versions/:versionId/temporary-working-copy')
  @RequirePermissions('document.update')
  async createTemporaryWorkingCopy(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body('lockToken') lockToken: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!lockToken) {
      throw new BadRequestException('Lock token wajib diisi.');
    }

    return this.documentsService.createTemporaryWorkingCopy(
      id,
      versionId,
      req.user.id,
      lockToken,
    );
  }

  // =====================================================
  // GET WORKING COPY FILE
  // GET /documents/:id/working-copies/:workingCopyId/file
  // =====================================================

  @Get(':id/working-copies/:workingCopyId/file')
  @RequirePermissions('document.update')
  async getWorkingCopyFile(
    @Param('id') id: string,
    @Param('workingCopyId') workingCopyId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
    @Res() res: Response,
  ) {
    const file = await this.documentsService.getWorkingCopyFile(
      id,
      workingCopyId,
      req.user.id,
    );

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(file.fileName)}"`,
    );

    return res.sendFile(file.filePath);
  }

  // =====================================================
  // GET TEMPORARY WORKING COPY FILE
  // GET /documents/:id/temporary-working-copies/:temporaryCopyId/file
  // =====================================================

  @Get(':id/temporary-working-copies/:temporaryCopyId/file')
  @RequirePermissions('document.update')
  async getTemporaryWorkingCopyFile(
    @Param('id') id: string,
    @Param('temporaryCopyId') temporaryCopyId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
    @Res() res: Response,
  ) {
    const file = await this.documentsService.getTemporaryWorkingCopyFile(
      id,
      temporaryCopyId,
      req.user.id,
    );

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(file.fileName)}"`,
    );

    return res.sendFile(file.filePath);
  }

  // =====================================================
  // UPDATE TEMPORARY WORKING COPY FILE
  // PUT /documents/:id/temporary-working-copies/:temporaryCopyId
  // =====================================================

  @Put(':id/temporary-working-copies/:temporaryCopyId')
  @RequirePermissions('document.update')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 20 * 1024 * 1024,
        files: 1,
      },
      fileFilter: (_req, file, callback) => {
        const allowedMimeTypes = [
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ];

        if (!allowedMimeTypes.includes(file.mimetype)) {
          callback(
            new BadRequestException('Format file tidak didukung.'),
            false,
          );
          return;
        }

        callback(null, true);
      },
    }),
  )
  async updateTemporaryWorkingCopy(
    @Param('id') id: string,
    @Param('temporaryCopyId') temporaryCopyId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('lockToken') lockToken: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!file) {
      throw new BadRequestException(
        'File Temporary Working Copy wajib diunggah.',
      );
    }

    if (!lockToken) {
      throw new BadRequestException('Lock token wajib diisi.');
    }

    return this.documentsService.updateTemporaryWorkingCopyFile(
      id,
      temporaryCopyId,
      file,
      req.user.id,
      lockToken,
    );
  }

  // =====================================================
  // HEARTBEAT TEMPORARY WORKING COPY
  // POST /documents/:id/temporary-working-copies/:temporaryCopyId/heartbeat
  // =====================================================

  @Post(':id/temporary-working-copies/:temporaryCopyId/heartbeat')
  @RequirePermissions('document.update')
  async heartbeatTemporaryWorkingCopy(
    @Param('id') id: string,
    @Param('temporaryCopyId') temporaryCopyId: string,
    @Body('lockToken') lockToken: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!lockToken) {
      throw new BadRequestException('Lock token wajib diisi.');
    }

    return this.documentsService.heartbeatTemporaryWorkingCopy(
      id,
      temporaryCopyId,
      req.user.id,
      lockToken,
    );
  }

  // =====================================================
  // SAVE TEMPORARY WORKING COPY AS DRAFT
  // POST /documents/:id/temporary-working-copies/:temporaryCopyId/save-draft
  // =====================================================

  @Post(':id/temporary-working-copies/:temporaryCopyId/save-draft')
  @RequirePermissions('document.update')
  async saveTemporaryWorkingCopy(
    @Param('id') id: string,
    @Param('temporaryCopyId') temporaryCopyId: string,
    @Body('lockToken') lockToken: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!lockToken) {
      throw new BadRequestException('Lock token wajib diisi.');
    }

    return this.documentsService.saveTemporaryWorkingCopy(
      id,
      temporaryCopyId,
      req.user.id,
      lockToken,
    );
  }

  // =====================================================
  // CANCEL TEMPORARY WORKING COPY
  // DELETE /documents/:id/temporary-working-copies/:temporaryCopyId
  // =====================================================

  @Delete(':id/temporary-working-copies/:temporaryCopyId')
  @RequirePermissions('document.update')
  async cancelTemporaryWorkingCopy(
    @Param('id') id: string,
    @Param('temporaryCopyId') temporaryCopyId: string,
    @Body('lockToken') lockToken: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!lockToken) {
      throw new BadRequestException('Lock token wajib diisi.');
    }

    return this.documentsService.cancelTemporaryWorkingCopy(
      id,
      temporaryCopyId,
      req.user.id,
      lockToken,
    );
  }

  // =====================================================
  // GET MY WORKING COPIES
  // GET /documents/working-copies
  // =====================================================

  @Get('working-copies')
  @RequirePermissions('document.update')
  getMyWorkingCopies(
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.getMyWorkingCopies(req.user.id);
  }

  // =====================================================
  // SAVE WORKING COPY DRAFT
  // PUT /documents/:id/working-copies/:workingCopyId
  // =====================================================

  @Put(':id/working-copies/:workingCopyId')
  @RequirePermissions('document.update')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 20 * 1024 * 1024,
        files: 1,
      },
      fileFilter: (_req, file, callback) => {
        const allowedMimeTypes = [
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.ms-excel',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-powerpoint',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ];

        if (!allowedMimeTypes.includes(file.mimetype)) {
          callback(
            new BadRequestException('Format file tidak didukung.'),
            false,
          );
          return;
        }

        callback(null, true);
      },
    }),
  )
  saveWorkingCopy(
    @Param('id') id: string,
    @Param('workingCopyId') workingCopyId: string,
    @UploadedFile() file: Express.Multer.File,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    if (!file) {
      throw new BadRequestException('File Working Copy wajib diunggah.');
    }

    return this.documentsService.saveWorkingCopy(
      id,
      workingCopyId,
      file,
      req.user.id,
    );
  }

  // =====================================================
  // DIRECT PUBLISH WORKING COPY - DOCUMENT CONTROL
  // POST /documents/:id/working-copies/:workingCopyId/publish
  // =====================================================

  @Post(':id/working-copies/:workingCopyId/publish')
  @RequirePermissions('document.update')
  publishWorkingCopy(
    @Param('id') id: string,
    @Param('workingCopyId') workingCopyId: string,
    @Body() dto: UploadRevisionDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.publishWorkingCopyDirectly(
      id,
      workingCopyId,
      dto,
      req.user.id,
    );
  }

  // =====================================================
  // DOWNLOAD DOCUMENT VERSION
  // GET /documents/:id/versions/:versionId/download
  // =====================================================
  @Get(':id/versions/:versionId/download')
  @RequirePermissions('document.download')
  async downloadVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
    @Res() res: Response,
    @Next() next: NextFunction,
  ) {
    const file = await this.documentsService.getVersionFile(
      id,
      versionId,
      req.user.id,
    );

    return res.download(file.filePath, file.fileName, (error) => {
      if (error) {
        if (!res.headersSent) next(error);
        return;
      }
      void this.documentsService
        .recordSuccessfulDownload(id, versionId, req.user.id)
        .catch((auditError: unknown) => {
          console.error('GAGAL MENCATAT AUDIT DOWNLOAD:', auditError);
        });
    });
  }

  // =====================================================
  // PREVIEW DOCUMENT VERSION
  // GET /documents/:id/versions/:versionId/preview
  // =====================================================
  @Get(':id/versions/:versionId/preview')
  @RequirePermissions('document.read')
  async previewVersion(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Res() res: Response,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    const file = await this.documentsService.getVersionFile(
      id,
      versionId,
      req.user.id,
    );

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    res.setHeader('Content-Length', file.fileSize);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    return res.sendFile(file.filePath);
  }

  // MARK DOCUMENT VERSION AS OBSOLETE
  // POST /documents/:id/versions/:versionId/obsolete
  // =====================================================
  @Post(':id/versions/:versionId/obsolete')
  @RequirePermissions('document.update')
  markObsolete(
    @Param('id') id: string,
    @Param('versionId') versionId: string,
    @Body() dto: MarkObsoleteDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.markObsolete(id, versionId, dto, req.user.id);
  }

  // =====================================================
  // GET OBSOLETE DOCUMENTS
  // GET /documents/obsolete
  // =====================================================
  @Get('obsolete')
  @RequirePermissions('document.read')
  findObsoleteDocuments(
    @Query('page', new DefaultValuePipe(1), ParseIntPipe)
    page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe)
    limit: number,
    @Query('search') search: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.findObsoleteDocuments(
      page,
      limit,
      search ?? '',
      req.user.id,
    );
  }

  // =====================================================
  // GET DOCUMENT DETAIL
  // GET /documents/:id
  // =====================================================
  @Get(':id/version-management')
  @RequirePermissions('document.version.read')
  getVersionManagement(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.documentsService.getVersionManagement(id, req.user.id);
  }

  // =====================================================
  // DEPARTMENT REPORTS - DEPARTMENT HEAD
  // =====================================================

  @Get('department-reports')
  @RequirePermissions('department-reports.read')
  getDepartmentReports(
    @Req()
    req: Request & {
      user: { id: string };
    },
  ) {
    return this.documentsService.getDepartmentReports(req.user.id);
  }

  // =====================================================
  // DOCUMENT CONTROL REPORTS - DOCUMENT CONTROL & SUPERADMIN
  // =====================================================

  @Get('document-control-reports')
  @UseGuards(RolesGuard)
  @RequireRoles('DOCUMENT_CONTROL', 'SUPERADMIN')
  @RequirePermissions('document.read')
  getDocumentControlReports(
    @Req()
    req: Request & {
      user: { id: string };
    },
  ) {
    return this.documentsService.getDocumentControlReports(req.user.id);
  }

  // =====================================================
  // MANAGEMENT REPORTS - MANAGEMENT
  // =====================================================

  @Get('management-reports')
  @UseGuards(RolesGuard)
  @RequireRoles('MANAGEMENT')
  @RequirePermissions('organizational-insights.read')
  getManagementReports(
    @Req()
    req: Request & {
      user: { id: string };
    },
  ) {
    return this.documentsService.getManagementReports(req.user.id);
  }

  @Get('shared-with-me')
  @RequirePermissions('document.read')
  getSharedWithMe(
    @Req() req: Request & { user: { id: string } },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.documentsService.getSharedWithMe(
      req.user.id,
      Number(page) || 1,
      Number(limit) || 10,
    );
  }

  @Get(':id')
  @RequirePermissions('document.read')
  findOne(
    @Param('id') id: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.documentsService.findOne(id, req.user.id);
  }
}
