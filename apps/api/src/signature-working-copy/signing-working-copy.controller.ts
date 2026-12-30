import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

import type { Request, Response } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import {
  RequireAnyPermissions,
  RequirePermissions,
} from '../auth/decorators/permissions.decorator.js';

import { SigningWorkingCopyService } from './signing-working-copy.service.js';
import { SaveSigningWorkingCopyRevisionDto } from './dto/save-signing-working-copy-revision.dto.js';
import { LockSigningWorkingCopyDto } from './dto/lock-signing-working-copy.dto.js';

const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const PDF_MIME_TYPE = 'application/pdf';

function encodeRfc5987Filename(
  rawFileName: string,
  fallback = 'working-copy.docx',
): string {
  const sanitized = rawFileName
    .replace(/[\r\n\0\x00-\x1f\x7f]/g, '')
    .replace(/[/\\]/g, '_')
    .trim();

  const safeName = sanitized.length > 0 ? sanitized : fallback;

  return encodeURIComponent(safeName).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('signature-requests')
export class SigningWorkingCopyController {
  constructor(
    private readonly signingWorkingCopyService: SigningWorkingCopyService,
  ) {}

  // =====================================================
  // GET SIGNING WORKING COPY STATUS
  // GET /api/signature-requests/:id/working-copy
  // Permission: signature.read
  // =====================================================

  @Get(':id/working-copy')
  @RequirePermissions('signature.read')
  getWorkspaceStatus(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signingWorkingCopyService.getWorkspaceStatus(id, req.user.id);
  }

  // =====================================================
  // GET SIGNING WORKING COPY REVISION METADATA
  // GET /api/signature-requests/:id/working-copy/revisions/:revision
  // Permission: signature.read
  // =====================================================

  @Get(':id/working-copy/revisions/:revision')
  @RequirePermissions('signature.read')
  getRevisionMetadata(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('revision', ParseIntPipe) revision: number,
    @Req() req: Request & { user: { id: string } },
  ) {
    if (!Number.isInteger(revision) || revision < 0) {
      throw new BadRequestException('Nomor revision tidak boleh negatif.');
    }

    return this.signingWorkingCopyService.getRevisionMetadata(
      id,
      revision,
      req.user.id,
    );
  }

  // =====================================================
  // GET SIGNING WORKING COPY DOCX BINARY
  // GET /api/signature-requests/:id/working-copy/docx?revision=<number>
  // Permission: signature.read
  // =====================================================

  @Get(':id/working-copy/docx')
  @RequirePermissions('signature.read')
  async getWorkingCopyDocx(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('revision', new ParseIntPipe({ optional: true }))
    revision: number | undefined,
    @Req() req: Request & { user: { id: string } },
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    if (
      revision !== undefined &&
      (!Number.isInteger(revision) || revision < 0)
    ) {
      throw new BadRequestException('Nomor revision tidak boleh negatif.');
    }

    const result = await this.signingWorkingCopyService.readWorkingCopyDocx(
      id,
      req.user.id,
      revision,
    );

    const encodedFileName = encodeRfc5987Filename(result.fileName);

    res.set({
      'Content-Type': DOCX_MIME_TYPE,
      'Content-Disposition': `inline; filename*=UTF-8''${encodedFileName}`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Working-Copy-Revision': String(result.revision),
      'X-Working-Copy-Checksum': result.checksumSha256,
    });

    return new StreamableFile(result.bytes);
  }

  @Get(':id/final-docx')
  @RequirePermissions('document.download')
  async getFinalDocx(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request & { user: { id: string } },
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = await this.signingWorkingCopyService.readFinalDocx(
      id,
      req.user.id,
    );
    const encodedFileName = encodeRfc5987Filename(result.fileName);

    res.set({
      'Content-Type': DOCX_MIME_TYPE,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodedFileName}`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Working-Copy-Revision': String(result.revision),
      'X-Working-Copy-Checksum': result.checksumSha256,
    });

    return new StreamableFile(result.bytes);
  }

  @Get(':id/final-docx/pdf')
  @RequirePermissions('document.download')
  async getFinalPdf(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request & { user: { id: string } },
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const result = await this.signingWorkingCopyService.readFinalPdf(
      id,
      req.user.id,
    );
    const encodedFileName = encodeRfc5987Filename(
      result.fileName,
      'signed-document.pdf',
    );

    res.set({
      'Content-Type': PDF_MIME_TYPE,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodedFileName}`,
      'Cache-Control': 'private, no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff',
      'X-Working-Copy-Revision': String(result.revision),
      'X-Working-Copy-Checksum': result.checksumSha256,
      'X-PDF-Page-Count': String(result.pageCount),
      'X-PDF-SHA256': result.pdfChecksumSha256,
      'X-PDF-DPI': String(result.dpi),
    });

    return new StreamableFile(result.bytes);
  }

  // =====================================================
  // INITIALIZE SIGNING WORKING COPY
  // POST /signature-requests/:id/working-copy/initialize
  // Permission: signature.assign
  // =====================================================

  @Post(':id/working-copy/initialize')
  @RequirePermissions('signature.assign')
  initializeWorkingCopy(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signingWorkingCopyService.initializeFromSourceVersion({
      signatureRequestId: id,
      actorUserId: req.user.id,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  // =====================================================
  // SAVE SIGNING WORKING COPY REVISION
  // POST /signature-requests/:id/working-copy/revisions
  // Permission: signature.execute
  // =====================================================

  @Post(':id/working-copy/revisions')
  @RequirePermissions('signature.execute')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        files: 1,
        fileSize: 100 * 1024 * 1024,
      },
      fileFilter: (_req, file, callback) => {
        const isDocx =
          file.originalname.toLowerCase().endsWith('.docx') &&
          file.mimetype ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

        if (!isDocx) {
          return callback(
            new BadRequestException('File harus berformat DOCX.'),
            false,
          );
        }

        callback(null, true);
      },
    }),
  )
  saveRevision(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: SaveSigningWorkingCopyRevisionDto,
    @Headers('idempotency-key') idempotencyKey: string,
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request & { user: { id: string } },
  ) {
    if (!file) {
      throw new BadRequestException('File DOCX wajib diunggah.');
    }

    return this.signingWorkingCopyService.saveRevision({
      signatureRequestId: id,
      actorUserId: req.user.id,
      expectedRevision: dto.expectedRevision,
      idempotencyKey,
      bytes: file.buffer,
      fileName: file.originalname,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

    // =====================================================
  // LOCK SIGNING WORKING COPY
  // POST /signature-requests/:id/working-copy/lock
  // Permission: signature.execute OR signature.review
  // =====================================================

  @Post(':id/working-copy/lock')
  @RequireAnyPermissions('signature.execute', 'signature.review')
  lockWorkingCopy(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: LockSigningWorkingCopyDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signingWorkingCopyService.lockWorkingCopy({
      signatureRequestId: id,
      actorUserId: req.user.id,
      expectedRevision: dto.expectedRevision,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
