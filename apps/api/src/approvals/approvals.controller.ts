import {
  Controller,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
  Body,
  Get,
  Patch,
  Query,
} from '@nestjs/common';

import type { Request, Response } from 'express';

import { ApprovalsService } from './approvals.service.js';

import { SubmitApprovalDto } from './dto/submit-approval.dto.js';
import { ApproveStepDto } from './dto/approve-step.dto.js';
import { ReturnStepDto } from './dto/return-step.dto.js';
import { RejectStepDto } from './dto/reject-step.dto.js';
import { RollbackStepDto } from './dto/rollback-step.dto.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';
import { RequirePermissions } from '../auth/decorators/permissions.decorator.js';
import { RequireRoles } from '../auth/decorators/roles.decorator.js';
import { CreateWorkflowDto } from './dto/create-workflow.dto.js';
import { UpdateWorkflowDto } from './dto/update-workflow.dto.js';

@Controller('approvals')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class ApprovalsController {
  constructor(private readonly approvalsService: ApprovalsService) {}

  // ==========================================
  // CREATE APPROVAL WORKFLOW TEMPLATE
  // POST /approvals/workflows
  // ==========================================

  @Post('workflows')
  @RequirePermissions('approval.workflow.manage')
  createWorkflow(
    @Body() dto: CreateWorkflowDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.createWorkflow(dto, req.user.id);
  }

  // ==========================================
  // GET APPROVAL WORKFLOW TEMPLATES
  // GET /approvals/workflows
  // ==========================================

  @Get('workflows')
  @RequirePermissions('approval.workflow.manage')
  getWorkflows() {
    return this.approvalsService.getWorkflows();
  }

  // ==========================================
  // GET APPROVAL WORKFLOW DETAIL
  // GET /approvals/workflows/:workflowId
  // ==========================================

  @Get('workflows/:workflowId')
  @RequirePermissions('approval.workflow.manage')
  getWorkflowDetail(@Param('workflowId') workflowId: string) {
    return this.approvalsService.getWorkflowDetail(workflowId);
  }

  // ==========================================
  // UPDATE APPROVAL WORKFLOW TEMPLATE
  // PATCH /approvals/workflows/:workflowId
  // ==========================================

  @Patch('workflows/:workflowId')
  @RequirePermissions('approval.workflow.manage')
  updateWorkflow(
    @Param('workflowId') workflowId: string,
    @Body() dto: UpdateWorkflowDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.updateWorkflow(workflowId, dto, req.user.id);
  }

  // ==========================================
  // ACTIVATE APPROVAL WORKFLOW TEMPLATE
  // PATCH /approvals/workflows/:workflowId/activate
  // ==========================================

  @Patch('workflows/:workflowId/activate')
  @RequirePermissions('approval.workflow.manage')
  activateWorkflow(
    @Param('workflowId') workflowId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.activateWorkflow(workflowId, req.user.id);
  }

  // ==========================================
  // DEACTIVATE APPROVAL WORKFLOW TEMPLATE
  // PATCH /approvals/workflows/:workflowId/deactivate
  // ==========================================

  @Patch('workflows/:workflowId/deactivate')
  @RequirePermissions('approval.workflow.manage')
  deactivateWorkflow(
    @Param('workflowId') workflowId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.deactivateWorkflow(workflowId, req.user.id);
  }

  // ==========================================
  // ARCHIVE APPROVAL WORKFLOW TEMPLATE
  // PATCH /approvals/workflows/:workflowId/archive
  // ==========================================

  @Patch('workflows/:workflowId/archive')
  @RequirePermissions('approval.workflow.manage')
  archiveWorkflow(
    @Param('workflowId') workflowId: string,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.archiveWorkflow(workflowId, req.user.id);
  }

  // ==========================================
  // GET APPROVAL INBOX
  // GET /approvals/inbox
  // ==========================================

  @Get('inbox')
  @RequirePermissions('approval.read')
  getInbox(
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.getInbox(req.user.id);
  }

  @Get('requests/:approvalRequestId/detail')
  @RequirePermissions('approval.read')
  getApprovalRequestDetail(
    @Param('approvalRequestId') approvalRequestId: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.approvalsService.getApprovalInboxRequestDetail(
      approvalRequestId,
      req.user.id,
    );
  }

  @Get('requests/:approvalRequestId/working-copy/file')
  @RequirePermissions('approval.read')
  async getApprovalRequestWorkingCopyFile(
    @Param('approvalRequestId') approvalRequestId: string,
    @Req() req: Request & { user: { id: string } },
    @Res() res: Response,
  ) {
    const file = await this.approvalsService.getApprovalRequestWorkingCopyFile(
      approvalRequestId,
      req.user.id,
    );

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(file.fileName)}"`,
    );

    return res.sendFile(file.filePath);
  }

  @Get('management-history')
  @RequireRoles('MANAGEMENT')
  @RequirePermissions('workflow.history.read')
  getManagementApprovalHistory(
    @Query()
    query: {
      search?: string;
      action?: string;
      status?: string;
      page?: string;
      limit?: string;
    },
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.approvalsService.getManagementApprovalHistory(
      req.user.id,
      query,
    );
  }

  @Get('management-history/:actionLogId')
  @RequireRoles('MANAGEMENT')
  @RequirePermissions('workflow.history.read')
  getManagementApprovalHistoryDetail(
    @Param('actionLogId') actionLogId: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.approvalsService.getManagementApprovalHistoryDetail(
      req.user.id,
      actionLogId,
    );
  }

  // ==========================================
  // APPROVAL HISTORY RECAP
  // GET /approvals/history
  // ==========================================

  @Get('history')
  @RequireRoles('DOCUMENT_CONTROL', 'MANAGEMENT')
  @RequirePermissions('workflow.history.read')
  getApprovalHistory(
    @Query()
    query: {
      search?: string;
      status?: string;
      workflow?: string;
      fromDate?: string;
      toDate?: string;
      page?: string;
      limit?: string;
    },
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.approvalsService.getApprovalHistory(req.user.id, query);
  }

  // ==========================================
  // APPROVAL HISTORY DETAIL
  // GET /approvals/history/:approvalRequestId
  // ==========================================

  @Get('history/:approvalRequestId')
  @RequireRoles('DOCUMENT_CONTROL', 'MANAGEMENT')
  @RequirePermissions('workflow.history.read')
  getApprovalHistoryDetail(
    @Param('approvalRequestId') approvalRequestId: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.approvalsService.getApprovalHistoryDetail(
      req.user.id,
      approvalRequestId,
    );
  }

  @Get('review-requests')
  @RequirePermissions('workflow.history.read')
  getReviewRequests(
    @Query()
    query: { search?: string; status?: string; page?: string; limit?: string },
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.approvalsService.getReviewRequests(req.user.id, query);
  }

  @Get('review-requests/:approvalRequestId')
  @RequirePermissions('workflow.history.read')
  getReviewRequestDetail(
    @Param('approvalRequestId') approvalRequestId: string,
    @Req() req: Request & { user: { id: string } },
  ) {
    return this.approvalsService.getReviewRequestDetail(
      req.user.id,
      approvalRequestId,
    );
  }

  // ==========================================
  // SUBMIT WORKING COPY FOR APPROVAL
  // POST /approvals/documents/:documentId/working-copies/:workingCopyId/submit
  // ==========================================

  @Post('documents/:documentId/working-copies/:workingCopyId/submit')
  @RequireRoles('DEPARTMENT_HEAD')
  @RequirePermissions('approval.submit')
  submitApproval(
    @Param('documentId') documentId: string,
    @Param('workingCopyId') workingCopyId: string,
    @Body() dto: SubmitApprovalDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.submitApproval(
      documentId,
      workingCopyId,
      dto,
      req.user.id,
    );
  }

  // ==========================================
  // APPROVE CURRENT WORKFLOW STEP
  // POST /approvals/requests/:approvalRequestId/approve
  // ==========================================

  @Post('requests/:approvalRequestId/approve')
  @RequirePermissions('approval.execute')
  approveStep(
    @Param('approvalRequestId') approvalRequestId: string,
    @Body() dto: ApproveStepDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.approveStep(
      approvalRequestId,
      dto,
      req.user.id,
    );
  }

  // ==========================================
  // RETURN TO SUBMITTER
  // POST /approvals/requests/:approvalRequestId/return
  // ==========================================

  @Post('requests/:approvalRequestId/return')
  @RequirePermissions('approval.return')
  returnToSubmitter(
    @Param('approvalRequestId') approvalRequestId: string,
    @Body() dto: ReturnStepDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.returnToSubmitter(
      approvalRequestId,
      dto,
      req.user.id,
    );
  }

  // ==========================================
  // REJECT CURRENT WORKFLOW STEP
  // POST /approvals/requests/:approvalRequestId/reject
  // ==========================================

  @Post('requests/:approvalRequestId/reject')
  @RequirePermissions('approval.reject')
  rejectStep(
    @Param('approvalRequestId') approvalRequestId: string,
    @Body() dto: RejectStepDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.rejectStep(
      approvalRequestId,
      dto,
      req.user.id,
    );
  }

  // ==========================================
  // ROLLBACK TO PREVIOUS APPROVAL STEP
  // POST /approvals/requests/:approvalRequestId/rollback
  // ==========================================

  @Post('requests/:approvalRequestId/rollback')
  @RequirePermissions('approval.return')
  rollbackToPreviousStep(
    @Param('approvalRequestId') approvalRequestId: string,
    @Body() dto: RollbackStepDto,
    @Req()
    req: Request & {
      user: {
        id: string;
      };
    },
  ) {
    return this.approvalsService.rollbackToPreviousStep(
      approvalRequestId,
      dto,
      req.user.id,
    );
  }
}
