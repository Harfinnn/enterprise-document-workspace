import {
  Body,
  Controller,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
  Get,
  Query,
  DefaultValuePipe,
  ParseIntPipe,
  Param,
  StreamableFile,
} from '@nestjs/common';

import type { Request, Response } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import {
  RequirePermissions,
  RequireAnyPermissions,
} from '../auth/decorators/permissions.decorator.js';

import { SubmitSignatureRequestDto } from './dto/submit-signature-request.dto.js';
import { ForwardSignatureRequestDto } from './dto/forward-signature-request.dto.js';
import { ReturnSignatureRequestDto } from './dto/return-signature-request.dto.js';
import { ResubmitSignatureRequestDto } from './dto/resubmit-signature-request.dto.js';
import { AssignSignatureSignersDto } from './dto/assign-signature-signers.dto.js';
import { RejectSignatureDto } from './dto/reject-signature.dto.js';

import { SignatureRequestService } from './signature-request.service.js';
import { UpdateSignatureSignersDto } from './dto/update-signature-signers.dto.js';
import { SaveSignaturePlacementsDto } from './dto/save-signature-placements.dto.js';
import { SignatureSignerQrPlacementService } from './signature-signer-qr-placement.service.js';

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller('signature-requests')
export class SignatureRequestController {
  constructor(
    private readonly signatureRequestService: SignatureRequestService,
    private readonly signatureSignerQrPlacementService: SignatureSignerQrPlacementService,
  ) {}

  // =====================================================
  // SUBMIT SIGNATURE REQUEST
  // POST /signature-requests
  // Permission: signature.submit
  // =====================================================

