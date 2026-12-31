import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Logger,
} from '@nestjs/common';

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';
import { DocumentsService } from '../documents/documents.service.js';

import { SubmitApprovalDto } from './dto/submit-approval.dto.js';
import { ApproveStepDto } from './dto/approve-step.dto.js';
import { RejectStepDto } from './dto/reject-step.dto.js';
import { ReturnStepDto } from './dto/return-step.dto.js';
import { RollbackStepDto } from './dto/rollback-step.dto.js';
import { CreateWorkflowDto } from './dto/create-workflow.dto.js';
import { UpdateWorkflowDto } from './dto/update-workflow.dto.js';
import {
  ApprovalDecisionAction,
  ApprovalRequestStatus,
  DocumentClassification,
  NotificationType,
  Prisma,
} from '../generated/prisma/client.js';

import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ApprovalWhatsappNotificationService } from './approval-whatsapp-notification.service.js';

@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
    private readonly documentsService: DocumentsService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly approvalNotificationService: ApprovalWhatsappNotificationService,
  ) {}

  private async createApprovalNotification(params: {
    recipientId: string;
    type: NotificationType;
    title: string;
    message: string;
    data?: Prisma.InputJsonValue;
  }): Promise<void> {
    try {
      const isEnabled = await this.settingsService.getBooleanSetting(
        'notification.approval_enabled',
      );

      if (!isEnabled) {
        return;
      }

      await this.notificationsService.createNotification({
        recipientId: params.recipientId,
        type: params.type,
        title: params.title,
        message: params.message,
        data: params.data,
      });
    } catch (error) {
      this.logger.error(
        `Gagal membuat notifikasi approval untuk user ${params.recipientId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  private canAccessStepByDepartmentScope(params: {
    userDepartmentId: string | null;
    documentDepartmentId: string | null;
    departmentScope: string;
    specificDepartmentId: string | null;
    approverRoleCode: string | null | undefined;
    isRevision: boolean;
  }): boolean {
    const isDocumentControlRevision =
      params.isRevision && params.approverRoleCode === 'DOCUMENT_CONTROL';

    if (isDocumentControlRevision) {
      return true;
    }

    if (params.departmentScope === 'DOCUMENT_DEPARTMENT') {
      return (
        !!params.userDepartmentId &&
        params.userDepartmentId === params.documentDepartmentId
      );
    }

    if (params.departmentScope === 'SPECIFIC_DEPARTMENT') {
      return (
        !!params.specificDepartmentId &&
        params.userDepartmentId === params.specificDepartmentId
      );
    }

    // ANY_DEPARTMENT tidak memiliki pembatasan department.
    return true;
  }

  private async getApprovalStepRecipientIds(params: {
    approverRoleId: string;
    departmentScope: string;
    specificDepartmentId: string | null;
    documentDepartmentId: string | null;
    assignedUserId: string | null;
    isRevision: boolean;
  }): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        ...(params.assignedUserId ? { id: params.assignedUserId } : {}),
      },
      select: {
        id: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: {
                id: true,
                code: true,
              },
            },
          },
        },
      },
    });

    return users
      .filter((user) => {
        const approverRole = user.userRoles.find(
          ({ role }) => role.id === params.approverRoleId,
        )?.role;

        // Jika assignedUserId terisi, HANYA user tersebut yang berhak
        // (tetap fail closed jika user nonaktif atau kehilangan role approver).
        if (params.assignedUserId) {
          return user.id === params.assignedUserId && Boolean(approverRole);
        }

        if (!approverRole) {
          return false;
        }

        return this.canAccessStepByDepartmentScope({
          userDepartmentId: user.departmentId,
          documentDepartmentId: params.documentDepartmentId,
          departmentScope: params.departmentScope,
          specificDepartmentId: params.specificDepartmentId,
          approverRoleCode: approverRole.code,
          isRevision: params.isRevision,
        });
      })
      .map((user) => user.id);
  }

  private async resolveWorkflowStepApprovers(
    tx: Prisma.TransactionClient,
    steps: Array<{
      name: string;
      approverRoleId?: string;
      assignedUserId?: string;
    }>,
    options: { requireAssignedUser: boolean },
  ): Promise<
    Array<{
      approverRoleId: string;
      assignedUserId: string | null;
    }>
  > {
    const allowedRoleCodes = new Set(['MANAGEMENT', 'DOCUMENT_CONTROL']);

    if (options.requireAssignedUser) {
      const missingAssignedUser = steps.find((step) => !step.assignedUserId);
      if (missingAssignedUser) {
        throw new BadRequestException(
          `Step "${missingAssignedUser.name}" wajib menentukan user approver.`,
        );
      }
    }

    const assignedUserIds = [
      ...new Set(
        steps
          .map((step) => step.assignedUserId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    const usersById = new Map<
      string,
      {
        id: string;
        isActive: boolean;
        userRoles: Array<{
          role: {
            id: string;
            code: string;
            rolePermissions: Array<{
              permission: {
                code: string;
              };
            }>;
          };
        }>;
      }
    >();

    if (assignedUserIds.length > 0) {
      const users = await tx.user.findMany({
        where: { id: { in: assignedUserIds } },
        select: {
          id: true,
          isActive: true,
          userRoles: {
            select: {
              role: {
                select: {
                  id: true,
                  code: true,
                  rolePermissions: {
                    select: {
                      permission: {
                        select: { code: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      for (const user of users) {
        usersById.set(user.id, user);
      }
    }

    const legacyRoleIds = [
      ...new Set(
        steps
          .filter((step) => !step.assignedUserId && step.approverRoleId)
          .map((step) => step.approverRoleId as string),
      ),
    ];

    const validLegacyRoleIds = new Set<string>();
    if (legacyRoleIds.length > 0) {
      const roles = await tx.role.findMany({
        where: { id: { in: legacyRoleIds } },
        select: { id: true },
      });
      for (const role of roles) {
        validLegacyRoleIds.add(role.id);
      }
    }

    return steps.map((step) => {
      if (step.assignedUserId) {
        const user = usersById.get(step.assignedUserId);

        if (!user) {
          throw new BadRequestException(
            `User approver pada step "${step.name}" tidak ditemukan.`,
          );
        }

        if (!user.isActive) {
          throw new BadRequestException(
            `User approver pada step "${step.name}" tidak aktif.`,
          );
        }

        const allowedRoles = user.userRoles
          .map(({ role }) => role)
          .filter((role) => allowedRoleCodes.has(role.code))
          .sort((a, b) => a.code.localeCompare(b.code));

        if (allowedRoles.length === 0) {
          throw new BadRequestException(
            `User approver pada step "${step.name}" harus memiliki role MANAGEMENT atau DOCUMENT_CONTROL.`,
          );
        }

        const eligibleRoles = allowedRoles.filter((role) =>
          role.rolePermissions.some(
            ({ permission }) => permission.code === 'approval.execute',
          ),
        );

        if (eligibleRoles.length === 0) {
          throw new BadRequestException(
            `User approver pada step "${step.name}" tidak memiliki permission approval.execute.`,
          );
        }

        let resolvedRoleId: string;
        if (step.approverRoleId) {
          const matchedRole = eligibleRoles.find(
            (role) => role.id === step.approverRoleId,
          );
          if (!matchedRole) {
            throw new BadRequestException(
              `Role approver pada step "${step.name}" tidak sesuai dengan role eligible milik user yang dipilih.`,
            );
          }
          resolvedRoleId = matchedRole.id;
        } else {
          resolvedRoleId = eligibleRoles[0].id;
        }

        return {
          approverRoleId: resolvedRoleId,
          assignedUserId: user.id,
        };
      }

      if (!step.approverRoleId) {
        throw new BadRequestException(
          `Step "${step.name}" wajib menentukan user approver atau role approver.`,
        );
      }

      if (!validLegacyRoleIds.has(step.approverRoleId)) {
        throw new BadRequestException(
          'Terdapat Role approver yang tidak ditemukan.',
        );
      }

      return {
        approverRoleId: step.approverRoleId,
        assignedUserId: null,
      };
    });
  }

  // ==========================================
  // CREATE APPROVAL WORKFLOW TEMPLATE
  // ==========================================

  async createWorkflow(dto: CreateWorkflowDto, userId: string) {
    const name = dto.name.trim();

    if (!name) {
      throw new BadRequestException('Nama workflow wajib diisi.');
    }

    // ==========================================
    // VALIDASI DOCUMENT TYPE
    // ==========================================

    const appliesToAllDocumentTypes = dto.appliesToAllDocumentTypes ?? true;
    const requestedClassifications = dto.classifications ?? [];
    const classifications = [...new Set(requestedClassifications)];

    if (classifications.length === 0) {
      throw new BadRequestException(
        'Workflow wajib memiliki minimal satu Document Classification.',
      );
    }

    if (classifications.length !== requestedClassifications.length) {
      throw new BadRequestException(
        'Document Classification tidak boleh dipilih lebih dari satu kali.',
      );
    }

    if (
      classifications.some(
        (classification) =>
          !Object.values(DocumentClassification).includes(classification),
      )
    ) {
      throw new BadRequestException('Document Classification tidak valid.');
    }

    const requestedDocumentTypeIds = dto.documentTypeIds ?? [];
    const documentTypeIds = appliesToAllDocumentTypes
      ? []
      : [...new Set(requestedDocumentTypeIds)];

    if (!appliesToAllDocumentTypes && documentTypeIds.length === 0) {
      throw new BadRequestException(
        'Workflow wajib memiliki minimal satu Document Type atau mencakup semua tipe dokumen.',
      );
    }

    if (
      !appliesToAllDocumentTypes &&
      documentTypeIds.length !== requestedDocumentTypeIds.length
    ) {
      throw new BadRequestException(
        'Document Type tidak boleh dipilih lebih dari satu kali.',
      );
    }

    // ==========================================
    // VALIDASI APPROVAL STEPS
    // ==========================================

    const stepOrders = dto.steps.map((step) => step.stepOrder);

    if (new Set(stepOrders).size !== stepOrders.length) {
      throw new BadRequestException(
        'Urutan approval step tidak boleh duplikat.',
      );
    }

    // Digital Signature masih ditunda
    if (dto.steps.some((step) => step.actionType !== 'APPROVAL')) {
      throw new BadRequestException(
        'Saat ini workflow hanya mendukung tindakan APPROVAL.',
      );
    }

    // Validasi Department Scope
    for (const step of dto.steps) {
      if (
        step.departmentScope === 'SPECIFIC_DEPARTMENT' &&
        !step.specificDepartmentId
      ) {
        throw new BadRequestException(
          `Step "${step.name}" wajib menentukan departemen.`,
        );
      }

      if (
        step.departmentScope !== 'SPECIFIC_DEPARTMENT' &&
        step.specificDepartmentId
      ) {
        throw new BadRequestException(
          `Step "${step.name}" tidak boleh menentukan departemen khusus.`,
        );
      }
    }

    // ==========================================
    // CEK NAMA WORKFLOW
    // ==========================================

    const existingWorkflow = await this.prisma.approvalWorkflow.findFirst({
      where: {
        name: {
          equals: name,
          mode: 'insensitive',
        },
        version: 1,
      },
    });

    if (existingWorkflow) {
      throw new ConflictException(
        'Workflow dengan nama tersebut sudah tersedia.',
      );
    }

    // ==========================================
    // CREATE WORKFLOW TRANSACTION
    // ==========================================

    const result = await this.prisma.$transaction(async (tx) => {
      // Validasi Document Type
      const documentTypes = appliesToAllDocumentTypes
        ? []
        : await tx.documentType.findMany({
            where: {
              id: { in: documentTypeIds },
              isActive: true,
            },
            select: { id: true },
          });

      if (
        !appliesToAllDocumentTypes &&
        documentTypes.length !== documentTypeIds.length
      ) {
        throw new BadRequestException(
          'Terdapat Document Type yang tidak ditemukan atau tidak aktif.',
        );
      }

      // Validasi User Approver & derive Approver Role
      const resolvedStepApprovers = await this.resolveWorkflowStepApprovers(
        tx,
        dto.steps,
        { requireAssignedUser: true },
      );

      // Validasi Specific Department
      const specificDepartmentIds = [
        ...new Set(
          dto.steps
            .map((step) => step.specificDepartmentId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];

      if (specificDepartmentIds.length > 0) {
        const departments = await tx.department.findMany({
          where: {
            id: { in: specificDepartmentIds },
            isActive: true,
          },
          select: {
            id: true,
          },
        });

        if (departments.length !== specificDepartmentIds.length) {
          throw new BadRequestException(
            'Terdapat departemen yang tidak ditemukan atau tidak aktif.',
          );
        }
      }

      // ==========================================
      // SIMPAN WORKFLOW + MAPPING + STEPS
      // ==========================================

      return tx.approvalWorkflow.create({
        data: {
          name,
          description: dto.description?.trim() || null,
          version: 1,
          isActive: false,
          appliesToAllDocumentTypes,

          classificationMappings: {
            create: classifications.map((classification) => ({
              classification,
            })),
          },

          documentTypeMappings: {
            create: documentTypeIds.map((documentTypeId) => ({
              documentTypeId,
            })),
          },

          steps: {
            create: dto.steps.map((step, index) => ({
              stepOrder: step.stepOrder,
              name: step.name.trim(),
              actionType: step.actionType,
              approverRoleId: resolvedStepApprovers[index].approverRoleId,
              assignedUserId: resolvedStepApprovers[index].assignedUserId,
              departmentScope: step.departmentScope ?? 'DOCUMENT_DEPARTMENT',
              specificDepartmentId: step.specificDepartmentId ?? null,
            })),
          },
        },

        // PENTING: INCLUDE BERADA DI LUAR DATA
        include: {
          classificationMappings: true,
          documentTypeMappings: {
            include: {
              documentType: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },

          steps: {
            orderBy: {
              stepOrder: 'asc',
            },

            include: {
              approverRole: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
              assignedUser: {
                select: {
                  id: true,
                  fullName: true,
                  email: true,
                  department: {
                    select: {
                      id: true,
                      code: true,
                      name: true,
                    },
                  },
                },
              },

              specificDepartment: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },
        },
      });
    });

    // ==========================================
    // AUDIT LOG
    // ==========================================

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_WORKFLOW_CREATED',
      entityType: 'ApprovalWorkflow',
      entityId: result.id,

      metadata: {
        name: result.name,
        version: result.version,
        isActive: result.isActive,
        classifications,
        documentTypeIds,

        steps: result.steps.map((step) => ({
          stepOrder: step.stepOrder,
          name: step.name,
          approverRoleId: step.approverRoleId,
          assignedUserId: step.assignedUserId,
          departmentScope: step.departmentScope,
        })),
      },
    });

    return {
      message: 'Approval Workflow berhasil dibuat.',
      data: result,
    };
  }

  // ==========================================
  // GET APPROVAL WORKFLOW TEMPLATES
  // ==========================================

  async getWorkflows() {
    const workflows = await this.prisma.approvalWorkflow.findMany({
      where: { archivedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { name: 'asc' }],
      include: {
        classificationMappings: {
          select: { classification: true },
        },
        documentTypeMappings: {
          include: {
            documentType: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        steps: {
          orderBy: {
            stepOrder: 'asc',
          },
          include: {
            approverRole: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
            assignedUser: {
              select: {
                id: true,
                fullName: true,
                email: true,
                department: {
                  select: {
                    id: true,
                    code: true,
                    name: true,
                  },
                },
              },
            },
            specificDepartment: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        _count: {
          select: {
            requests: true,
          },
        },
      },
    });

    return {
      data: workflows.map((workflow) => ({
        id: workflow.id,
        name: workflow.name,
        description: workflow.description,
        version: workflow.version,
        isActive: workflow.isActive,
        appliesToAllDocumentTypes: workflow.appliesToAllDocumentTypes,
        archivedAt: workflow.archivedAt,
        classifications: workflow.classificationMappings.map(
          (mapping) => mapping.classification,
        ),
        createdAt: workflow.createdAt,
        updatedAt: workflow.updatedAt,

        documentTypes: workflow.documentTypeMappings.map(
          (mapping) => mapping.documentType,
        ),

        steps: workflow.steps.map((step) => ({
          id: step.id,
          stepOrder: step.stepOrder,
          name: step.name,
          actionType: step.actionType,
          approverRoleId: step.approverRoleId,
          approverRole: step.approverRole,
          assignedUserId: step.assignedUserId,
          assignedUser: step.assignedUser
            ? {
                id: step.assignedUser.id,
                name: step.assignedUser.fullName,
                email: step.assignedUser.email,
                department: step.assignedUser.department,
              }
            : null,
          departmentScope: step.departmentScope,
          specificDepartment: step.specificDepartment,
        })),

        totalSteps: workflow.steps.length,
        totalRequests: workflow._count.requests,
      })),

      total: workflows.length,
    };
  }

  // ==========================================
  // GET APPROVAL WORKFLOW DETAIL
  // ==========================================

  async getWorkflowDetail(workflowId: string) {
    const workflow = await this.prisma.approvalWorkflow.findUnique({
      where: {
        id: workflowId,
      },
      include: {
        classificationMappings: {
          select: { classification: true },
        },
        documentTypeMappings: {
          include: {
            documentType: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        steps: {
          orderBy: {
            stepOrder: 'asc',
          },
          include: {
            approverRole: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
            assignedUser: {
              select: {
                id: true,
                fullName: true,
                email: true,
                department: {
                  select: {
                    id: true,
                    code: true,
                    name: true,
                  },
                },
              },
            },
            specificDepartment: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        _count: {
          select: {
            requests: true,
          },
        },
      },
    });

    if (!workflow) {
      throw new NotFoundException('Approval Workflow tidak ditemukan.');
    }

    return {
      data: {
        id: workflow.id,
        name: workflow.name,
        description: workflow.description,
        version: workflow.version,
        isActive: workflow.isActive,
        appliesToAllDocumentTypes: workflow.appliesToAllDocumentTypes,
        archivedAt: workflow.archivedAt,
        classifications: workflow.classificationMappings.map(
          (mapping) => mapping.classification,
        ),
        createdAt: workflow.createdAt,
        updatedAt: workflow.updatedAt,

        documentTypes: workflow.documentTypeMappings.map(
          (mapping) => mapping.documentType,
        ),

        steps: workflow.steps.map((step) => ({
          id: step.id,
          stepOrder: step.stepOrder,
          name: step.name,
          actionType: step.actionType,
          approverRoleId: step.approverRoleId,
          approverRole: step.approverRole,
          assignedUserId: step.assignedUserId,
          assignedUser: step.assignedUser
            ? {
                id: step.assignedUser.id,
                name: step.assignedUser.fullName,
                email: step.assignedUser.email,
                department: step.assignedUser.department,
              }
            : null,
          departmentScope: step.departmentScope,
          specificDepartment: step.specificDepartment,
        })),

        totalSteps: workflow.steps.length,
        totalRequests: workflow._count.requests,
      },
    };
  }

  // ==========================================
  // UPDATE APPROVAL WORKFLOW TEMPLATE
  // ==========================================

  async updateWorkflow(
    workflowId: string,
    dto: UpdateWorkflowDto,
    userId: string,
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "ApprovalWorkflow" WHERE "id" = ${workflowId}::uuid FOR UPDATE`,
      );

      const workflow = await tx.approvalWorkflow.findUnique({
        where: { id: workflowId },
        include: {
          classificationMappings: {
            select: { classification: true },
          },
          _count: {
            select: {
              requests: true,
            },
          },
        },
      });

      if (!workflow) {
        throw new NotFoundException('Approval Workflow tidak ditemukan.');
      }

      if (workflow.archivedAt) {
        throw new ConflictException(
          'Workflow yang sudah diarsipkan tidak dapat diedit.',
        );
      }

      // Workflow yang sudah pernah digunakan tidak boleh diedit
      if (workflow._count.requests > 0) {
        throw new ConflictException(
          'Workflow sudah memiliki histori approval dan tidak dapat diubah. Buat versi workflow baru untuk perubahan konfigurasi.',
        );
      }

      if (dto.name !== undefined && !dto.name.trim()) {
        throw new BadRequestException('Nama workflow wajib diisi.');
      }

      if (dto.steps !== undefined && dto.steps.length === 0) {
        throw new BadRequestException(
          'Workflow wajib memiliki minimal satu approval step.',
        );
      }

      const appliesToAllDocumentTypes =
        dto.appliesToAllDocumentTypes ?? workflow.appliesToAllDocumentTypes;

      let classifications: DocumentClassification[] | undefined;

      if (dto.classifications !== undefined) {
        classifications = [...new Set(dto.classifications)];

        if (classifications.length !== dto.classifications.length) {
          throw new BadRequestException(
            'Document Classification tidak boleh dipilih lebih dari satu kali.',
          );
        }

        if (
          classifications.some(
            (classification) =>
              !Object.values(DocumentClassification).includes(classification),
          )
        ) {
          throw new BadRequestException('Document Classification tidak valid.');
        }
      }

      if (
        !appliesToAllDocumentTypes &&
        dto.documentTypeIds !== undefined &&
        dto.documentTypeIds.length === 0
      ) {
        throw new BadRequestException(
          'Workflow wajib memiliki minimal satu Document Type.',
        );
      }

      if (
        !appliesToAllDocumentTypes &&
        workflow.appliesToAllDocumentTypes &&
        dto.documentTypeIds === undefined
      ) {
        throw new BadRequestException(
          'Pilih minimal satu Document Type saat cakupan semua tipe dokumen dinonaktifkan.',
        );
      }

      // VALIDASI NAMA WORKFLOW
      const name = dto.name?.trim();

      if (name) {
        const existingWorkflow = await tx.approvalWorkflow.findFirst({
          where: {
            id: { not: workflowId },
            name: {
              equals: name,
              mode: 'insensitive',
            },
            version: workflow.version,
          },
        });

        if (existingWorkflow) {
          throw new ConflictException(
            'Workflow dengan nama tersebut sudah tersedia.',
          );
        }
      }

      // VALIDASI DOCUMENT TYPE
      let documentTypeIds: string[] | undefined;

      if (dto.documentTypeIds !== undefined) {
        documentTypeIds = appliesToAllDocumentTypes
          ? []
          : [...new Set(dto.documentTypeIds)];

        if (documentTypeIds.length !== dto.documentTypeIds.length) {
          throw new BadRequestException(
            'Document Type tidak boleh dipilih lebih dari satu kali.',
          );
        }

        const documentTypes = appliesToAllDocumentTypes
          ? []
          : await tx.documentType.findMany({
              where: {
                id: { in: documentTypeIds },
                isActive: true,
              },
              select: { id: true },
            });

        if (
          !appliesToAllDocumentTypes &&
          documentTypes.length !== documentTypeIds.length
        ) {
          throw new BadRequestException(
            'Terdapat Document Type yang tidak ditemukan atau tidak aktif.',
          );
        }
      }

      if (dto.appliesToAllDocumentTypes === true) {
        documentTypeIds = [];
      }

      // VALIDASI APPROVAL STEPS
      let resolvedStepApprovers: Array<{
        approverRoleId: string;
        assignedUserId: string | null;
      }> = [];

      if (dto.steps !== undefined) {
        const stepOrders = dto.steps.map((step) => step.stepOrder);

        if (new Set(stepOrders).size !== stepOrders.length) {
          throw new BadRequestException(
            'Urutan approval step tidak boleh duplikat.',
          );
        }

        if (dto.steps.some((step) => step.actionType !== 'APPROVAL')) {
          throw new BadRequestException(
            'Saat ini workflow hanya mendukung tindakan APPROVAL.',
          );
        }

        for (const step of dto.steps) {
          if (!step.name.trim()) {
            throw new BadRequestException('Nama approval step wajib diisi.');
          }

          if (
            step.departmentScope === 'SPECIFIC_DEPARTMENT' &&
            !step.specificDepartmentId
          ) {
            throw new BadRequestException(
              `Step "${step.name}" wajib menentukan departemen.`,
            );
          }

          if (
            step.departmentScope !== 'SPECIFIC_DEPARTMENT' &&
            step.specificDepartmentId
          ) {
            throw new BadRequestException(
              `Step "${step.name}" tidak boleh menentukan departemen khusus.`,
            );
          }
        }

        // VALIDASI USER APPROVER / ROLE APPROVER (mendukung workflow lama)
        resolvedStepApprovers = await this.resolveWorkflowStepApprovers(
          tx,
          dto.steps,
          { requireAssignedUser: false },
        );

        // VALIDASI SPECIFIC DEPARTMENT
        const specificDepartmentIds = [
          ...new Set(
            dto.steps
              .map((step) => step.specificDepartmentId)
              .filter((id): id is string => Boolean(id)),
          ),
        ];

        if (specificDepartmentIds.length > 0) {
          const departments = await tx.department.findMany({
            where: {
              id: { in: specificDepartmentIds },
              isActive: true,
            },
            select: { id: true },
          });

          if (departments.length !== specificDepartmentIds.length) {
            throw new BadRequestException(
              'Terdapat departemen yang tidak ditemukan atau tidak aktif.',
            );
          }
        }
      }

      // UPDATE WORKFLOW
      return tx.approvalWorkflow.update({
        where: { id: workflowId },
        data: {
          ...(name !== undefined ? { name } : {}),

          ...(dto.description !== undefined
            ? {
                description: dto.description.trim() || null,
              }
            : {}),

          ...(dto.appliesToAllDocumentTypes !== undefined
            ? { appliesToAllDocumentTypes }
            : {}),

          ...(classifications !== undefined
            ? {
                classificationMappings: {
                  deleteMany: {},
                  create: classifications.map((classification) => ({
                    classification,
                  })),
                },
              }
            : {}),

          ...(documentTypeIds !== undefined
            ? {
                documentTypeMappings: {
                  deleteMany: {},
                  create: documentTypeIds.map((documentTypeId) => ({
                    documentTypeId,
                  })),
                },
              }
            : {}),

          ...(dto.steps !== undefined
            ? {
                steps: {
                  deleteMany: {},
                  create: dto.steps.map((step, index) => ({
                    stepOrder: step.stepOrder,
                    name: step.name.trim(),
                    actionType: step.actionType,
                    approverRoleId: resolvedStepApprovers[index].approverRoleId,
                    assignedUserId: resolvedStepApprovers[index].assignedUserId,
                    departmentScope:
                      step.departmentScope ?? 'DOCUMENT_DEPARTMENT',
                    specificDepartmentId: step.specificDepartmentId ?? null,
                  })),
                },
              }
            : {}),
        },
        include: {
          classificationMappings: true,
          documentTypeMappings: {
            include: {
              documentType: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },
          steps: {
            orderBy: { stepOrder: 'asc' },
            include: {
              approverRole: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
              assignedUser: {
                select: {
                  id: true,
                  fullName: true,
                  email: true,
                  department: {
                    select: {
                      id: true,
                      code: true,
                      name: true,
                    },
                  },
                },
              },
              specificDepartment: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },
        },
      });
    });

    // AUDIT LOG
    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_WORKFLOW_UPDATED',
      entityType: 'ApprovalWorkflow',
      entityId: result.id,
      metadata: {
        name: result.name,
        version: result.version,
        isActive: result.isActive,
        classifications: result.classificationMappings.map(
          (mapping) => mapping.classification,
        ),
        documentTypeIds: result.documentTypeMappings.map(
          (mapping) => mapping.documentTypeId,
        ),
        steps: result.steps.map((step) => ({
          stepOrder: step.stepOrder,
          name: step.name,
          approverRoleId: step.approverRoleId,
          assignedUserId: step.assignedUserId,
          departmentScope: step.departmentScope,
        })),
      },
    });

    return {
      message: 'Approval Workflow berhasil diperbarui.',
      data: result,
    };
  }

  // ==========================================
  // ACTIVATE APPROVAL WORKFLOW TEMPLATE
  // ==========================================

  async activateWorkflow(workflowId: string, userId: string) {
    const result = await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT "id" FROM "ApprovalWorkflow" WHERE "id" = ${workflowId}::uuid FOR UPDATE`,
        );

        const workflow = await tx.approvalWorkflow.findUnique({
          where: { id: workflowId },
          include: {
            classificationMappings: {
              select: { classification: true },
            },
            documentTypeMappings: {
              select: {
                documentTypeId: true,
                documentType: { select: { code: true, name: true } },
              },
            },
            steps: {
              select: {
                id: true,
              },
            },
          },
        });

        if (!workflow) {
          throw new NotFoundException('Approval Workflow tidak ditemukan.');
        }

        const classifications = workflow.classificationMappings.map(
          (mapping) => mapping.classification,
        );

        if (workflow.archivedAt) {
          throw new ConflictException(
            'Workflow yang sudah diarsipkan tidak dapat diaktifkan kembali.',
          );
        }

        if (classifications.length === 0) {
          throw new BadRequestException(
            'Workflow belum memiliki Document Classification. Tambahkan minimal satu Classification sebelum aktivasi.',
          );
        }

        if (workflow.isActive) {
          throw new ConflictException(
            'Approval Workflow sudah berstatus Active.',
          );
        }

        if (
          !workflow.appliesToAllDocumentTypes &&
          workflow.documentTypeMappings.length === 0
        ) {
          throw new BadRequestException(
            'Workflow wajib memiliki minimal satu Document Type.',
          );
        }

        if (workflow.steps.length === 0) {
          throw new BadRequestException(
            'Workflow wajib memiliki minimal satu Approval Step.',
          );
        }

        const activeWorkflows = await tx.approvalWorkflow.findMany({
          where: {
            id: { not: workflowId },
            isActive: true,
            archivedAt: null,
          },
          include: {
            classificationMappings: {
              select: { classification: true },
            },
            documentTypeMappings: {
              select: {
                documentTypeId: true,
                documentType: { select: { code: true, name: true } },
              },
            },
          },
        });

        const conflictingWorkflow = activeWorkflows
          .map((activeWorkflow) => {
            const overlappingClassifications = classifications.filter(
              (classification) =>
                activeWorkflow.classificationMappings.some(
                  (mapping) => mapping.classification === classification,
                ),
            );

            const activeDocumentTypeIds =
              activeWorkflow.documentTypeMappings.map(
                (mapping) => mapping.documentTypeId,
              );
            const overlappingDocumentTypeIds =
              workflow.appliesToAllDocumentTypes &&
              activeWorkflow.appliesToAllDocumentTypes
                ? []
                : workflow.appliesToAllDocumentTypes
                  ? activeDocumentTypeIds
                  : activeWorkflow.appliesToAllDocumentTypes
                    ? workflow.documentTypeMappings.map(
                        (mapping) => mapping.documentTypeId,
                      )
                    : workflow.documentTypeMappings
                        .map((mapping) => mapping.documentTypeId)
                        .filter((id) => activeDocumentTypeIds.includes(id));

            const documentTypesOverlap =
              workflow.appliesToAllDocumentTypes ||
              activeWorkflow.appliesToAllDocumentTypes ||
              overlappingDocumentTypeIds.length > 0;

            return overlappingClassifications.length > 0 && documentTypesOverlap
              ? {
                  workflow: activeWorkflow,
                  classifications: overlappingClassifications,
                  documentTypeIds: overlappingDocumentTypeIds,
                  allDocumentTypes:
                    workflow.appliesToAllDocumentTypes &&
                    activeWorkflow.appliesToAllDocumentTypes,
                }
              : null;
          })
          .find((conflict) => conflict !== null);

        if (conflictingWorkflow) {
          const overlappingDocumentTypeLabels =
            conflictingWorkflow.documentTypeIds.map((documentTypeId) => {
              const mapping = [
                ...workflow.documentTypeMappings,
                ...conflictingWorkflow.workflow.documentTypeMappings,
              ].find((item) => item.documentTypeId === documentTypeId);
              return mapping
                ? `${mapping.documentType.code} (${mapping.documentType.name})`
                : documentTypeId;
            });
          const typeScope = conflictingWorkflow.allDocumentTypes
            ? 'semua Document Type'
            : overlappingDocumentTypeLabels.length > 0
              ? `Document Type ${overlappingDocumentTypeLabels.join(', ')}`
              : 'Document Type yang dicakup bersama';
          throw new ConflictException(
            `Konflik dengan Workflow "${conflictingWorkflow.workflow.name}" pada Classification ${conflictingWorkflow.classifications.join(', ')} dan cakupan ${typeScope}.`,
          );
        }

        return tx.approvalWorkflow.update({
          where: { id: workflowId },
          data: {
            isActive: true,
          },
        });
      },
      {
        isolationLevel: 'Serializable',
      },
    );

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_WORKFLOW_ACTIVATED',
      entityType: 'ApprovalWorkflow',
      entityId: result.id,
      metadata: {
        name: result.name,
        version: result.version,
        isActive: result.isActive,
      },
    });

    return {
      message: 'Approval Workflow berhasil diaktifkan.',
      data: result,
    };
  }

  // ==========================================
  // DEACTIVATE APPROVAL WORKFLOW TEMPLATE
  // ==========================================

  async deactivateWorkflow(workflowId: string, userId: string) {
    const workflow = await this.prisma.approvalWorkflow.findUnique({
      where: { id: workflowId },
    });

    if (!workflow) {
      throw new NotFoundException('Approval Workflow tidak ditemukan.');
    }

    if (workflow.archivedAt) {
      throw new ConflictException(
        'Workflow sudah diarsipkan dan tidak dapat diubah statusnya.',
      );
    }

    if (!workflow.isActive) {
      throw new ConflictException(
        'Approval Workflow sudah berstatus Inactive.',
      );
    }

    const result = await this.prisma.approvalWorkflow.update({
      where: { id: workflowId },
      data: {
        isActive: false,
      },
    });

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_WORKFLOW_DEACTIVATED',
      entityType: 'ApprovalWorkflow',
      entityId: result.id,
      metadata: {
        name: result.name,
        version: result.version,
        isActive: result.isActive,
      },
    });

    return {
      message: 'Approval Workflow berhasil dinonaktifkan.',
      data: result,
    };
  }

  async archiveWorkflow(workflowId: string, userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      // Serialize archive against submissions so an in-flight submit cannot
      // create a request after the in-progress request check.
      await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "ApprovalWorkflow" WHERE "id" = ${workflowId}::uuid FOR UPDATE`,
      );

      const actor = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, isActive: true },
      });

      if (!actor?.isActive) {
        throw new ForbiddenException('Akun tidak aktif.');
      }

      const workflow = await tx.approvalWorkflow.findUnique({
        where: { id: workflowId },
        select: { id: true, name: true, isActive: true, archivedAt: true },
      });

      if (!workflow) {
        throw new NotFoundException('Approval Workflow tidak ditemukan.');
      }

      if (workflow.archivedAt) {
        return { workflow, alreadyArchived: true };
      }

      const inProgressCount = await tx.approvalRequest.count({
        where: { workflowId, status: 'IN_PROGRESS' },
      });

      if (inProgressCount > 0) {
        throw new ConflictException(
          'Workflow tidak dapat diarsipkan karena masih memiliki approval request yang sedang berjalan.',
        );
      }

      const archivedAt = new Date();
      const archivedWorkflow = await tx.approvalWorkflow.update({
        where: { id: workflowId },
        data: { archivedAt, isActive: false },
        select: { id: true, name: true, isActive: true, archivedAt: true },
      });

      return { workflow: archivedWorkflow, alreadyArchived: false };
    });

    if (!result.alreadyArchived) {
      await this.auditLog.log({
        actorUserId: userId,
        action: 'APPROVAL_WORKFLOW_ARCHIVED',
        entityType: 'ApprovalWorkflow',
        entityId: result.workflow.id,
        metadata: {
          name: result.workflow.name,
          archivedAt: result.workflow.archivedAt,
        },
      });
    }

    return {
      message: result.alreadyArchived
        ? 'Approval Workflow sudah diarsipkan.'
        : 'Approval Workflow berhasil diarsipkan.',
      data: result.workflow,
    };
  }

  // ==========================================
  // APPROVAL HISTORY RECAP
  // ==========================================

  private async getApprovalHistoryContext(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: { code: true },
            },
          },
        },
      },
    });

    const roleCodes = user?.userRoles.map(({ role }) => role.code) ?? [];

    if (
      !user?.isActive ||
      (!roleCodes.includes('DOCUMENT_CONTROL') &&
        !roleCodes.includes('MANAGEMENT'))
    ) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses ke Approval History.',
      );
    }
  }

  async getApprovalHistory(
    userId: string,
    query: {
      search?: string;
      status?: string;
      workflow?: string;
      fromDate?: string;
      toDate?: string;
      page?: string;
      limit?: string;
    },
  ) {
    await this.getApprovalHistoryContext(userId);

    const statusValues = Object.values(ApprovalRequestStatus) as string[];

    if (
      query.status &&
      query.status !== 'ALL' &&
      !statusValues.includes(query.status)
    ) {
      throw new BadRequestException('Filter status tidak valid.');
    }

    const page = Math.max(1, Number.parseInt(query.page || '1', 10) || 1);

    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(query.limit || '10', 10) || 10),
    );

    const search = query.search?.trim();
    const workflow = query.workflow?.trim();

    let fromDate: Date | undefined;
    let toDate: Date | undefined;

    if (query.fromDate) {
      fromDate = new Date(query.fromDate);

      if (Number.isNaN(fromDate.getTime())) {
        throw new BadRequestException('Tanggal awal tidak valid.');
      }
    }

    if (query.toDate) {
      toDate = new Date(query.toDate);

      if (Number.isNaN(toDate.getTime())) {
        throw new BadRequestException('Tanggal akhir tidak valid.');
      }

      toDate.setHours(23, 59, 59, 999);
    }

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new BadRequestException(
        'Tanggal awal tidak boleh melebihi tanggal akhir.',
      );
    }

    const where: Prisma.ApprovalRequestWhereInput = {
      document: {
        is: {
          deletedAt: null,
        },
      },

      ...(query.status && query.status !== 'ALL'
        ? {
            status: query.status as ApprovalRequestStatus,
          }
        : {}),

      ...(fromDate || toDate
        ? {
            submittedAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),

      ...(workflow
        ? {
            workflowName: {
              contains: workflow,
              mode: 'insensitive',
            },
          }
        : {}),

      ...(search
        ? {
            OR: [
              {
                document: {
                  is: {
                    documentNumber: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                },
              },
              {
                document: {
                  is: {
                    title: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                },
              },
              {
                workflowName: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                submittedBy: {
                  is: {
                    fullName: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [requests, total, statusGroups] = await Promise.all([
      this.prisma.approvalRequest.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          status: true,
          submittedAt: true,
          completedAt: true,
          workflowName: true,
          workflowVersion: true,
          revisionType: true,
          changeNotes: true,

          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              department: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
              documentType: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
            },
          },

          submittedBy: {
            select: {
              id: true,
              fullName: true,
            },
          },

          steps: {
            orderBy: { stepOrder: 'asc' },
            select: {
              id: true,
              stepOrder: true,
              stepName: true,
              status: true,
              actedAt: true,
              approverRole: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
              actedBy: {
                select: {
                  id: true,
                  fullName: true,
                },
              },
            },
          },

          actionLogs: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              action: true,
              comments: true,
              fromStepOrder: true,
              targetStepOrder: true,
              createdAt: true,
              actor: {
                select: {
                  id: true,
                  fullName: true,
                },
              },
            },
          },
        },
      }),

      this.prisma.approvalRequest.count({ where }),

      this.prisma.approvalRequest.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
    ]);

    const summary: Record<string, number> = {
      total: 0,
      IN_PROGRESS: 0,
      APPROVED: 0,
      REJECTED: 0,
      RETURNED: 0,
    };

    for (const group of statusGroups) {
      summary[group.status] = group._count._all;
      summary.total += group._count._all;
    }

    return {
      data: requests.map((request) => ({
        ...request,
        workflow: {
          id: null,
          name: request.workflowName,
          version: request.workflowVersion,
        },
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      summary,
    };
  }

  // ==========================================
  // APPROVAL HISTORY DETAIL
  // ==========================================

  async getApprovalHistoryDetail(userId: string, approvalRequestId: string) {
    await this.getApprovalHistoryContext(userId);

    const request = await this.prisma.approvalRequest.findFirst({
      where: {
        id: approvalRequestId,
        document: {
          is: {
            deletedAt: null,
          },
        },
      },
      select: {
        id: true,
        status: true,
        submittedAt: true,
        completedAt: true,
        workflowName: true,
        workflowVersion: true,
        revisionType: true,
        changeNotes: true,
        documentDate: true,
        expiredAt: true,

        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
            department: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
            documentType: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },

        submittedBy: {
          select: {
            id: true,
            fullName: true,
          },
        },

        steps: {
          orderBy: { stepOrder: 'asc' },
          select: {
            id: true,
            stepOrder: true,
            stepName: true,
            status: true,
            comments: true,
            actedAt: true,
            approverRole: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
            actedBy: {
              select: {
                id: true,
                fullName: true,
              },
            },
          },
        },

        actionLogs: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            action: true,
            comments: true,
            fromStepOrder: true,
            targetStepOrder: true,
            createdAt: true,
            actor: {
              select: {
                id: true,
                fullName: true,
              },
            },
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException('Riwayat persetujuan tidak ditemukan.');
    }

    return {
      ...request,
      workflow: {
        id: null,
        name: request.workflowName,
        version: request.workflowVersion,
      },
    };
  }

  // ==========================================
  // GET APPROVAL INBOX
  // ==========================================

  async getInbox(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: {
                id: true,
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif.');
    }

    const roleIds = user.userRoles.map(({ role }) => role.id);

    if (roleIds.length === 0) {
      return { data: [], total: 0, returnedRequests: [] };
    }

    const requests = await this.prisma.approvalRequest.findMany({
      where: {
        status: 'IN_PROGRESS',
        document: {
          deletedAt: null,
        },
        steps: {
          some: {
            status: 'PENDING',
            OR: [
              { assignedUserId: userId },
              {
                assignedUserId: null,
                approverRoleId: {
                  in: roleIds,
                },
              },
            ],
          },
        },
      },
      include: {
        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
            workspaceType: true,
            departmentId: true,
            department: {
              select: {
                id: true,
                name: true,
              },
            },
            documentType: {
              select: {
                id: true,
                name: true,
                code: true,
              },
            },
          },
        },
        submittedBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        workflow: {
          select: {
            id: true,
            name: true,
            version: true,
          },
        },
        workingCopy: {
          select: {
            id: true,
            originalFileName: true,
            status: true,
          },
        },
        steps: {
          orderBy: {
            stepOrder: 'asc',
          },
          include: {
            approverRole: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
            assignedUser: {
              select: {
                id: true,
                fullName: true,
              },
            },
            actedBy: {
              select: {
                id: true,
                fullName: true,
              },
            },
          },
        },
        actionLogs: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            action: true,
            comments: true,
            createdAt: true,
            actor: {
              select: {
                id: true,
                fullName: true,
                userRoles: {
                  select: { role: { select: { code: true, name: true } } },
                },
              },
            },
          },
        },
      },
      orderBy: {
        submittedAt: 'desc',
      },
    });

    const inbox = requests.filter((request) => {
      const currentStep = request.steps.find(
        (step) => step.stepOrder === request.currentStepOrder,
      );

      if (!currentStep || currentStep.status !== 'PENDING') {
        return false;
      }

      if (!roleIds.includes(currentStep.approverRoleId ?? '')) {
        return false;
      }

      if (currentStep.assignedUserId) {
        return currentStep.assignedUserId === userId;
      }

      return this.canAccessStepByDepartmentScope({
        userDepartmentId: user.departmentId,
        documentDepartmentId: request.document.departmentId,
        departmentScope: currentStep.departmentScope,
        specificDepartmentId: currentStep.specificDepartmentId,
        approverRoleCode: currentStep.approverRole?.code,
        isRevision: request.revisionType !== null,
      });
    });

    const isDocumentControl = user.userRoles.some(
      ({ role }) => role.code === 'DOCUMENT_CONTROL',
    );
    const returnedRequests = await this.prisma.approvalRequest.findMany({
      where: {
        submittedById: userId,
        status: 'RETURNED',
        revisionType: { not: null },
        document: { deletedAt: null },
        workingCopy: {
          is: {
            createdById: userId,
            status: 'DRAFT',
          },
        },
      },
      orderBy: [{ completedAt: 'desc' }, { submittedAt: 'desc' }],
      select: {
        id: true,
        status: true,
        submittedAt: true,
        completedAt: true,
        documentDate: true,
        expiredAt: true,
        revisionType: true,
        changeNotes: true,
        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
          },
        },
        workingCopy: {
          select: {
            id: true,
            originalFileName: true,
            mimeType: true,
            status: true,
          },
        },
        actionLogs: {
          where: { action: 'RETURN_TO_SUBMITTER' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            comments: true,
            createdAt: true,
            actor: { select: { fullName: true } },
          },
        },
      },
    });
    const recentDecisions = isDocumentControl
      ? await this.prisma.approvalRequest.findMany({
          where: {
            revisionType: { not: null },
            status: { in: ['APPROVED', 'REJECTED', 'RETURNED'] },
            document: { deletedAt: null },
            actionLogs: {
              some: {
                action: { in: ['APPROVE', 'REJECT', 'RETURN_TO_SUBMITTER'] },
              },
            },
          },
          orderBy: { completedAt: 'desc' },
          take: 15,
          select: {
            id: true,
            status: true,
            revisionType: true,
            completedAt: true,
            document: {
              select: { documentNumber: true, title: true },
            },
            actionLogs: {
              orderBy: { createdAt: 'desc' },
              select: {
                id: true,
                action: true,
                comments: true,
                createdAt: true,
                actor: {
                  select: {
                    id: true,
                    fullName: true,
                    userRoles: {
                      select: { role: { select: { code: true, name: true } } },
                    },
                  },
                },
              },
            },
          },
        })
      : [];

    return {
      data: inbox.map((request) => ({
        id: request.id,
        status: request.status,
        submittedAt: request.submittedAt,
        documentDate: request.documentDate,
        expiredAt: request.expiredAt,
        revisionType: request.revisionType,
        changeNotes: request.changeNotes,
        currentStepOrder: request.currentStepOrder,

        document: request.document,
        submittedBy: request.submittedBy,
        workflow: {
          id: request.workflow?.id ?? null,
          name: request.workflowName,
          version: request.workflowVersion,
        },
        workingCopy: request.workingCopy,

        currentStep: request.steps.find(
          (step) => step.stepOrder === request.currentStepOrder,
        ),

        steps: request.steps,
        actionLogs: request.actionLogs,
        totalSteps: request.steps.length,
        completedSteps: request.steps.filter(
          (step) => step.status === 'APPROVED',
        ).length,
      })),
      total: inbox.length,
      returnedRequests,
      recentDecisions: recentDecisions.map((request) => ({
        id: request.id,
        status: request.status,
        revisionType: request.revisionType,
        completedAt: request.completedAt,
        document: request.document,
        decision: request.actionLogs[0] ?? null,
        actionLogs: [...request.actionLogs].reverse(),
      })),
    };
  }

  private async getReviewRequestScope(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        departmentId: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });

    const codes = user?.userRoles.map(({ role }) => role.code) ?? [];
    const isDepartmentHead = codes.includes('DEPARTMENT_HEAD');

    if (!user?.isActive || !isDepartmentHead || !user.departmentId) {
      throw new ForbiddenException('Akses Review Requests tidak tersedia.');
    }

    return {
      departmentId: user.departmentId,
      isDocumentControl: false,
      isDepartmentHead,
    };
  }

  async getReviewRequests(
    userId: string,
    query: { search?: string; status?: string; page?: string; limit?: string },
  ) {
    const scope = await this.getReviewRequestScope(userId);
    const statusValues = Object.values(ApprovalRequestStatus) as string[];
    if (
      query.status &&
      query.status !== 'ALL' &&
      !statusValues.includes(query.status)
    ) {
      throw new BadRequestException('Filter status tidak valid.');
    }

    const page = Math.max(1, Number.parseInt(query.page || '1', 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(query.limit || '10', 10) || 10),
    );
    const search = query.search?.trim();
    const documentWhere: Prisma.DocumentWhereInput = {
      deletedAt: null,
      ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
    };
    const baseWhere: Prisma.ApprovalRequestWhereInput = {
      revisionType: { not: null },
      document: { is: documentWhere },
    };
    const where: Prisma.ApprovalRequestWhereInput = {
      ...baseWhere,
      ...(query.status && query.status !== 'ALL'
        ? { status: query.status as ApprovalRequestStatus }
        : {}),
      ...(search
        ? {
            document: {
              is: {
                ...documentWhere,
                OR: [
                  { title: { contains: search, mode: 'insensitive' } },
                  { documentNumber: { contains: search, mode: 'insensitive' } },
                ],
              },
            },
          }
        : {}),
    };

    const [requests, total, statusGroups, scopedTotal] = await Promise.all([
      this.prisma.approvalRequest.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          status: true,
          submittedAt: true,
          completedAt: true,
          revisionType: true,
          changeNotes: true,
          documentDate: true,
          expiredAt: true,
          currentStepOrder: true,
          workflowName: true,
          workflowVersion: true,
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              department: { select: { id: true, name: true, code: true } },
              documentType: { select: { id: true, name: true, code: true } },
              currentMajorVersion: true,
              currentMinorVersion: true,
            },
          },
          submittedBy: { select: { id: true, fullName: true } },
          workflow: { select: { id: true, name: true } },
          workingCopy: {
            select: { id: true, originalFileName: true, status: true },
          },
          steps: {
            orderBy: { stepOrder: 'asc' },
            select: {
              id: true,
              stepOrder: true,
              stepName: true,
              status: true,
              actedAt: true,
              approverRole: { select: { id: true, code: true, name: true } },
              actedBy: { select: { id: true, fullName: true } },
            },
          },
          actionLogs: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              action: true,
              comments: true,
              fromStepOrder: true,
              targetStepOrder: true,
              createdAt: true,
              actor: {
                select: {
                  id: true,
                  fullName: true,
                  userRoles: {
                    select: { role: { select: { code: true, name: true } } },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.approvalRequest.count({ where }),
      this.prisma.approvalRequest.groupBy({
        by: ['status'],
        where: baseWhere,
        _count: { _all: true },
      }),
      this.prisma.approvalRequest.count({ where: baseWhere }),
    ]);

    const summary = Object.fromEntries(
      statusValues.map((value) => [value, 0]),
    ) as Record<string, number>;
    for (const group of statusGroups) summary[group.status] = group._count._all;
    return {
      data: requests.map((request) => ({
        ...request,
        workflow: {
          id: request.workflow?.id ?? null,
          name: request.workflowName,
          version: request.workflowVersion,
        },
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      summary: { total: scopedTotal, ...summary },
      scope: scope.isDocumentControl ? 'ALL_DEPARTMENTS' : 'OWN_DEPARTMENT',
    };
  }

  async getReviewRequestDetail(userId: string, approvalRequestId: string) {
    const scope = await this.getReviewRequestScope(userId);

    const documentWhere: Prisma.DocumentWhereInput = {
      deletedAt: null,
      ...(scope.departmentId ? { departmentId: scope.departmentId } : {}),
    };

    return this.prisma.approvalRequest
      .findFirst({
        where: {
          id: approvalRequestId,
          revisionType: { not: null },
          document: { is: documentWhere },
        },
        select: {
          id: true,
          status: true,
          submittedAt: true,
          completedAt: true,
          revisionType: true,
          changeNotes: true,
          documentDate: true,
          expiredAt: true,
          currentStepOrder: true,
          workflowName: true,
          workflowVersion: true,

          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,

              // Document Master Information
              status: true,
              currentMajorVersion: true,
              currentMinorVersion: true,

              department: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                },
              },
              documentType: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                },
              },
            },
          },

          submittedBy: {
            select: {
              id: true,
              fullName: true,
            },
          },

          workingCopy: {
            select: {
              id: true,
              originalFileName: true,
              mimeType: true,
              status: true,
              createdById: true,
            },
          },

          workflow: {
            select: {
              id: true,
              name: true,
            },
          },

          steps: {
            orderBy: { stepOrder: 'asc' },
            select: {
              id: true,
              stepOrder: true,
              stepName: true,
              status: true,
              actedAt: true,
              approverRole: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                },
              },
              actedBy: {
                select: {
                  id: true,
                  fullName: true,
                },
              },
            },
          },

          actionLogs: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              action: true,
              comments: true,
              fromStepOrder: true,
              targetStepOrder: true,
              createdAt: true,
              actor: {
                select: {
                  id: true,
                  fullName: true,
                  userRoles: {
                    select: {
                      role: {
                        select: {
                          code: true,
                          name: true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      })
      .then((request) => {
        if (!request) {
          throw new NotFoundException('Pengajuan tidak ditemukan.');
        }

        const canEditReturnedRevision =
          scope.isDepartmentHead &&
          request.status === 'RETURNED' &&
          request.submittedBy.id === userId &&
          request.workingCopy?.createdById === userId &&
          request.workingCopy.status === 'DRAFT';

        return {
          ...request,
          workingCopy: request.workingCopy
            ? {
                id: request.workingCopy.id,
                originalFileName: request.workingCopy.originalFileName,
                mimeType: request.workingCopy.mimeType,
                status: request.workingCopy.status,
              }
            : null,
          canEditReturnedRevision,
          workflow: {
            id: request.workflow?.id ?? null,
            name: request.workflowName,
            version: request.workflowVersion,
          },
        };
      });
  }

  async getApprovalInboxRequestDetail(
    approvalRequestId: string,
    userId: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user?.isActive)
      throw new NotFoundException('Pengajuan tidak ditemukan.');

    const request = await this.prisma.approvalRequest.findFirst({
      where: { id: approvalRequestId, document: { deletedAt: null } },
      select: {
        id: true,
        status: true,
        submittedAt: true,
        completedAt: true,
        documentDate: true,
        expiredAt: true,
        revisionType: true,
        changeNotes: true,
        currentStepOrder: true,
        workflowName: true,
        workflowVersion: true,
        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
            departmentId: true,
            department: { select: { id: true, name: true, code: true } },
            documentType: { select: { id: true, name: true, code: true } },
          },
        },
        submittedBy: { select: { id: true, fullName: true, email: true } },
        workflow: { select: { id: true, name: true, version: true } },
        workingCopy: {
          select: {
            id: true,
            originalFileName: true,
            mimeType: true,
            status: true,
          },
        },
        steps: {
          orderBy: { stepOrder: 'asc' },
          select: {
            id: true,
            stepOrder: true,
            stepName: true,
            status: true,
            actedAt: true,
            approverRole: { select: { id: true, code: true, name: true } },
            actedBy: { select: { id: true, fullName: true } },
          },
        },
        actionLogs: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            action: true,
            comments: true,
            fromStepOrder: true,
            targetStepOrder: true,
            createdAt: true,
            actor: {
              select: {
                id: true,
                fullName: true,
                userRoles: {
                  select: { role: { select: { code: true, name: true } } },
                },
              },
            },
          },
        },
      },
    });

    if (!request) throw new NotFoundException('Pengajuan tidak ditemukan.');
    const isDocumentControl = user.userRoles.some(
      ({ role }) => role.code === 'DOCUMENT_CONTROL',
    );
    const canReadAllDocumentControlRevision =
      isDocumentControl && request.revisionType !== null;
    const isVisibleInInbox = (await this.getInbox(userId)).data.some(
      (item) => item.id === approvalRequestId,
    );
    if (!canReadAllDocumentControlRevision && !isVisibleInInbox) {
      throw new NotFoundException('Pengajuan tidak ditemukan.');
    }

    return {
      ...request,
      workflow: {
        id: request.workflow?.id ?? null,
        name: request.workflowName,
        version: request.workflowVersion,
      },
    };
  }

  async getApprovalRequestWorkingCopyFile(
    approvalRequestId: string,
    userId: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user?.isActive) {
      throw new NotFoundException('Pengajuan tidak ditemukan.');
    }

    const request = await this.prisma.approvalRequest.findFirst({
      where: { id: approvalRequestId, document: { deletedAt: null } },
      select: {
        id: true,
        revisionType: true,
        workingCopy: {
          select: {
            id: true,
            originalFileName: true,
            storageKey: true,
            mimeType: true,
            fileSize: true,
            checksumSha256: true,
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException('Pengajuan tidak ditemukan.');
    }

    const isDocumentControl = user.userRoles.some(
      ({ role }) => role.code === 'DOCUMENT_CONTROL',
    );
    const canReadAllDocumentControlRevision =
      isDocumentControl && request.revisionType !== null;
    const isVisibleInInbox = (await this.getInbox(userId)).data.some(
      (item) => item.id === approvalRequestId,
    );
    if (!canReadAllDocumentControlRevision && !isVisibleInInbox) {
      throw new NotFoundException('Pengajuan tidak ditemukan.');
    }

    if (!request.workingCopy) {
      throw new NotFoundException(
        'Working Copy tidak tersedia untuk pengajuan ini.',
      );
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const filePath = resolve(storageRoot, request.workingCopy.storageKey);

    if (filePath === storageRoot || !filePath.startsWith(storageRoot + sep)) {
      throw new BadRequestException('Lokasi Working Copy tidak valid.');
    }

    const fileStats = await stat(filePath).catch(() => null);
    if (!fileStats || !fileStats.isFile()) {
      throw new NotFoundException(
        'File Working Copy tidak ditemukan di penyimpanan.',
      );
    }

    const hash = createHash('sha256');
    try {
      for await (const chunk of createReadStream(filePath)) {
        hash.update(chunk);
      }
    } catch {
      throw new InternalServerErrorException(
        'File Working Copy gagal dibaca untuk verifikasi integritas.',
      );
    }

    const actualChecksum = hash.digest('hex');
    if (actualChecksum !== request.workingCopy.checksumSha256) {
      throw new InternalServerErrorException(
        'Verifikasi integritas gagal. File Working Copy terindikasi telah berubah atau rusak.',
      );
    }

    return {
      filePath,
      fileName: request.workingCopy.originalFileName,
      mimeType: request.workingCopy.mimeType,
      fileSize: request.workingCopy.fileSize.toString(),
    };
  }

  private async getManagementHistoryContext(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });

    if (
      !user?.isActive ||
      !user.userRoles.some(({ role }) => role.code === 'MANAGEMENT')
    ) {
      throw new ForbiddenException(
        'Riwayat Persetujuan hanya tersedia untuk MANAGEMENT.',
      );
    }

    const approvalRoles = await this.prisma.role.findMany({
      where: { code: { in: ['MANAGEMENT', 'DOCUMENT_CONTROL'] } },
      select: { id: true, code: true },
    });

    if (approvalRoles.length !== 2) {
      throw new NotFoundException('Riwayat persetujuan tidak ditemukan.');
    }

    return {
      approvalRoleIds: approvalRoles.map(({ id }) => id),
      approvalRoleIdByCode: Object.fromEntries(
        approvalRoles.map(({ id, code }) => [code, id]),
      ),
    };
  }

  async getManagementApprovalHistory(
    userId: string,
    query: {
      search?: string;
      action?: string;
      status?: string;
      page?: string;
      limit?: string;
    },
  ) {
    const { approvalRoleIds, approvalRoleIdByCode } =
      await this.getManagementHistoryContext(userId);
    const actionValues = Object.values(ApprovalDecisionAction) as string[];
    const statusValues = Object.values(ApprovalRequestStatus) as string[];
    if (
      query.action &&
      query.action !== 'ALL' &&
      !actionValues.includes(query.action)
    ) {
      throw new BadRequestException('Filter tindakan tidak valid.');
    }
    if (
      query.status &&
      query.status !== 'ALL' &&
      !statusValues.includes(query.status)
    ) {
      throw new BadRequestException('Filter status tidak valid.');
    }
    const page = Math.max(1, Number.parseInt(query.page || '1', 10) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(query.limit || '10', 10) || 10),
    );
    const search = query.search?.trim();
    const requests = await this.prisma.approvalRequest.findMany({
      where: {
        AND: [
          {
            steps: {
              some: {
                approverRoleId: approvalRoleIdByCode.DOCUMENT_CONTROL,
              },
            },
          },
          {
            steps: {
              some: {
                approverRoleId: approvalRoleIdByCode.MANAGEMENT,
              },
            },
          },
          {
            actionLogs: {
              some: {
                fromStepOrder: { not: null },
              },
            },
          },
          {
            document: {
              is: {
                deletedAt: null,
                ...(search
                  ? {
                      OR: [
                        {
                          documentNumber: {
                            contains: search,
                            mode: 'insensitive',
                          },
                        },
                        {
                          title: {
                            contains: search,
                            mode: 'insensitive',
                          },
                        },
                      ],
                    }
                  : {}),
              },
            },
          },
          ...(query.status && query.status !== 'ALL'
            ? [{ status: query.status as ApprovalRequestStatus }]
            : []),
        ],
      },
      orderBy: [
        { completedAt: 'desc' },
        { submittedAt: 'desc' },
        { id: 'desc' },
      ],
      select: {
        id: true,
        status: true,
        completedAt: true,
        workflowName: true,
        workflowVersion: true,
        steps: {
          where: { approverRoleId: { in: approvalRoleIds } },
          orderBy: { stepOrder: 'asc' },
          select: {
            approverRoleId: true,
            stepOrder: true,
            stepName: true,
            status: true,
            actedAt: true,
            approverRole: { select: { id: true, code: true, name: true } },
          },
        },
        document: { select: { id: true, documentNumber: true, title: true } },
        actionLogs: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            action: true,
            fromStepOrder: true,
            createdAt: true,
          },
        },
      },
    });

    const managementActions = requests.flatMap((request) => {
      const stepByOrder = new Map(
        request.steps.map((step) => [step.stepOrder, step]),
      );

      const actionsWithSteps = request.actionLogs
        .map((log) => {
          const step =
            log.fromStepOrder === null
              ? undefined
              : stepByOrder.get(log.fromStepOrder);

          return step ? { log, step } : null;
        })
        .filter(
          (
            item,
          ): item is {
            log: (typeof request.actionLogs)[number];
            step: (typeof request.steps)[number];
          } => item !== null,
        );

      const actedRoleCodes = new Set(
        actionsWithSteps
          .map(({ step }) => step.approverRole?.code)
          .filter(
            (code): code is string =>
              code === 'DOCUMENT_CONTROL' || code === 'MANAGEMENT',
          ),
      );

      // Riwayat hanya ditampilkan jika kedua role sudah bertindak.
      if (
        !actedRoleCodes.has('DOCUMENT_CONTROL') ||
        !actedRoleCodes.has('MANAGEMENT')
      ) {
        return [];
      }

      return actionsWithSteps.flatMap(({ log, step }) => {
        if (
          !['DOCUMENT_CONTROL', 'MANAGEMENT'].includes(
            step.approverRole?.code ?? '',
          ) ||
          (query.action &&
            query.action !== 'ALL' &&
            log.action !== query.action)
        ) {
          return [];
        }

        return [
          {
            id: log.id,
            approvalRequestId: request.id,
            status: request.status,
            completedAt: request.completedAt,
            workflow: {
              id: null,
              name: request.workflowName,
              version: request.workflowVersion,
            },
            action: log.action,
            actedAt: log.createdAt,
            step: {
              order: step.stepOrder,
              name: step.stepName,
              status: step.status,
              approverRole: step.approverRole?.name ?? 'Approver',
              approverRoleCode: step.approverRole?.code ?? null,
            },
            document: request.document,
          },
        ];
      });
    });
    const total = managementActions.length;
    managementActions.sort(
      (left, right) =>
        new Date(right.actedAt).getTime() - new Date(left.actedAt).getTime() ||
        right.id.localeCompare(left.id),
    );
    return {
      data: managementActions.slice((page - 1) * limit, page * limit),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getManagementApprovalHistoryDetail(
    userId: string,
    actionLogId: string,
  ) {
    const { approvalRoleIds, approvalRoleIdByCode } =
      await this.getManagementHistoryContext(userId);
    const request = await this.prisma.approvalRequest.findFirst({
      where: {
        steps: {
          some: {
            approverRoleId: {
              in: approvalRoleIds,
            },
          },
        },
        actionLogs: {
          some: {
            id: actionLogId,
            fromStepOrder: {
              not: null,
            },
          },
        },
        document: {
          is: {
            deletedAt: null,
          },
        },
      },
      select: {
        id: true,
        status: true,
        completedAt: true,
        workflowName: true,
        workflowVersion: true,
        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
          },
        },
        steps: {
          where: {
            approverRoleId: {
              in: approvalRoleIds,
            },
          },
          select: {
            approverRoleId: true,
            stepOrder: true,
            stepName: true,
            status: true,
            actedAt: true,
            approverRole: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
          },
        },
        actionLogs: {
          where: {
            fromStepOrder: {
              not: null,
            },
          },
          orderBy: {
            createdAt: 'asc',
          },
          select: {
            id: true,
            action: true,
            fromStepOrder: true,
            createdAt: true,
          },
        },
      },
    });
    const log = request?.actionLogs.find(({ id }) => id === actionLogId);

    const step =
      log?.fromStepOrder == null
        ? undefined
        : request?.steps.find(
            ({ stepOrder }) => stepOrder === log.fromStepOrder,
          );

    const actedRoleCodes = new Set(
      (request?.actionLogs ?? [])
        .map((actionLog) => {
          const matchedStep = request?.steps.find(
            ({ stepOrder }) => stepOrder === actionLog.fromStepOrder,
          );

          return matchedStep?.approverRole?.code;
        })
        .filter(
          (code): code is string =>
            code === 'DOCUMENT_CONTROL' || code === 'MANAGEMENT',
        ),
    );

    if (
      !request ||
      !log ||
      !step ||
      !['DOCUMENT_CONTROL', 'MANAGEMENT'].includes(
        step.approverRole?.code ?? '',
      ) ||
      !actedRoleCodes.has('DOCUMENT_CONTROL') ||
      !actedRoleCodes.has('MANAGEMENT')
    ) {
      throw new NotFoundException('Riwayat persetujuan tidak ditemukan.');
    }
    return {
      id: log.id,
      approvalRequestId: request.id,
      status: request.status,
      completedAt: request.completedAt,
      workflow: {
        id: null,
        name: request.workflowName,
        version: request.workflowVersion,
      },
      action: log.action,
      actedAt: log.createdAt,
      step: {
        order: step.stepOrder,
        name: step.stepName,
        status: step.status,
        approverRole: step.approverRole?.name ?? 'Approver',
        approverRoleCode: step.approverRole?.code ?? null,
      },
      document: request.document,
    };
  }

  // ==========================================
  // SUBMIT WORKING COPY FOR APPROVAL
  // ==========================================

  async submitApproval(
    documentId: string,
    workingCopyId: string,
    dto: SubmitApprovalDto,
    userId: string,
  ) {
    const documentDate = new Date(dto.documentDate);
    const expiredAt = dto.expiredAt ? new Date(dto.expiredAt) : null;

    if (expiredAt && expiredAt.getTime() < documentDate.getTime()) {
      throw new BadRequestException(
        'Expired Date tidak boleh lebih awal dari Document Date.',
      );
    }

    // ==========================================
    // VALIDATE USER
    // ==========================================

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        isActive: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif.');
    }

    const roleCodes = user.userRoles.map(({ role }) => role.code);

    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');

    if (!isDepartmentHead) {
      throw new ForbiddenException(
        'Hanya pengguna dengan role DEPARTMENT_HEAD yang dapat mengajukan revisi.',
      );
    }

    // ==========================================
    // VALIDATE WORKING COPY
    // ==========================================

    const workingCopy = await this.prisma.workingCopy.findFirst({
      where: {
        id: workingCopyId,
        documentId,
        createdById: userId,
        status: 'DRAFT',
        document: {
          deletedAt: null,
          status: {
            not: 'OBSOLETE',
          },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
        documentId: true,
        createdById: true,
        status: true,
        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
            status: true,
            workspaceType: true,
            classification: true,
            ownerId: true,
            departmentId: true,
            documentTypeId: true,
          },
        },
      },
    });

    if (!workingCopy) {
      throw new NotFoundException(
        'Working Copy tidak ditemukan atau tidak dapat diajukan.',
      );
    }

    const document = workingCopy.document;

    // ==========================================
    // VALIDATE WORKSPACE ACCESS
    // ==========================================

    let canSubmit = false;

    if (document.workspaceType === 'PERSONAL') {
      canSubmit = document.ownerId === userId;
    } else if (document.workspaceType === 'DEPARTMENT') {
      canSubmit =
        !!user.departmentId && document.departmentId === user.departmentId;
    }

    if (!canSubmit) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses mengajukan dokumen ini.',
      );
    }

    // ==========================================
    // FIND ACTIVE APPROVAL WORKFLOW
    // ==========================================

    const workflows = await this.prisma.approvalWorkflow.findMany({
      where: {
        isActive: true,
        archivedAt: null,
        classificationMappings: {
          some: {
            classification: document.classification,
          },
        },
        OR: [
          { appliesToAllDocumentTypes: true },
          {
            documentTypeMappings: {
              some: {
                documentTypeId: document.documentTypeId,
              },
            },
          },
        ],
      },
      include: {
        steps: {
          orderBy: {
            stepOrder: 'asc',
          },
        },
      },
    });

    if (workflows.length === 0) {
      throw new BadRequestException(
        `Tidak ada Approval Workflow aktif untuk Classification ${document.classification} dan Document Type ${document.documentTypeId}.`,
      );
    }

    if (workflows.length > 1) {
      throw new ConflictException(
        `Konflik konfigurasi: beberapa Approval Workflow aktif cocok untuk Classification ${document.classification} dan Document Type ${document.documentTypeId}: ${workflows.map((workflow) => workflow.name).join(', ')}.`,
      );
    }

    const workflow = workflows[0];

    if (workflow.steps.length === 0) {
      throw new BadRequestException(
        'Approval Workflow belum memiliki tahapan approval.',
      );
    }

    // ==========================================
    // CREATE APPROVAL REQUEST
    // ==========================================

    // ==========================================
    // CREATE APPROVAL REQUEST
    // ==========================================

    const result = await this.prisma.$transaction(async (tx) => {
      // ==========================================
      // 1. LOCK MASTER DOCUMENT
      // ==========================================

      const lockedDocument = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "Document"
          WHERE "id" = ${documentId}::uuid
            AND "deletedAt" IS NULL
          FOR UPDATE
        `,
      );

      if (lockedDocument.length !== 1) {
        throw new NotFoundException(
          'Dokumen tidak ditemukan atau sudah dihapus.',
        );
      }

      // ==========================================
      // 2. CHECK ACTIVE APPROVAL REQUEST
      // ==========================================

      const activeRequest = await tx.approvalRequest.findFirst({
        where: {
          documentId,
          status: 'IN_PROGRESS',
        },
        select: {
          id: true,
          workingCopyId: true,
          submittedAt: true,
        },
      });

      if (activeRequest) {
        throw new ConflictException({
          message:
            'Dokumen sudah memiliki Approval Request yang sedang berlangsung.',
          code: 'DOCUMENT_APPROVAL_IN_PROGRESS',
          data: {
            documentId,
            approvalRequestId: activeRequest.id,
            workingCopyId: activeRequest.workingCopyId,
            submittedAt: activeRequest.submittedAt,
          },
        });
      }

      // A Working Copy already attached to an approval can only be submitted
      // again after a revision request for that same copy was returned to its
      // submitter. New, unattached Working Copies keep the existing first-submit
      // path.
      const previousRequests = await tx.approvalRequest.findMany({
        where: {
          documentId,
          workingCopyId,
        },
        select: {
          status: true,
          submittedById: true,
          revisionType: true,
        },
      });

      if (
        previousRequests.length > 0 &&
        !previousRequests.some(
          (request) =>
            request.status === 'RETURNED' &&
            request.submittedById === userId &&
            request.revisionType !== null,
        )
      ) {
        throw new ConflictException(
          'Working Copy yang sudah pernah diajukan hanya dapat dikirim kembali setelah revisi dikembalikan kepada pengaju.',
        );
      }

      // ==========================================
      // 3. LOCK AND VALIDATE WORKFLOW
      // ==========================================

      const routableWorkflow = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`
          SELECT "id"
          FROM "ApprovalWorkflow"
          WHERE "id" = ${workflow.id}::uuid
            AND "isActive" = true
            AND "archivedAt" IS NULL
          FOR UPDATE
        `,
      );

      if (routableWorkflow.length !== 1) {
        throw new ConflictException(
          'Approval Workflow sudah diarsipkan atau tidak lagi aktif untuk pengajuan baru.',
        );
      }

      // ==========================================
      // 4. CLAIM WORKING COPY
      // ==========================================

      const updated = await tx.workingCopy.updateMany({
        where: {
          id: workingCopyId,
          documentId,
          createdById: userId,
          status: 'DRAFT',
          document: {
            deletedAt: null,
            status: {
              not: 'OBSOLETE',
            },
          },
        },
        data: {
          status: 'SUBMITTED',
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException(
          'Working Copy sudah diajukan atau tidak dapat diproses.',
        );
      }

      // ==========================================
      // 5. CREATE APPROVAL REQUEST
      // ==========================================

      const approvalRequest = await tx.approvalRequest.create({
        data: {
          documentId,
          workingCopyId,
          workflowId: workflow.id,
          workflowName: workflow.name,
          workflowVersion: workflow.version,
          submittedById: userId,

          documentDate,
          expiredAt,
          revisionType: dto.revisionType,
          changeNotes: dto.changeNotes?.trim() || null,

          status: 'IN_PROGRESS',
          currentStepOrder: workflow.steps[0].stepOrder,
        },
      });

      // ==========================================
      // 6. SNAPSHOT WORKFLOW STEPS
      // ==========================================

      await tx.approvalStepInstance.createMany({
        data: workflow.steps.map((step) => ({
          approvalRequestId: approvalRequest.id,
          stepOrder: step.stepOrder,
          stepName: step.name,
          actionType: step.actionType,

          approverRoleId: step.approverRoleId,
          assignedUserId: step.assignedUserId ?? null,

          departmentScope: step.departmentScope,
          specificDepartmentId: step.specificDepartmentId,

          status: 'PENDING',
        })),
      });

      return approvalRequest;
    });

    // ==========================================
    // AUDIT LOG
    // ==========================================

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_SUBMITTED',
      entityType: 'ApprovalRequest',
      entityId: result.id,
      metadata: {
        documentId,
        documentNumber: document.documentNumber,
        workingCopyId,
        workflowId: workflow.id,
        revisionType: dto.revisionType,
        documentDate: dto.documentDate,
        expiredAt: dto.expiredAt ?? null,
      },
    });

    // ==========================================
    // NOTIFY FIRST APPROVAL STEP
    // ==========================================

    const firstStep = workflow.steps[0];

    const recipientIds = await this.getApprovalStepRecipientIds({
      assignedUserId: firstStep.assignedUserId ?? null,
      approverRoleId: firstStep.approverRoleId,
      departmentScope: firstStep.departmentScope,
      specificDepartmentId: firstStep.specificDepartmentId,
      documentDepartmentId: document.departmentId,
      isRevision: dto.revisionType !== null,
    });

    await this.approvalNotificationService.notifyEvent({
      event: 'APPROVAL_ASSIGNED',
      recipientIds,
      type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
      title: 'Pengajuan Dokumen Baru',
      message: `Dokumen ${document.documentNumber} - ${document.title} menunggu persetujuan Anda.`,
      approvalRequestId: result.id,
      transitionId: `submit-step-${firstStep.stepOrder}`,
      documentNumber: document.documentNumber,
      documentTitle: document.title,
      stepOrder: firstStep.stepOrder,
      stepName: firstStep.name,
      actorName: user.fullName,
      data: {
        approvalRequestId: result.id,
        documentId: document.id,
        documentNumber: document.documentNumber,
        documentTitle: document.title,
        workingCopyId,
        stepOrder: firstStep.stepOrder,
        stepName: firstStep.name,
        revisionType: dto.revisionType ?? null,
      },
    });

    return {
      message: 'Working Copy berhasil diajukan untuk approval.',
      data: {
        id: result.id,
        documentId,
        workingCopyId,
        workflowId: workflow.id,
        status: result.status,
        submittedAt: result.submittedAt,
        documentDate: result.documentDate,
        expiredAt: result.expiredAt,
        revisionType: result.revisionType,
        changeNotes: result.changeNotes,
        totalSteps: workflow.steps.length,
      },
    };
  }

  // ==========================================
  // APPROVE CURRENT WORKFLOW STEP
  // ==========================================

  async approveStep(
    approvalRequestId: string,
    dto: ApproveStepDto,
    userId: string,
  ) {
    const comments = dto.comments?.trim() || '';

    const result = await this.prisma.$transaction(async (tx) => {
      // ==========================================
      // VALIDATE APPROVER
      // ==========================================

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          fullName: true,
          isActive: true,
          departmentId: true,
          userRoles: {
            select: {
              role: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
        },
      });

      if (!user || !user.isActive) {
        throw new ForbiddenException('Akun tidak aktif.');
      }

      // ==========================================
      // GET APPROVAL REQUEST
      // ==========================================

      const approvalRequest = await tx.approvalRequest.findUnique({
        where: {
          id: approvalRequestId,
        },
        include: {
          document: {
            select: {
              id: true,
              departmentId: true,
            },
          },
          steps: {
            orderBy: {
              stepOrder: 'asc',
            },
            include: {
              approverRole: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
          workingCopy: {
            include: {
              sourceVersion: { select: { isObsolete: true } },
            },
          },
        },
      });

      if (!approvalRequest) {
        throw new NotFoundException('Approval Request tidak ditemukan.');
      }

      if (approvalRequest.status !== 'IN_PROGRESS') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Approval Request sudah tidak dalam status berjalan.',
        );
      }

      // ==========================================
      // GET CURRENT STEP
      // ==========================================

      const currentStep = approvalRequest.steps.find(
        (step) => step.stepOrder === approvalRequest.currentStepOrder,
      );

      if (!currentStep) {
        throw new ConflictException('Tahapan approval aktif tidak ditemukan.');
      }

      if (currentStep.status !== 'PENDING') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Tahapan approval ini sudah diproses.',
        );
      }

      // ==========================================
      // VALIDATE APPROVER ROLE
      // ==========================================

      const isRevisionRequest = approvalRequest.revisionType !== null;
      const hasRequiredRole = user.userRoles.some(
        ({ role }) => role.id === currentStep.approverRoleId,
      );

      if (!hasRequiredRole) {
        throw new ForbiddenException(
          'Role Anda tidak berwenang menyetujui tahapan ini.',
        );
      }

      if (isRevisionRequest) {
        const workingCopy = approvalRequest.workingCopy;
        if (
          !workingCopy ||
          workingCopy.documentId !== approvalRequest.documentId ||
          workingCopy.status !== 'SUBMITTED' ||
          workingCopy.sourceVersion.isObsolete ||
          approvalRequest.publishedVersionId !== null
        ) {
          throw new ConflictException(
            'Working Copy sudah dipublikasikan atau tidak dapat diproses.',
          );
        }
      }

      // ==========================================
      // VALIDATE ASSIGNED USER
      // ==========================================

      if (
        currentStep.assignedUserId &&
        currentStep.assignedUserId !== userId
      ) {
        throw new ForbiddenException(
          'Tahapan approval ini ditugaskan kepada pengguna lain.',
        );
      }

      // ==========================================
      // VALIDATE DEPARTMENT SCOPE (hanya untuk step role-based)
      // ==========================================

      if (
        !currentStep.assignedUserId &&
        !this.canAccessStepByDepartmentScope({
          userDepartmentId: user.departmentId,
          documentDepartmentId: approvalRequest.document.departmentId,
          departmentScope: currentStep.departmentScope,
          specificDepartmentId: currentStep.specificDepartmentId,
          approverRoleCode: currentStep.approverRole?.code,
          isRevision: isRevisionRequest,
        })
      ) {
        throw new ForbiddenException(
          currentStep.departmentScope === 'DOCUMENT_DEPARTMENT'
            ? 'Anda bukan bagian dari departemen pemilik dokumen.'
            : 'Anda tidak berasal dari departemen yang ditentukan.',
        );
      }

      // ANY_DEPARTMENT tidak membatasi departmentId.

      // ==========================================
      // ATOMIC STEP APPROVAL
      // ==========================================

      const updatedStep = await tx.approvalStepInstance.updateMany({
        where: {
          id: currentStep.id,
          approvalRequestId,
          status: 'PENDING',
          actedById: null,
        },
        data: {
          status: 'APPROVED',
          comments,
          actedById: userId,
          actedAt: new Date(),
        },
      });

      if (updatedStep.count !== 1) {
        throw new ConflictException(
          isRevisionRequest
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Tahapan approval sudah diproses oleh pengguna lain.',
        );
      }

      // ==========================================
      // DETERMINE NEXT STEP
      // ==========================================

      const nextStep = approvalRequest.steps.find(
        (step) => step.stepOrder > currentStep.stepOrder,
      );

      const isLastStep = !nextStep;

      let publishedVersionId: string | null = null;
      if (isLastStep && isRevisionRequest) {
        const workingCopy = approvalRequest.workingCopy;
        if (!workingCopy || !approvalRequest.revisionType) {
          throw new ConflictException(
            'Working Copy tidak tersedia untuk publikasi revisi.',
          );
        }
        const claimedWorkingCopy = await tx.workingCopy.updateMany({
          where: {
            id: workingCopy.id,
            documentId: approvalRequest.documentId,
            status: 'SUBMITTED',
          },
          data: { status: 'PUBLISHED' },
        });
        if (claimedWorkingCopy.count !== 1) {
          throw new ConflictException(
            'Working Copy sudah dipublikasikan atau sedang diproses.',
          );
        }

        const published =
          await this.documentsService.publishWorkingCopyInTransaction(
            tx,
            workingCopy,
            {
              revisionType: approvalRequest.revisionType,
              documentDate: approvalRequest.documentDate,
              expiredAt: approvalRequest.expiredAt,
              changeNotes: approvalRequest.changeNotes,
            },
            userId,
          );
        publishedVersionId = published.version.id;
      }

      // ==========================================
      // UPDATE APPROVAL REQUEST
      // ==========================================

      const updatedRequest = await tx.approvalRequest.updateMany({
        where: {
          id: approvalRequestId,
          status: 'IN_PROGRESS',
          currentStepOrder: currentStep.stepOrder,
        },
        data: isLastStep
          ? {
              status: 'APPROVED',
              completedAt: new Date(),
              ...(publishedVersionId ? { publishedVersionId } : {}),
            }
          : {
              currentStepOrder: nextStep.stepOrder,
            },
      });

      if (updatedRequest.count !== 1) {
        throw new ConflictException(
          'Approval Request sudah berubah. Silakan muat ulang.',
        );
      }

      // ==========================================
      // SAVE ACTION HISTORY
      // ==========================================

      const actionLog = await tx.approvalActionLog.create({
        data: {
          approvalRequestId,
          actorUserId: userId,
          action: 'APPROVE',
          comments,
          fromStepOrder: currentStep.stepOrder,
          targetStepOrder: nextStep?.stepOrder ?? null,
        },
      });

      return {
        actionLogId: actionLog?.id ?? `approve-step-${currentStep.stepOrder}`,
        approvalRequestId,
        stepOrder: currentStep.stepOrder,
        stepName: currentStep.stepName,
        status: isLastStep ? 'APPROVED' : 'IN_PROGRESS',
        actedBy: { id: user.id, fullName: user.fullName },
        actedAt: new Date(),
        nextStep: nextStep
          ? {
              stepOrder: nextStep.stepOrder,
              stepName: nextStep.stepName,
            }
          : null,
      };
    });

    const { actionLogId, ...approveResponseData } = result;

    // ==========================================
    // AUDIT LOG
    // ==========================================

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_STEP_APPROVED',
      entityType: 'ApprovalRequest',
      entityId: approvalRequestId,
      metadata: approveResponseData,
    });

    // ==========================================
    // NOTIFY AFTER APPROVAL
    // ==========================================

    try {
      const approvalRequest = await this.prisma.approvalRequest.findUnique({
        where: {
          id: approvalRequestId,
        },
        select: {
          id: true,
          submittedById: true,
          revisionType: true,
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              departmentId: true,
            },
          },
          steps: {
            where: {
              stepOrder: result.nextStep?.stepOrder,
            },
            select: {
              stepOrder: true,
              stepName: true,
              approverRoleId: true,
              assignedUserId: true,
              departmentScope: true,
              specificDepartmentId: true,
            },
          },
        },
      });

      if (approvalRequest) {
        // Semua tahapan sudah selesai.
        if (approveResponseData.status === 'APPROVED') {
          await this.approvalNotificationService.notifyEvent({
            event: 'APPROVAL_COMPLETED',
            recipientIds: [approvalRequest.submittedById],
            type: NotificationType.DOCUMENT_APPROVAL_RESULT,
            title: 'Dokumen Disetujui',
            message: `Dokumen ${approvalRequest.document.documentNumber} - ${approvalRequest.document.title} telah disetujui.`,
            approvalRequestId,
            transitionId: actionLogId,
            documentNumber: approvalRequest.document.documentNumber,
            documentTitle: approvalRequest.document.title,
            actorName: approveResponseData.actedBy.fullName,
            comments: comments || null,
            data: {
              approvalRequestId,
              documentId: approvalRequest.document.id,
              documentNumber: approvalRequest.document.documentNumber,
              status: 'APPROVED',
            },
          });
        } else {
          // Lanjutkan ke tahapan approval berikutnya.
          const nextStep = approvalRequest.steps[0];

          if (nextStep?.approverRoleId) {
            const recipientIds = await this.getApprovalStepRecipientIds({
              approverRoleId: nextStep.approverRoleId,
              assignedUserId: nextStep.assignedUserId,
              departmentScope: nextStep.departmentScope,
              specificDepartmentId: nextStep.specificDepartmentId,
              documentDepartmentId: approvalRequest.document.departmentId,
              isRevision: approvalRequest.revisionType !== null,
            });

            await this.approvalNotificationService.notifyEvent({
              event: 'APPROVAL_ASSIGNED',
              recipientIds,
              type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
              title: 'Menunggu Persetujuan Dokumen',
              message: `Dokumen ${approvalRequest.document.documentNumber} - ${approvalRequest.document.title} menunggu persetujuan Anda.`,
              approvalRequestId,
              transitionId: actionLogId,
              documentNumber: approvalRequest.document.documentNumber,
              documentTitle: approvalRequest.document.title,
              stepOrder: nextStep.stepOrder,
              stepName: nextStep.stepName,
              actorName: approveResponseData.actedBy.fullName,
              data: {
                approvalRequestId,
                documentId: approvalRequest.document.id,
                documentNumber: approvalRequest.document.documentNumber,
                stepOrder: nextStep.stepOrder,
                stepName: nextStep.stepName,
              },
            });
          }
        }
      }
    } catch (error) {
      this.logger.error(
        `Gagal memproses notifikasi approval ${approvalRequestId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return {
      message:
        approveResponseData.status === 'APPROVED'
          ? 'Seluruh tahapan approval berhasil diselesaikan.'
          : 'Tahapan approval berhasil disetujui.',
      data: approveResponseData,
    };
  }

  // ==========================================
  // REJECT CURRENT WORKFLOW STEP
  // ==========================================

  async rejectStep(
    approvalRequestId: string,
    dto: RejectStepDto,
    userId: string,
  ) {
    const comments = dto.comments?.trim();

    if (!comments) {
      throw new BadRequestException('Alasan penolakan wajib diisi.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // ==========================================
      // VALIDATE USER
      // ==========================================

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          fullName: true,
          isActive: true,
          departmentId: true,
          userRoles: {
            select: {
              role: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
        },
      });

      if (!user || !user.isActive) {
        throw new ForbiddenException('Akun tidak aktif.');
      }

      // ==========================================
      // GET APPROVAL REQUEST
      // ==========================================

      const approvalRequest = await tx.approvalRequest.findUnique({
        where: { id: approvalRequestId },
        include: {
          document: {
            select: {
              id: true,
              departmentId: true,
            },
          },
          steps: {
            orderBy: {
              stepOrder: 'asc',
            },
            include: {
              approverRole: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
        },
      });

      if (!approvalRequest) {
        throw new NotFoundException('Approval Request tidak ditemukan.');
      }

      if (approvalRequest.status !== 'IN_PROGRESS') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Approval Request sudah tidak dalam status berjalan.',
        );
      }

      // ==========================================
      // GET CURRENT STEP
      // ==========================================

      const currentStep = approvalRequest.steps.find(
        (step) => step.stepOrder === approvalRequest.currentStepOrder,
      );

      if (!currentStep || currentStep.status !== 'PENDING') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Tahapan approval aktif tidak ditemukan atau sudah diproses.',
        );
      }

      // ==========================================
      // VALIDATE APPROVER ROLE
      // ==========================================

      const isRevisionRequest = approvalRequest.revisionType !== null;
      const hasRequiredRole = user.userRoles.some(
        ({ role }) => role.id === currentStep.approverRoleId,
      );

      if (!hasRequiredRole) {
        throw new ForbiddenException(
          'Role Anda tidak berwenang menolak tahapan ini.',
        );
      }

      // ==========================================
      // VALIDATE ASSIGNED USER
      // ==========================================

      if (
        currentStep.assignedUserId &&
        currentStep.assignedUserId !== userId
      ) {
        throw new ForbiddenException(
          'Tahapan approval ini ditugaskan kepada pengguna lain.',
        );
      }

      // ==========================================
      // VALIDATE DEPARTMENT SCOPE (hanya untuk step role-based)
      // ==========================================

      if (
        !currentStep.assignedUserId &&
        !this.canAccessStepByDepartmentScope({
          userDepartmentId: user.departmentId,
          documentDepartmentId: approvalRequest.document.departmentId,
          departmentScope: currentStep.departmentScope,
          specificDepartmentId: currentStep.specificDepartmentId,
          approverRoleCode: currentStep.approverRole?.code,
          isRevision: isRevisionRequest,
        })
      ) {
        throw new ForbiddenException(
          currentStep.departmentScope === 'DOCUMENT_DEPARTMENT'
            ? 'Anda bukan bagian dari departemen pemilik dokumen.'
            : 'Anda tidak berasal dari departemen yang ditentukan.',
        );
      }

      // ==========================================
      // REJECT CURRENT STEP
      // ==========================================

      const updatedStep = await tx.approvalStepInstance.updateMany({
        where: {
          id: currentStep.id,
          approvalRequestId,
          status: 'PENDING',
          actedById: null,
        },
        data: {
          status: 'REJECTED',
          comments,
          actedById: userId,
          actedAt: new Date(),
        },
      });

      if (updatedStep.count !== 1) {
        throw new ConflictException(
          isRevisionRequest
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Tahapan approval sudah diproses oleh pengguna lain.',
        );
      }

      // ==========================================
      // UPDATE APPROVAL REQUEST
      // ==========================================

      const updatedRequest = await tx.approvalRequest.updateMany({
        where: {
          id: approvalRequestId,
          status: 'IN_PROGRESS',
          currentStepOrder: currentStep.stepOrder,
        },
        data: {
          status: 'REJECTED',
          completedAt: new Date(),
        },
      });

      if (updatedRequest.count !== 1) {
        throw new ConflictException(
          isRevisionRequest
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Approval Request sudah berubah. Silakan muat ulang.',
        );
      }

      // ==========================================
      // SAVE ACTION HISTORY
      // ==========================================

      const actionLog = await tx.approvalActionLog.create({
        data: {
          approvalRequestId,
          actorUserId: userId,
          action: 'REJECT',
          comments,
          fromStepOrder: currentStep.stepOrder,
          targetStepOrder: null,
        },
      });

      return {
        actionLogId: actionLog?.id ?? `reject-step-${currentStep.stepOrder}`,
        approvalRequestId,
        stepOrder: currentStep.stepOrder,
        stepName: currentStep.stepName,
        status: 'REJECTED',
        comments,
        actedBy: { id: user.id, fullName: user.fullName },
        actedAt: new Date(),
      };
    });

    const { actionLogId, ...rejectResponseData } = result;

    // ==========================================
    // AUDIT LOG
    // ==========================================

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_STEP_REJECTED',
      entityType: 'ApprovalRequest',
      entityId: approvalRequestId,
      metadata: rejectResponseData,
    });

    // ==========================================
    // NOTIFY SUBMITTER ABOUT REJECTION
    // ==========================================
    try {
      const approvalRequest = await this.prisma.approvalRequest.findUnique({
        where: { id: approvalRequestId },
        select: {
          submittedById: true,
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
            },
          },
        },
      });

      if (approvalRequest) {
        await this.approvalNotificationService.notifyEvent({
          event: 'APPROVAL_REJECTED',
          recipientIds: [approvalRequest.submittedById],
          type: NotificationType.DOCUMENT_APPROVAL_RESULT,
          title: 'Pengajuan Dokumen Ditolak',
          message: `Dokumen ${approvalRequest.document.documentNumber} - ${approvalRequest.document.title} ditolak. Silakan periksa catatan penolakan.`,
          approvalRequestId,
          transitionId: actionLogId,
          documentNumber: approvalRequest.document.documentNumber,
          documentTitle: approvalRequest.document.title,
          stepOrder: rejectResponseData.stepOrder,
          stepName: rejectResponseData.stepName,
          actorName: rejectResponseData.actedBy.fullName,
          comments: rejectResponseData.comments,
          data: {
            approvalRequestId,
            documentId: approvalRequest.document.id,
            documentNumber: approvalRequest.document.documentNumber,
            status: 'REJECTED',
            comments: rejectResponseData.comments,
          },
        });
      }
    } catch (error) {
      this.logger.error(
        `Gagal memproses notifikasi penolakan approval ${approvalRequestId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return {
      message: 'Approval berhasil ditolak.',
      data: rejectResponseData,
    };
  }

  // ==========================================
  // RETURN WORKING COPY TO SUBMITTER
  // ==========================================

  async returnToSubmitter(
    approvalRequestId: string,
    dto: ReturnStepDto,
    userId: string,
  ) {
    const comments = dto.comments?.trim();

    if (!comments) {
      throw new BadRequestException('Alasan pengembalian dokumen wajib diisi.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // ==========================================
      // VALIDATE USER
      // ==========================================

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          fullName: true,
          isActive: true,
          departmentId: true,
          userRoles: {
            select: {
              role: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
        },
      });

      if (!user || !user.isActive) {
        throw new ForbiddenException('Akun tidak aktif.');
      }

      // ==========================================
      // GET APPROVAL REQUEST
      // ==========================================

      const approvalRequest = await tx.approvalRequest.findUnique({
        where: { id: approvalRequestId },
        include: {
          document: {
            select: {
              id: true,
              departmentId: true,
            },
          },
          workingCopy: {
            select: {
              id: true,
              status: true,
              createdById: true,
            },
          },
          steps: {
            orderBy: {
              stepOrder: 'asc',
            },
            include: {
              approverRole: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
        },
      });

      if (!approvalRequest) {
        throw new NotFoundException('Approval Request tidak ditemukan.');
      }

      if (approvalRequest.status !== 'IN_PROGRESS') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Approval Request sudah tidak dalam status berjalan.',
        );
      }

      if (!approvalRequest.workingCopy) {
        throw new ConflictException('Working Copy tidak ditemukan.');
      }

      if (approvalRequest.workingCopy.status !== 'SUBMITTED') {
        throw new ConflictException(
          'Working Copy tidak berada dalam status SUBMITTED.',
        );
      }

      // ==========================================
      // GET CURRENT STEP
      // ==========================================

      const currentStep = approvalRequest.steps.find(
        (step) => step.stepOrder === approvalRequest.currentStepOrder,
      );

      if (!currentStep || currentStep.status !== 'PENDING') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Tahapan approval aktif tidak ditemukan atau sudah diproses.',
        );
      }

      // ==========================================
      // VALIDATE APPROVER ROLE
      // ==========================================

      const isRevisionRequest = approvalRequest.revisionType !== null;
      const hasRequiredRole = user.userRoles.some(
        ({ role }) => role.id === currentStep.approverRoleId,
      );

      if (!hasRequiredRole) {
        throw new ForbiddenException(
          'Role Anda tidak berwenang mengembalikan dokumen ini.',
        );
      }

      // ==========================================
      // VALIDATE ASSIGNED USER
      // ==========================================

      if (
        currentStep.assignedUserId &&
        currentStep.assignedUserId !== userId
      ) {
        throw new ForbiddenException(
          'Tahapan approval ini ditugaskan kepada pengguna lain.',
        );
      }

      // ==========================================
      // VALIDATE DEPARTMENT SCOPE (hanya untuk step role-based)
      // ==========================================

      if (
        !currentStep.assignedUserId &&
        !this.canAccessStepByDepartmentScope({
          userDepartmentId: user.departmentId,
          documentDepartmentId: approvalRequest.document.departmentId,
          departmentScope: currentStep.departmentScope,
          specificDepartmentId: currentStep.specificDepartmentId,
          approverRoleCode: currentStep.approverRole?.code,
          isRevision: isRevisionRequest,
        })
      ) {
        throw new ForbiddenException(
          currentStep.departmentScope === 'DOCUMENT_DEPARTMENT'
            ? 'Anda bukan bagian dari departemen pemilik dokumen.'
            : 'Anda tidak berasal dari departemen yang ditentukan.',
        );
      }

      // ==========================================
      // RETURN WORKING COPY TO DRAFT
      // ==========================================

      const claimedStep = await tx.approvalStepInstance.updateMany({
        where: {
          id: currentStep.id,
          approvalRequestId,
          status: 'PENDING',
          actedById: null,
        },
        data: {
          actedById: userId,
          actedAt: new Date(),
          comments,
        },
      });

      if (claimedStep.count !== 1) {
        throw new ConflictException(
          isRevisionRequest
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Tahapan approval sudah diproses oleh pengguna lain.',
        );
      }

      const updatedWorkingCopy = await tx.workingCopy.updateMany({
        where: {
          id: approvalRequest.workingCopy.id,
          status: 'SUBMITTED',
        },
        data: {
          status: 'DRAFT',
        },
      });

      if (updatedWorkingCopy.count !== 1) {
        throw new ConflictException(
          'Working Copy sudah berubah atau tidak dapat dikembalikan.',
        );
      }

      // ==========================================
      // UPDATE APPROVAL REQUEST
      // ==========================================

      const updatedRequest = await tx.approvalRequest.updateMany({
        where: {
          id: approvalRequestId,
          status: 'IN_PROGRESS',
          currentStepOrder: currentStep.stepOrder,
        },
        data: {
          status: 'RETURNED',
          completedAt: new Date(),
        },
      });

      if (updatedRequest.count !== 1) {
        throw new ConflictException(
          isRevisionRequest
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Approval Request sudah berubah. Silakan muat ulang.',
        );
      }

      // ==========================================
      // SAVE ACTION HISTORY
      // ==========================================

      await tx.approvalActionLog.create({
        data: {
          approvalRequestId,
          actorUserId: userId,
          action: 'RETURN_TO_SUBMITTER',
          comments,
          fromStepOrder: currentStep.stepOrder,
          targetStepOrder: null,
        },
      });

      return {
        approvalRequestId,
        workingCopyId: approvalRequest.workingCopy.id,
        submittedById: approvalRequest.workingCopy.createdById,
        stepOrder: currentStep.stepOrder,
        stepName: currentStep.stepName,
        status: 'RETURNED',
        workingCopyStatus: 'DRAFT',
        comments,
        actedBy: { id: user.id, fullName: user.fullName },
        actedAt: new Date(),
      };
    });

    // ==========================================
    // AUDIT LOG
    // ==========================================

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_RETURNED_TO_SUBMITTER',
      entityType: 'ApprovalRequest',
      entityId: approvalRequestId,
      metadata: result,
    });

    // ==========================================
    // NOTIFY SUBMITTER ABOUT RETURNED WORKING COPY
    // ==========================================
    try {
      const approvalRequest = await this.prisma.approvalRequest.findUnique({
        where: { id: approvalRequestId },
        select: {
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
            },
          },
        },
      });

      if (approvalRequest) {
        await this.createApprovalNotification({
          recipientId: result.submittedById,
          type: NotificationType.DOCUMENT_APPROVAL_RESULT,
          title: 'Working Copy Dikembalikan',
          message: `Working Copy dokumen ${approvalRequest.document.documentNumber} - ${approvalRequest.document.title} dikembalikan untuk diperbaiki. Silakan periksa catatan dari approver.`,
          data: {
            approvalRequestId,
            workingCopyId: result.workingCopyId,
            documentId: approvalRequest.document.id,
            documentNumber: approvalRequest.document.documentNumber,
            status: 'RETURNED',
            comments: result.comments,
          },
        });
      }
    } catch (error) {
      this.logger.error(
        `Gagal memproses notifikasi pengembalian Working Copy ${approvalRequestId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return {
      message: 'Working Copy berhasil dikembalikan kepada pembuat dokumen.',
      data: result,
    };
  }

  // ==========================================
  // ROLLBACK TO PREVIOUS APPROVAL STEP
  // ==========================================

  async rollbackToPreviousStep(
    approvalRequestId: string,
    dto: RollbackStepDto,
    userId: string,
  ) {
    const comments = dto.comments?.trim();

    if (!comments) {
      throw new BadRequestException('Alasan rollback wajib diisi.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      // ==========================================
      // 1. VALIDATE USER
      // ==========================================

      const user = await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          fullName: true,
          isActive: true,
          departmentId: true,
          userRoles: {
            select: {
              role: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
        },
      });

      if (!user || !user.isActive) {
        throw new ForbiddenException('Akun tidak aktif.');
      }

      // ==========================================
      // 2. GET APPROVAL REQUEST
      // ==========================================

      const approvalRequest = await tx.approvalRequest.findUnique({
        where: { id: approvalRequestId },
        include: {
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              departmentId: true,
            },
          },
          steps: {
            orderBy: {
              stepOrder: 'asc',
            },
            include: {
              approverRole: {
                select: {
                  id: true,
                  code: true,
                },
              },
            },
          },
        },
      });

      if (!approvalRequest) {
        throw new NotFoundException('Approval Request tidak ditemukan.');
      }

      if (approvalRequest.status !== 'IN_PROGRESS') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Approval Request sudah tidak dalam status berjalan.',
        );
      }

      // ==========================================
      // 3. VALIDATE CURRENT STEP
      // ==========================================

      const currentStep = approvalRequest.steps.find(
        (step) => step.stepOrder === approvalRequest.currentStepOrder,
      );

      if (!currentStep || currentStep.status !== 'PENDING') {
        throw new ConflictException(
          approvalRequest.revisionType !== null
            ? 'Pengajuan revisi sudah diproses oleh Document Control lain.'
            : 'Tahapan approval aktif tidak ditemukan atau sudah diproses.',
        );
      }

      // ==========================================
      // 4. VALIDATE ROLLBACK TARGET
      // ==========================================

      if (dto.targetStepOrder >= currentStep.stepOrder) {
        throw new BadRequestException(
          'Rollback hanya dapat dilakukan ke tahapan sebelumnya.',
        );
      }

      const targetStep = approvalRequest.steps.find(
        (step) => step.stepOrder === dto.targetStepOrder,
      );

      if (!targetStep) {
        throw new BadRequestException(
          'Tahapan tujuan rollback tidak ditemukan.',
        );
      }

      if (targetStep.status !== 'APPROVED') {
        throw new BadRequestException(
          'Rollback hanya dapat ditujukan ke tahapan yang sudah disetujui.',
        );
      }

      // ==========================================
      // 5. VALIDATE APPROVER ROLE
      // ==========================================

      const isRevisionRequest = approvalRequest.revisionType !== null;

      const hasRequiredRole = user.userRoles.some(
        ({ role }) => role.id === currentStep.approverRoleId,
      );

      if (!hasRequiredRole) {
        throw new ForbiddenException(
          'Role Anda tidak berwenang melakukan rollback pada tahapan ini.',
        );
      }

      // ==========================================
      // 6. VALIDATE ASSIGNED USER
      // ==========================================

      if (
        currentStep.assignedUserId &&
        currentStep.assignedUserId !== userId
      ) {
        throw new ForbiddenException(
          'Tahapan approval ini ditugaskan kepada pengguna lain.',
        );
      }

      // ==========================================
      // 7. VALIDATE DEPARTMENT SCOPE (hanya untuk step role-based)
      // ==========================================

      if (
        !currentStep.assignedUserId &&
        !this.canAccessStepByDepartmentScope({
          userDepartmentId: user.departmentId,
          documentDepartmentId: approvalRequest.document.departmentId,
          departmentScope: currentStep.departmentScope,
          specificDepartmentId: currentStep.specificDepartmentId,
          approverRoleCode: currentStep.approverRole?.code,
          isRevision: isRevisionRequest,
        })
      ) {
        throw new ForbiddenException(
          currentStep.departmentScope === 'DOCUMENT_DEPARTMENT'
            ? 'Anda bukan bagian dari departemen pemilik dokumen.'
            : 'Anda tidak berasal dari departemen yang ditentukan.',
        );
      }

      // ==========================================
      // 8. ATOMIC APPROVAL REQUEST TRANSITION
      // ==========================================

      const updatedRequest = await tx.approvalRequest.updateMany({
        where: {
          id: approvalRequestId,
          status: 'IN_PROGRESS',
          currentStepOrder: currentStep.stepOrder,
        },
        data: {
          currentStepOrder: targetStep.stepOrder,
          completedAt: null,
        },
      });

      if (updatedRequest.count !== 1) {
        throw new ConflictException(
          'Approval Request sudah berubah. Silakan muat ulang.',
        );
      }

      // ==========================================
      // 9. RESET TARGET AND SUBSEQUENT STEPS
      // ==========================================

      await tx.approvalStepInstance.updateMany({
        where: {
          approvalRequestId,
          stepOrder: {
            gte: targetStep.stepOrder,
          },
        },
        data: {
          status: 'PENDING',
          comments: null,
          actedById: null,
          actedAt: null,
        },
      });

      // ==========================================
      // 10. SAVE IMMUTABLE ACTION HISTORY
      // ==========================================

      const actionLog = await tx.approvalActionLog.create({
        data: {
          approvalRequestId,
          actorUserId: userId,
          action: 'ROLLBACK_TO_PREVIOUS',
          comments,
          fromStepOrder: currentStep.stepOrder,
          targetStepOrder: targetStep.stepOrder,
        },
      });

      return {
        responseData: {
          approvalRequestId,
          status: 'IN_PROGRESS',
          fromStep: {
            stepOrder: currentStep.stepOrder,
            stepName: currentStep.stepName,
          },
          targetStep: {
            stepOrder: targetStep.stepOrder,
            stepName: targetStep.stepName,
          },
          comments,
        },
        notificationContext: {
          actionLogId:
            actionLog?.id ??
            `rollback-${currentStep.stepOrder}-to-${targetStep.stepOrder}`,
          actorName: user.fullName,
          document: {
            id: approvalRequest.document.id,
            documentNumber: approvalRequest.document.documentNumber,
            title: approvalRequest.document.title,
            departmentId: approvalRequest.document.departmentId,
          },
          isRevision: isRevisionRequest,
          targetStep: {
            stepOrder: targetStep.stepOrder,
            stepName: targetStep.stepName,
            approverRoleId: targetStep.approverRoleId,
            assignedUserId: targetStep.assignedUserId,
            departmentScope: targetStep.departmentScope,
            specificDepartmentId: targetStep.specificDepartmentId,
          },
        },
      };
    });

    // ==========================================
    // 11. AUDIT LOG
    // ==========================================

    await this.auditLog.log({
      actorUserId: userId,
      action: 'APPROVAL_ROLLED_BACK',
      entityType: 'ApprovalRequest',
      entityId: approvalRequestId,
      metadata: result.responseData,
    });

    // ==========================================
    // 12. NOTIFY TARGET STEP APPROVER (IN-APP + WA)
    // ==========================================

    try {
      const { notificationContext } = result;
      if (notificationContext.targetStep.approverRoleId) {
        const recipientIds = await this.getApprovalStepRecipientIds({
          approverRoleId: notificationContext.targetStep.approverRoleId,
          assignedUserId: notificationContext.targetStep.assignedUserId,
          departmentScope: notificationContext.targetStep.departmentScope,
          specificDepartmentId:
            notificationContext.targetStep.specificDepartmentId,
          documentDepartmentId: notificationContext.document.departmentId,
          isRevision: notificationContext.isRevision,
        });

        await this.approvalNotificationService.notifyEvent({
          event: 'APPROVAL_ROLLBACK',
          recipientIds,
          type: NotificationType.DOCUMENT_APPROVAL_REQUEST,
          title: 'Dokumen Dikembalikan ke Tahap Sebelumnya',
          message: `Dokumen ${notificationContext.document.documentNumber} - ${notificationContext.document.title} dikembalikan ke tahap ${notificationContext.targetStep.stepName}.`,
          approvalRequestId,
          transitionId: notificationContext.actionLogId,
          documentNumber: notificationContext.document.documentNumber,
          documentTitle: notificationContext.document.title,
          stepOrder: notificationContext.targetStep.stepOrder,
          stepName: notificationContext.targetStep.stepName,
          actorName: notificationContext.actorName,
          comments,
          data: {
            approvalRequestId,
            documentId: notificationContext.document.id,
            documentNumber: notificationContext.document.documentNumber,
            stepOrder: notificationContext.targetStep.stepOrder,
            stepName: notificationContext.targetStep.stepName,
            comments,
            status: 'ROLLED_BACK',
          },
        });
      }
    } catch (error) {
      this.logger.error(
        `Gagal memproses notifikasi rollback approval ${approvalRequestId}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return {
      message: 'Approval berhasil dikembalikan ke tahapan sebelumnya.',
      data: result.responseData,
    };
  }
}
