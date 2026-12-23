import {
  Controller,
  Get,
  Post,
  Delete,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Req,
  Res,
  BadRequestException,
} from '@nestjs/common';

import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';

import type { Request, Response } from 'express';

import { SignatureProfileService } from './signature-profile.service.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';

@UseGuards(JwtAuthGuard, PermissionsGuard)
@RequirePermissions('signature.profile.manage')
@Controller('signature-profile')
export class SignatureProfileController {
  constructor(
    private readonly signatureProfileService: SignatureProfileService,
  ) {}

  // =====================================================
  // GET MY SIGNATURE PROFILE
  // GET /signature-profile/me
  // Permission: signature.profile.manage
  // =====================================================

  @Get('me')
  getMyProfile(@Req() req: Request & { user: { id: string } }) {
    return this.signatureProfileService.getMyProfile(req.user.id);
  }

  // =====================================================
  // GET MY SIGNATURE IMAGE
  // GET /signature-profile/me/image
  // Permission: signature.profile.manage
  // =====================================================

  @Get('me/image')
  async getMySignatureImage(
    @Req() req: Request & { user: { id: string } },
    @Res() res: Response,
  ) {
    const file = await this.signatureProfileService.getMySignatureImage(
      req.user.id,
    );

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', file.buffer.length);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');

    return res.send(file.buffer);
  }

  // =====================================================
  // CREATE / UPDATE MY SIGNATURE PROFILE
  // POST /signature-profile/me
  // Permission: signature.profile.manage
  // =====================================================

  @Post('me')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: {
        fileSize: 1 * 1024 * 1024,
        files: 1,
      },
      fileFilter: (_req, file, callback) => {
        if (!['image/png', 'image/jpeg'].includes(file.mimetype)) {
          return callback(
            new BadRequestException('Format gambar harus PNG atau JPEG.'),
            false,
          );
        }

        callback(null, true);
      },
    }),
  )
  saveMyProfile(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request & { user: { id: string } },
  ) {
    if (!file) {
      throw new BadRequestException('File tanda tangan wajib diunggah.');
    }

    return this.signatureProfileService.saveMyProfile(req.user.id, file, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  // =====================================================
  // DEACTIVATE MY SIGNATURE PROFILE
  // DELETE /signature-profile/me
  // Permission: signature.profile.manage
  // =====================================================

  @Delete('me')
  deactivateMyProfile(@Req() req: Request & { user: { id: string } }) {
    return this.signatureProfileService.deactivateMyProfile(req.user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }
}