  @Post()
  @RequirePermissions('signature.submit')
  submitRequest(
    @Body() dto: SubmitSignatureRequestDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.submitRequest(
      {
        ...dto,
        requesterId: req.user.id,
      },
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @Post(':id/finalization/retry')
  @RequirePermissions('signature.review')
  retryFinalization(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.retryFinalization(id, req.user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  // =====================================================
  // INCOMING SIGNATURE REQUESTS
  // GET /signature-requests/incoming
  // Permission: signature.review
  // =====================================================

  @Get('incoming')
  @RequirePermissions('signature.review')
  getIncomingRequests(
    @Req() req: Request & { user: { id: string } },
    @Query('page', new DefaultValuePipe(1), ParseIntPipe)
    page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe)
    limit: number,
  ) {
    return this.signatureRequestService.getIncomingRequests(
      req.user.id,
      page,
      limit,
    );
  }

  // =====================================================
  // MANAGEMENT REVIEW TASKS
  // GET /signature-requests/management-review-tasks
  // Permission: signature.execute
  // =====================================================

  @Get('management-review-tasks')
  @RequirePermissions('signature.execute')
  getManagementReviewTasks(
    @Req() req: Request & { user: { id: string } },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.signatureRequestService.getManagementReviewTasks(
      req.user.id,
      Number(page) || 1,
      Number(limit) || 10,
    );
  }

  // =====================================================
  // MY SIGNATURE TASKS
  // GET /signature-requests/my-tasks
  // Permission: signature.execute
  // =====================================================

  @Get('my-tasks')
  @RequirePermissions('signature.execute')
  getMySignatureTasks(
    @Req() req: Request & { user: { id: string } },
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.signatureRequestService.getMySignatureTasks(
      req.user.id,
      Number(page) || 1,
      Number(limit) || 10,
    );
  }

  @Get('history')
  @RequirePermissions('signature.history.read')
  getSignatureHistoryList(
    @Req() req: Request & { user: { id: string } },
    @Query('page', new DefaultValuePipe(1), ParseIntPipe)
    page: number,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe)
    limit: number,
  ) {
    return this.signatureRequestService.getSignatureHistoryList(
      req.user.id,
      page,
      limit,
    );
  }

  // =====================================================
  // SIGNATORY CANDIDATES
  // GET /signature-requests/signatory-candidates
  // Permission: signature.submit
  // =====================================================

  @Get('signatory-candidates')
  @RequireAnyPermissions('signature.submit', 'signature.assign')
  getSignatoryCandidates() {
    return this.signatureRequestService.getSignatoryCandidates();
  }

  // =====================================================
  // SIGNATURE REQUEST DETAIL
  // GET /signature-requests/:id
  // Permission: signature.read
  // =====================================================

  @Get(':id')
  @RequirePermissions('signature.read')
  getRequestDetail(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.getRequestDetail(id, req.user.id);
  }

  // =====================================================
  // SIGNATURE REQUEST SNAPSHOT
  // GET /signature-requests/:id/snapshot
  // Permission: signature.read
  // =====================================================

  @Get(':id/snapshot')
  @RequirePermissions('signature.read')
  async getRequestSnapshot(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    const result = await this.signatureRequestService.getRequestSnapshot(
      id,
      req.user.id,
    );

    return new StreamableFile(result.buffer, {
      type: result.mimeType,
      disposition: `inline; filename="${encodeURIComponent(result.fileName)}"`,
    });
  }

  @Get(':id/normalized-pdf')
  @RequirePermissions('signature.read')
  async getNormalizedPdfPreview(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.signatureRequestService.getNormalizedPdfPreview(
      id,
      req.user.id,
    );
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${result.fileName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-PDF-Page-Count': String(result.pageCount),
      'X-PDF-SHA256': result.checksumSha256,
      'X-PDF-Converter': `${result.converterName}/${result.converterVersion}`,
    });
    return new StreamableFile(result.buffer);
  }

  // =====================================================
  // TAKE SIGNATURE REQUEST
  // POST /signature-requests/:id/take
  // Permission: signature.review
  // =====================================================

  @Post(':id/take')
  @RequirePermissions('signature.review')
  takeRequest(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.takeRequest(id, req.user.id);
  }

  // =====================================================
  // FORWARD FOR SIGNATURE
  // POST /signature-requests/:id/forward
  // Permission: signature.review
  // =====================================================

  @Post(':id/forward')
  @RequirePermissions('signature.review')
  forwardForSignature(
    @Param('id') id: string,
    @Body() dto: ForwardSignatureRequestDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.forwardForSignature(
      id,
      req.user.id,
      dto.reviewNote,
      dto.signerUserIds,
    );
  }

  // =====================================================
  // RETURN FOR CORRECTION
  // POST /signature-requests/:id/return
  // Permission: signature.review
  // =====================================================

  @Post(':id/return')
  @RequirePermissions('signature.review')
  returnForCorrection(
    @Param('id') id: string,
    @Body() dto: ReturnSignatureRequestDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.returnForCorrection(
      id,
      req.user.id,
      dto.reason,
    );
  }

  // =====================================================
  // RESUBMIT CORRECTION
  // POST /signature-requests/:id/resubmit
  // Permission: signature.submit
  // =====================================================

  @Post(':id/resubmit')
  @RequirePermissions('signature.submit')
  resubmitCorrection(
    @Param('id') id: string,
    @Body() dto: ResubmitSignatureRequestDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.resubmitCorrection(
      id,
      req.user.id,
      dto.requestNote,
    );
  }

  // =====================================================
  // ASSIGN SIGNATURE SIGNERS
  // POST /signature-requests/:id/assign-signers
  // Permission: signature.assign
  // =====================================================

  @Post(':id/assign-signers')
  @RequirePermissions('signature.assign')
  assignSigners(
    @Param('id') id: string,
    @Body() dto: AssignSignatureSignersDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.assignSigners(
      id,
      req.user.id,
      dto.signerUserIds,
      dto.signerPlacements,
      dto.reason,
    );
  }

  @Put(':id/placements')
  @RequirePermissions('signature.assign')
  saveSignerPlacements(
    @Param('id') id: string,
    @Body() dto: SaveSignaturePlacementsDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.saveSignerPlacements(
      id,
      req.user.id,
      dto.signerPlacements,
      dto.qrPlacement,
    );
  }

  // =====================================================
  // INITIALIZE SIGNER QR PLACEMENTS
  // POST /signature-requests/:id/qr-placement/initialize
  // Permission: signature.assign
  // =====================================================

  @Post(':id/qr-placement/initialize')
  @RequirePermissions('signature.assign')
  initializeSignerQrPlacements(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureSignerQrPlacementService.initializeForRequest(
      id,
      req.user.id,
    );
  }

  // =====================================================
  // UPDATE SIGNERS AFTER APPROVAL
  // POST /signature-requests/:id/update-signers
  // Permission: signature.assign
  // =====================================================

  @Post(':id/update-signers')
  @RequirePermissions('signature.assign')
  updateSigners(
    @Param('id') id: string,
    @Body() dto: UpdateSignatureSignersDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.updateSigners(
      id,
      req.user.id,
      dto.signerUserIds,
      dto.reason,
    );
  }

  // =====================================================
  // CANCEL APPROVAL
  // POST /signature-requests/:id/cancel-approval
  // Permission: signature.cancel
  // =====================================================

  @Post(':id/cancel-approval')
  @RequirePermissions('signature.cancel')
  cancelApproval(
    @Param('id') id: string,
    @Body() dto: ReturnSignatureRequestDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.cancelApproval(
      id,
      req.user.id,
      dto.reason,
    );
  }

  // =====================================================
  // CANCEL ENTIRE SIGNATURE REQUEST
  // POST /signature-requests/:id/cancel
  // Permission: signature.cancel
  // =====================================================

  @Post(':id/cancel')
  @RequirePermissions('signature.cancel')
  cancelRequest(
    @Param('id') id: string,
    @Body() dto: ReturnSignatureRequestDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.cancelRequest(
      id,
      req.user.id,
      dto.reason,
    );
  }

  // =====================================================
  // MANAGEMENT REVIEW APPROVAL
  // POST /signature-requests/:id/management-approve
  // Permission: signature.execute
  // =====================================================

  @Post(':id/management-approve')
  @RequirePermissions('signature.execute')
  approveManagementReview(
    @Param('id') id: string,
    @Body('note') note: string | undefined,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.approveManagementReview(
      id,
      req.user.id,
      note,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  @Post(':id/management-correction')
  @RequirePermissions('signature.execute')
  requestManagementCorrection(
    @Param('id') id: string,
    @Body() dto: RejectSignatureDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.requestManagementCorrection(
      id,
      req.user.id,
      dto.reason,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  // =====================================================
  // MANAGEMENT REVIEW REJECTION
  // POST /signature-requests/:id/management-reject
  // Permission: signature.execute
  // =====================================================

  @Post(':id/management-reject')
  @RequirePermissions('signature.execute')
  rejectManagementReview(
    @Param('id') id: string,
    @Body() dto: RejectSignatureDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.rejectManagementReview(
      id,
      req.user.id,
      dto.reason,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  // =====================================================
  // SIGN REQUEST
  // POST /signature-requests/:id/sign
  // Permission: signature.execute
  // =====================================================

  @Post(':id/sign')
  @RequirePermissions('signature.execute')
  signRequest(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.signRequest(id, req.user.id, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
    });
  }

  // =====================================================
  // REJECT SIGNATURE
  // POST /signature-requests/:id/reject
  // Permission: signature.execute
  // =====================================================

  @Post(':id/reject')
  @RequirePermissions('signature.execute')
  rejectSignature(
    @Param('id') id: string,
    @Body() dto: RejectSignatureDto,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.rejectSignature(
      id,
      req.user.id,
      dto.reason,
      {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      },
    );
  }

  // =====================================================
  // SIGNATURE HISTORY
  // GET /signature-requests/:id/history
  // Permission: signature.history.read
  // =====================================================

  @Get(':id/history')
  @RequirePermissions('signature.history.read')
  getSignatureHistory(
    @Param('id') id: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.signatureRequestService.getSignatureHistory(id, req.user.id);
  }

  // =====================================================
  // SIGNER SNAPSHOT
  // GET /signature-requests/:id/signers/:signerId/snapshot
  // Permission: signature.history.read
  // =====================================================

  @Get(':id/signers/:signerId/snapshot')
  @RequirePermissions('signature.history.read')
  async getSignerSnapshot(
    @Param('id') id: string,
    @Param('signerId') signerId: string,
    @Req() req: Request & { user: { id: string } },
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.signatureRequestService.getSignerSnapshot(
      id,
      signerId,
      req.user.id,
    );

    res.set({
      'Content-Type': result.mimeType,
      'Content-Disposition': `inline; filename="${result.fileName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });

    return new StreamableFile(result.buffer);
  }
}
