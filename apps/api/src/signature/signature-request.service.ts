import { Prisma } from '../generated/prisma/client.js';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  forwardRef,
  Inject,
  Optional,
} from '@nestjs/common';

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, extname, sep } from 'node:path';

import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';
import { DocumentsService } from '../documents/documents.service.js';

import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationRecipientResolverService } from '../notifications/notification-recipient-resolver.service.js';
import { TransactionalOutboxService } from '../signature-finalization/transactional-outbox.service.js';
import { DocumentNormalizationService } from '../documents/document-normalization.service.js';
import type { DocxSourceOrigin } from '../documents/document-normalization.service.js';
import { ArtifactStorageService } from '../signature-finalization/artifact-storage.service.js';
import { SignatureSignerQrPlacementService } from './signature-signer-qr-placement.service.js';
import { SigningWorkingCopyService } from '../signature-working-copy/signing-working-copy.service.js';

import type {
  SignatureSignerPlacementDto,
  SignatureQrPlacementDto,
} from './dto/signature-placement.dto.js';
import {
  canonicalizeQrPlacement,
  canonicalizeSignerPlacements,
  readNormalizedPlacementPages,
  type NormalizedPlacementPage,
} from './signature-placement.validation.js';

interface AuditContext {
  ipAddress?: string;
  userAgent?: string;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function isPrismaUniqueConstraintError(
  error: unknown,
): error is { code: 'P2002' } {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

// A request blocks another submission only while its signature workflow can
// still progress or be retried. COMPLETED, REJECTED, and CANCELLED are terminal.
const ACTIVE_SIGNATURE_REQUEST_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'NEEDS_CORRECTION',
  'PENDING_MANAGEMENT_REVIEW',
  'APPROVED_FOR_SIGNATURE',
  'IN_SIGNATURE',
  'FINALIZING',
  'FINALIZATION_FAILED',
] as const;

@Injectable()
export class SignatureRequestService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly documentsService: DocumentsService,
    private readonly notificationsService: NotificationsService,
    private readonly finalizationOutbox: TransactionalOutboxService,
    private readonly documentNormalizationService: DocumentNormalizationService,
    private readonly artifactStorage: ArtifactStorageService,
    private readonly signatureSignerQrPlacementService: SignatureSignerQrPlacementService,
    @Inject(forwardRef(() => SigningWorkingCopyService))
    private readonly signingWorkingCopyService: SigningWorkingCopyService,
    @Optional()
    private readonly recipientResolver?: NotificationRecipientResolverService,
  ) {}

  private async resolveDocumentControlIds(): Promise<string[]> {
    if (this.recipientResolver) {
      return this.recipientResolver.resolveDocumentControlRecipients();
    }
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        userRoles: { some: { role: { code: 'DOCUMENT_CONTROL' } } },
      },
      select: { id: true },
    });
    return [...new Set(users.map((user) => user.id))];
  }

  private async resolveAssignedDcOrFallbackIds(
    reviewedById: string | null | undefined,
  ): Promise<string[]> {
    if (this.recipientResolver) {
      return this.recipientResolver.resolveAssignedOrDocumentControlFallback(
        reviewedById,
      );
    }
    if (reviewedById) {
      return [reviewedById];
    }
    return this.resolveDocumentControlIds();
  }

  private async resolveActiveRecipientIds(
    userIds: Array<string | null | undefined>,
  ): Promise<string[]> {
    if (this.recipientResolver) {
      return this.recipientResolver.resolveActiveUsers(userIds);
    }
    return [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  }

  private async getValidatedSourceVersion(
    documentId: string,
    versionId: string,
    userId: string,
  ) {
    const document = await this.prisma.document.findFirst({
      where: {
        id: documentId,
        deletedAt: null,
      },
      select: {
        id: true,
        documentNumber: true,
        title: true,
        status: true,
        currentMajorVersion: true,
        currentMinorVersion: true,
      },
    });

    if (!document) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    if (document.status !== 'PUBLISHED') {
      throw new BadRequestException(
        'Hanya dokumen berstatus PUBLISHED yang dapat diajukan untuk tanda tangan.',
      );
    }

    const version = await this.prisma.documentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
        isObsolete: false,
        majorVersion: document.currentMajorVersion,
        minorVersion: document.currentMinorVersion,
      },
    });

    if (!version) {
      throw new ConflictException(
        'Versi dokumen tidak valid, sudah obsolete, atau bukan versi aktif.',
      );
    }

    if (
      extname(version.originalFileName).toLowerCase() !== '.docx' ||
      !version.mimeType.toLowerCase().includes('wordprocessingml')
    ) {
      throw new BadRequestException(
        'Signature Management hanya menerima dokumen DOCX.',
      );
    }
    if (!version.sourceOrigin) {
      throw new ConflictException(
        'Asal DOCX versi ini belum tercatat. Tetapkan asal versi sebelum mengajukan tanda tangan.',
      );
    }

    // Memvalidasi hak akses sekaligus integritas file dan checksum.
    const sourceFile = await this.documentsService.getVersionFile(
      documentId,
      versionId,
      userId,
    );

    return {
      document,
      version,
      sourceFile,
    };
  }

  private async saveDocumentSnapshot(params: {
    sourceFilePath: string;
    originalFileName: string;
    expectedChecksum: string;
  }) {
    const sourceBuffer = await readFile(params.sourceFilePath);

    const checksum = createHash('sha256').update(sourceBuffer).digest('hex');

    if (checksum !== params.expectedChecksum) {
      throw new ConflictException(
        'Integritas dokumen sumber berubah. Pengajuan tanda tangan dibatalkan.',
      );
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const now = new Date();

    const year = String(now.getFullYear());
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('signature-requests', year, month);

    const storageDirectory = resolve(storageRoot, relativeDirectory);

    await mkdir(storageDirectory, {
      recursive: true,
      mode: 0o700,
    });

    const extension = extname(params.originalFileName);
    const fileName = `${randomUUID()}${extension}`;

    const destinationPath = resolve(storageDirectory, fileName);

    const storageKey = join(relativeDirectory, fileName).replace(/\\/g, '/');

    await writeFile(destinationPath, sourceBuffer, {
      flag: 'wx',
      mode: 0o600,
    });

    return {
      storageKey,
      destinationPath,
      fileName: params.originalFileName,
      fileSize: BigInt(sourceBuffer.length),
      checksum,
    };
  }

  private async getSignatureReviewContext(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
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

    if (!user) {
      throw new NotFoundException('Pengguna tidak ditemukan.');
    }

    const roleCodes = user.userRoles.map((item) => item.role.code);

    const isGlobalReviewer = roleCodes.some((code) =>
      ['SUPERADMIN', 'IT_SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    return {
      departmentId: user.departmentId,
      isGlobalReviewer,
    };
  }

  async assertRequestAccess(params: {
    userId: string;
    requesterId: string;
    status: string;
    departmentId: string | null;
    reviewedById: string | null;
    signerUserIds: string[];
  }) {
    const currentUser = await this.getSignatureReviewContext(params.userId);

    const isRequester = params.requesterId === params.userId;
    const isAssignedSigner = params.signerUserIds.includes(params.userId);

    const isSameDepartment =
      currentUser.departmentId !== null &&
      currentUser.departmentId === params.departmentId;

    const isAssignedReviewer =
      params.reviewedById === params.userId &&
      (currentUser.isGlobalReviewer || isSameDepartment);

    const canReadDepartmentSubmission =
      params.status === 'SUBMITTED' &&
      (currentUser.isGlobalReviewer || isSameDepartment);

    if (
      !isRequester &&
      !isAssignedSigner &&
      !isAssignedReviewer &&
      !canReadDepartmentSubmission
    ) {
      throw new ForbiddenException(
        'Kamu tidak memiliki akses untuk melihat pengajuan tanda tangan ini.',
      );
    }
  }

  private async assertCanReviewRequest(requestId: string, userId: string) {
    const [request, user] = await Promise.all([
      this.prisma.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          requesterId: true,
          reviewedById: true,
          document: {
            select: {
              departmentId: true,
            },
          },
        },
      }),
      this.getSignatureReviewContext(userId),
    ]);

    if (!request) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }

    const isSameDepartment =
      user.departmentId !== null &&
      user.departmentId === request.document.departmentId;

    if (!user.isGlobalReviewer && !isSameDepartment) {
      throw new ForbiddenException(
        'Kamu tidak memiliki akses untuk mereview pengajuan ini.',
      );
    }

    if (request.reviewedById !== userId) {
      throw new ForbiddenException(
        'Pengajuan ini tidak ditugaskan kepada kamu.',
      );
    }

    if (request.status !== 'UNDER_REVIEW') {
      throw new ConflictException(
        'Pengajuan tidak sedang dalam proses review.',
      );
    }

    return request;
  }

  async getSignatoryCandidates() {
    const candidates = await this.prisma.user.findMany({
      where: {
        isActive: true,
        userRoles: {
          some: {
            role: {
              rolePermissions: {
                some: {
                  permission: {
                    code: 'signature.execute',
                  },
                },
              },
            },
          },
        },
        signatureProfile: {
          is: {
            status: 'ACTIVE',
          },
        },
      },
      orderBy: {
        fullName: 'asc',
      },
      select: {
        id: true,
        fullName: true,
        employeeNo: true,
        department: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });

    return {
      data: candidates,
    };
  }

  async submitRequest(
    params: {
      documentId: string;
      documentVersionId: string;
      requesterId: string;
      requestNote?: string;
      proposedSignerUserIds?: string[];
    },
    auditContext: AuditContext = {},
  ) {
    const { document, version, sourceFile } =
      await this.getValidatedSourceVersion(
        params.documentId,
        params.documentVersionId,
        params.requesterId,
      );

    // Validasi nominasi calon signatory (opsional)
    const proposedSignerUserIds = params.proposedSignerUserIds ?? [];

    if (
      !Array.isArray(proposedSignerUserIds) ||
      proposedSignerUserIds.length > 10
    ) {
      throw new BadRequestException(
        'Maksimal 10 calon signatory dapat diajukan.',
      );
    }

    const uniqueProposedSignerIds = [...new Set(proposedSignerUserIds)];

    if (uniqueProposedSignerIds.length !== proposedSignerUserIds.length) {
      throw new BadRequestException('Calon signatory tidak boleh duplikat.');
    }

    // Pastikan dokumen belum memiliki request yang masih aktif.
    const activeRequest = await this.prisma.signatureRequest.findFirst({
      where: {
        documentId: document.id,
        status: { in: [...ACTIVE_SIGNATURE_REQUEST_STATUSES] },
      },
      select: {
        id: true,
        requestNumber: true,
        status: true,
      },
    });

    if (activeRequest) {
      throw new ConflictException(
        `Dokumen ini sudah memiliki pengajuan tanda tangan yang belum berakhir (${activeRequest.requestNumber}).`,
      );
    }

    // Simpan snapshot dokumen
    const snapshot = await this.saveDocumentSnapshot({
      sourceFilePath: sourceFile.filePath,
      originalFileName: sourceFile.fileName,
      expectedChecksum: version.checksumSha256,
    });

    const now = new Date();

    const requestNumber = `SIG-${now.getFullYear()}${String(
      now.getMonth() + 1,
    ).padStart(2, '0')}${String(now.getDate()).padStart(
      2,
      '0',
    )}-${randomUUID().slice(0, 8).toUpperCase()}`;

    try {
      const request = await this.prisma.$transaction(async (tx) => {
        // Serialize submissions for this document. The second
        // active-request check below then sees a request committed by a
        // concurrent submission before it can create another one.
        await tx.$queryRaw<{ id: string }[]>`
          SELECT id
          FROM "Document"
          WHERE id = ${document.id}::uuid
          FOR UPDATE
        `;

        const currentActiveRequest = await tx.signatureRequest.findFirst({
          where: {
            documentId: document.id,
            status: { in: [...ACTIVE_SIGNATURE_REQUEST_STATUSES] },
          },
          select: {
            id: true,
            requestNumber: true,
          },
        });

        if (currentActiveRequest) {
          throw new ConflictException(
            `Dokumen ini sudah memiliki pengajuan tanda tangan yang belum berakhir (${currentActiveRequest.requestNumber}).`,
          );
        }

        // Validasi ulang dokumen di dalam transaksi
        const currentDocument = await tx.document.findFirst({
          where: {
            id: document.id,
            deletedAt: null,
            status: 'PUBLISHED',
            currentMajorVersion: version.majorVersion,
            currentMinorVersion: version.minorVersion,
          },
          select: {
            id: true,
          },
        });

        if (!currentDocument) {
          throw new ConflictException(
            'Dokumen telah berubah atau tidak lagi berstatus PUBLISHED. Silakan ajukan ulang menggunakan versi terbaru.',
          );
        }

        const currentVersion = await tx.documentVersion.findFirst({
          where: {
            id: version.id,
            documentId: document.id,
            isObsolete: false,
            checksumSha256: snapshot.checksum,
          },
          select: {
            id: true,
          },
        });

        if (!currentVersion) {
          throw new ConflictException(
            'Versi dokumen berubah atau integritas dokumen tidak sesuai dengan snapshot.',
          );
        }

        // Validasi calon signatory hanya jika requester memberikan nominasi.
        if (uniqueProposedSignerIds.length > 0) {
          // Lock Signature Profile dengan urutan deterministik.
          const sortedProposedSignerIds = [...uniqueProposedSignerIds].sort();

          for (const signerId of sortedProposedSignerIds) {
            await tx.$queryRaw<{ id: string }[]>`
              SELECT id
              FROM "SignatureProfile"
              WHERE "userId" = ${signerId}::uuid
              FOR UPDATE
            `;
          }

          // Validasi ulang kelayakan calon signatory.
          const eligibleSigners = await tx.user.findMany({
            where: {
              id: {
                in: uniqueProposedSignerIds,
              },
              isActive: true,
              userRoles: {
                some: {
                  role: {
                    rolePermissions: {
                      some: {
                        permission: {
                          code: 'signature.execute',
                        },
                      },
                    },
                  },
                },
              },
              signatureProfile: {
                is: {
                  status: 'ACTIVE',
                },
              },
            },
            select: {
              id: true,
            },
          });

          if (eligibleSigners.length !== uniqueProposedSignerIds.length) {
            throw new BadRequestException(
              'Satu atau lebih calon signatory tidak aktif, tidak memiliki permission signature.execute, atau belum memiliki Signature Profile aktif.',
            );
          }
        }

        // Buat pengajuan tanda tangan
        const created = await tx.signatureRequest.create({
          data: {
            requestNumber,
            documentId: document.id,
            documentVersionId: version.id,
            requesterId: params.requesterId,

            snapshotStorageKey: snapshot.storageKey,
            snapshotFileName: snapshot.fileName,
            snapshotMimeType: sourceFile.mimeType,
            snapshotFileSize: snapshot.fileSize,
            snapshotChecksum: snapshot.checksum,

            documentMajorVersion: version.majorVersion,
            documentMinorVersion: version.minorVersion,

            requestNote: params.requestNote?.trim() || null,
            status: 'SUBMITTED',
            submittedAt: now,
          },
          select: {
            id: true,
            requestNumber: true,
            status: true,
            documentId: true,
            documentVersionId: true,
            documentMajorVersion: true,
            documentMinorVersion: true,
            requestNote: true,
            submittedAt: true,
          },
        });

        // Simpan nominasi jika requester memilih calon signatory.
        if (uniqueProposedSignerIds.length > 0) {
          await tx.signatureRequestProposedSigner.createMany({
            data: uniqueProposedSignerIds.map((signerUserId, index) => ({
              signatureRequestId: created.id,
              signerUserId,
              stepOrder: index + 1,
            })),
          });
        }

        // Catat aktivitas pengajuan
        await this.auditLogService.logInTransaction(tx, {
          actorUserId: params.requesterId,
          action: 'SIGNATURE_REQUEST_SUBMITTED',
          entityType: 'SIGNATURE_REQUEST',
          entityId: created.id,
          metadata: {
            requestNumber,
            documentNumber: document.documentNumber,
            documentTitle: document.title,
            documentMajorVersion: version.majorVersion,
            documentMinorVersion: version.minorVersion,
            snapshotChecksum: snapshot.checksum,
            proposedSignerUserIds: uniqueProposedSignerIds,
            proposedSignerCount: uniqueProposedSignerIds.length,
          },
          ipAddress: auditContext.ipAddress,
          userAgent: auditContext.userAgent,
        });

        return created;
      });

      const dcRecipientIds = await this.resolveDocumentControlIds();
      if (dcRecipientIds.length > 0) {
        await this.notificationsService.createNotificationsMany(
          dcRecipientIds.map((recipientId) => ({
            recipientId,
            type: 'SIGNATURE_REQUEST_SUBMITTED',
            title: 'Pengajuan tanda tangan baru',
            message: `Pengajuan baru ${request.requestNumber} telah dikirim dan menunggu review Document Control.`,
            data: {
              requestId: request.id,
              requestNumber: request.requestNumber,
              status: request.status,
              documentId: request.documentId,
              targetMenu: 'signature-management',
              targetTab: 'incoming',
            },
            idempotencyKey: `sig:${request.id}:submitted:${recipientId}`,
          })),
        );
      }

      return {
        message: 'Pengajuan tanda tangan berhasil dikirim.',
        data: request,
      };
    } catch (error) {
      await unlink(snapshot.destinationPath).catch(() => undefined);
      if (isPrismaUniqueConstraintError(error)) {
        throw new ConflictException(
          'Versi dokumen ini sudah memiliki pengajuan tanda tangan aktif.',
        );
      }

      throw error;
    }
  }

  async getIncomingRequests(userId: string, page = 1, limit = 10) {
    const currentUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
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

    if (!currentUser) {
      throw new NotFoundException('Pengguna tidak ditemukan.');
    }

    const roleCodes = currentUser.userRoles.map((item) => item.role.code);

    const isSuperAdmin =
      roleCodes.includes('SUPERADMIN') || roleCodes.includes('IT_SUPERADMIN');

    const isDocumentControl = roleCodes.includes('DOCUMENT_CONTROL');

    if (!isSuperAdmin && !isDocumentControl) {
      throw new ForbiddenException(
        'Kamu tidak memiliki akses ke inbox pengajuan tanda tangan.',
      );
    }

    const safePage = Math.max(1, page);
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const skip = (safePage - 1) * safeLimit;

    // Semua reviewer yang berwenang dapat melihat request baru. Request yang
    // sudah diklaim hanya muncul pada inbox reviewer yang mengambilnya.
    const where = {
      OR: [
        { status: 'SUBMITTED' as const },
        { status: 'UNDER_REVIEW' as const, reviewedById: userId },
      ],
    };

    const [requests, total] = await Promise.all([
      this.prisma.signatureRequest.findMany({
        where,
        orderBy: [{ status: 'desc' }, { submittedAt: 'asc' }],
        skip,
        take: safeLimit,
        select: {
          id: true,
          requestNumber: true,
          status: true,
          requestNote: true,
          submittedAt: true,
          documentMajorVersion: true,
          documentMinorVersion: true,
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              department: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },
          requester: {
            select: {
              id: true,
              fullName: true,
              employeeNo: true,
            },
          },
        },
      }),

      this.prisma.signatureRequest.count({
        where,
      }),
    ]);

    return {
      data: requests,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getRequestDetail(requestId: string, userId: string) {
    const request = await this.prisma.signatureRequest.findUnique({
      where: {
        id: requestId,
      },
      select: {
        id: true,
        requesterId: true,
        requestNumber: true,
        reviewedById: true,
        status: true,

        requestNote: true,
        reviewNote: true,

        submittedAt: true,
        reviewedAt: true,
        forwardedAt: true,
        completedAt: true,
        cancelledAt: true,

        documentMajorVersion: true,
        documentMinorVersion: true,

        snapshotFileName: true,
        snapshotMimeType: true,
        snapshotFileSize: true,
        snapshotChecksum: true,
        normalizedPdfChecksumSha256: true,
        normalizedPdfPageCount: true,
        normalizedPdfPages: true,
        normalizationConverterName: true,
        normalizationConverterVersion: true,
        normalizedAt: true,

        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
            status: true,
            departmentId: true,
          },
        },

        documentVersion: {
          select: {
            id: true,
            majorVersion: true,
            minorVersion: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            checksumSha256: true,
          },
        },

        requester: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
            email: true,
            department: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },

        proposedSigners: {
          orderBy: {
            stepOrder: 'asc',
          },
          select: {
            id: true,
            stepOrder: true,
            signerUserId: true,
            signer: {
              select: {
                id: true,
                fullName: true,
                employeeNo: true,
                email: true,
                department: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
          },
        },

        reviewedBy: {
          select: {
            id: true,
            fullName: true,
          },
        },

        signers: {
          orderBy: {
            createdAt: 'asc',
          },
          select: {
            id: true,
            signerUserId: true,
            status: true,
            decisionNote: true,
            actedAt: true,
            createdAt: true,
            signer: {
              select: {
                id: true,
                fullName: true,
                employeeNo: true,
                email: true,
                department: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
          },
        },

        signerPlacements: {
          orderBy: { visualOrder: 'asc' },
          select: {
            placementMode: true,
            visualOrder: true,
            pageIndex: true,
            x: true,
            y: true,
            width: true,
            height: true,
            pageWidth: true,
            pageHeight: true,
            pageRotation: true,
            cropBox: true,
            sourceSnapshotChecksum: true,
            coordinateVersion: true,
            signatureSigner: { select: { signerUserId: true } },
          },
        },
        qrPlacement: {
          select: {
            placementMode: true,
            pageIndex: true,
            x: true,
            y: true,
            width: true,
            height: true,
            pageWidth: true,
            pageHeight: true,
            pageRotation: true,
            cropBox: true,
            sourceSnapshotChecksum: true,
            coordinateVersion: true,
          },
        },

        corrections: {
          orderBy: {
            createdAt: 'desc',
          },
          select: {
            id: true,
            correctionType: true,
            reason: true,
            beforeData: true,
            afterData: true,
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
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }

    await this.assertRequestAccess({
      userId,
      requesterId: request.requesterId,
      status: request.status,
      departmentId: request.document.departmentId,
      reviewedById: request.reviewedById,
      signerUserIds: request.signers.map((signer) => signer.signerUserId),
    });

    return {
      data: {
        ...request,
        signers: request.signers.map((signer) => ({
          id: signer.id,
          user: signer.signer,
          status: signer.status,
          decisionNote: signer.decisionNote,
          actedAt: signer.actedAt,
          assignedAt: signer.createdAt,
        })),
        normalizedPdf:
          request.normalizedPdfChecksumSha256 &&
          request.normalizationConverterName &&
          request.normalizationConverterVersion &&
          request.normalizedAt
            ? {
                checksumSha256: request.normalizedPdfChecksumSha256,
                pageCount: request.normalizedPdfPageCount,
                pages: readNormalizedPlacementPages(
                  request.normalizedPdfPages,
                  request.normalizedPdfPageCount,
                ),
                converterName: request.normalizationConverterName,
                converterVersion: request.normalizationConverterVersion,
                normalizedAt: request.normalizedAt,
              }
            : null,
        signerPlacements: request.signerPlacements.map((placement) =>
          serializeStoredPlacement(
            placement.signatureSigner.signerUserId,
            placement,
          ),
        ),
        qrPlacement: request.qrPlacement
          ? serializeStoredQrPlacement(request.qrPlacement)
          : null,
        snapshotFileSize: request.snapshotFileSize.toString(),
        documentVersion: request.documentVersion
          ? {
              ...request.documentVersion,
              fileSize: request.documentVersion.fileSize.toString(),
            }
          : null,
      },
    };
  }

  async getRequestSnapshot(requestId: string, userId: string) {
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requesterId: true,
        reviewedById: true,
        status: true,
        snapshotStorageKey: true,
        snapshotFileName: true,
        snapshotMimeType: true,
        snapshotChecksum: true,
        document: {
          select: {
            departmentId: true,
          },
        },
        signers: {
          select: {
            signerUserId: true,
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }

    await this.assertRequestAccess({
      userId,
      requesterId: request.requesterId,
      status: request.status,
      departmentId: request.document.departmentId,
      reviewedById: request.reviewedById,
      signerUserIds: request.signers.map((signer) => signer.signerUserId),
    });

    const storageRoot = resolve(process.cwd(), 'storage');
    const filePath = resolve(storageRoot, request.snapshotStorageKey);

    if (
      !filePath.startsWith(
        `${storageRoot}${process.platform === 'win32' ? '\\' : '/'}`,
      )
    ) {
      throw new ForbiddenException('Lokasi dokumen tidak valid.');
    }

    const buffer = await readFile(filePath);

    const checksum = createHash('sha256').update(buffer).digest('hex');

    if (checksum !== request.snapshotChecksum) {
      throw new ConflictException('Integritas snapshot dokumen tidak valid.');
    }

    return {
      buffer,
      fileName: request.snapshotFileName,
      mimeType: request.snapshotMimeType,
    };
  }

  async getNormalizedPdfPreview(requestId: string, userId: string) {
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requesterId: true,
        reviewedById: true,
        status: true,
        document: { select: { departmentId: true } },
        documentVersion: { select: { sourceOrigin: true } },
        signers: { select: { signerUserId: true } },
      },
    });
    if (!request) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }
    await this.assertRequestAccess({
      userId,
      requesterId: request.requesterId,
      status: request.status,
      departmentId: request.document.departmentId,
      reviewedById: request.reviewedById,
      signerUserIds: request.signers.map((signer) => signer.signerUserId),
    });

    const normalized = await this.ensureNormalizedPdf(requestId);
    const buffer = await this.artifactStorage.readPrivateFile(
      normalized.storageKey,
    );
    if (
      createHash('sha256').update(buffer).digest('hex') !== normalized.checksum
    ) {
      throw new ConflictException(
        'Integritas normalized PDF tidak valid. Normalisasi ulang diperlukan.',
      );
    }
    return {
      buffer,
      fileName: 'signature-workspace-preview.pdf',
      pageCount: normalized.pageCount,
      checksumSha256: normalized.checksum,
      converterName: normalized.converterName,
      converterVersion: normalized.converterVersion,
    };
  }

  private async ensureNormalizedPdf(requestId: string): Promise<{
    storageKey: string;
    checksum: string;
    pageCount: number;
    converterName: string;
    converterVersion: string;
  }> {
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        snapshotStorageKey: true,
        snapshotFileName: true,
        snapshotChecksum: true,
        normalizedPdfStorageKey: true,
        normalizedPdfChecksumSha256: true,
        normalizedPdfPageCount: true,
        normalizedPdfPages: true,
        normalizationConverterName: true,
        normalizationConverterVersion: true,
        normalizedAt: true,
        documentVersion: { select: { sourceOrigin: true } },
      },
    });
    if (!request) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }

    const metadataPresent = Boolean(
      request.normalizedPdfStorageKey &&
      request.normalizedPdfChecksumSha256 &&
      request.normalizedPdfPageCount &&
      request.normalizedPdfPages &&
      request.normalizationConverterName &&
      request.normalizationConverterVersion &&
      request.normalizedAt,
    );
    const metadataPartial = Boolean(
      request.normalizedPdfStorageKey ||
      request.normalizedPdfChecksumSha256 ||
      request.normalizedPdfPageCount ||
      request.normalizedPdfPages ||
      request.normalizationConverterName ||
      request.normalizationConverterVersion ||
      request.normalizedAt,
    );
    if (metadataPresent) {
      const bytes = await this.artifactStorage.readPrivateFile(
        request.normalizedPdfStorageKey!,
      );
      if (
        createHash('sha256').update(bytes).digest('hex') !==
        request.normalizedPdfChecksumSha256
      ) {
        throw new ConflictException(
          'Checksum normalized PDF tidak cocok dengan metadata SignatureRequest.',
        );
      }
      return {
        storageKey: request.normalizedPdfStorageKey!,
        checksum: request.normalizedPdfChecksumSha256!,
        pageCount: request.normalizedPdfPageCount!,
        converterName: request.normalizationConverterName!,
        converterVersion: request.normalizationConverterVersion!,
      };
    }
    if (metadataPartial) {
      throw new ConflictException(
        'Metadata normalized PDF tidak lengkap. Workspace tidak dapat dibuka.',
      );
    }
    if (!request.documentVersion.sourceOrigin) {
      throw new ConflictException(
        'Asal DOCX versi ini belum tercatat. Tetapkan asal versi sebelum normalisasi.',
      );
    }

    const normalized = await this.documentNormalizationService.normalizeDocx({
      sourceStorageKey: request.snapshotStorageKey,
      sourceFileName: request.snapshotFileName,
      expectedSourceChecksum: request.snapshotChecksum,
      sourceOrigin: request.documentVersion.sourceOrigin as DocxSourceOrigin,
    });
    const stored = await this.prisma.signatureRequest.updateMany({
      where: {
        id: requestId,
        snapshotChecksum: request.snapshotChecksum,
        normalizedPdfStorageKey: null,
        normalizedPdfChecksumSha256: null,
      },
      data: {
        normalizedPdfStorageKey: normalized.normalizedPdfStorageKey,
        normalizedPdfChecksumSha256: normalized.normalizedPdfChecksumSha256,
        normalizedPdfPageCount: normalized.pageCount,
        normalizedPdfPages:
          normalized.pages as unknown as Prisma.InputJsonValue,
        normalizationConverterName: normalized.converterName,
        normalizationConverterVersion: normalized.converterVersion,
        normalizedAt: new Date(),
      },
    });

    if (stored.count !== 1) {
      await this.artifactStorage.removePrivateFile(
        normalized.normalizedPdfStorageKey,
      );
      return this.ensureNormalizedPdf(requestId);
    }
    return {
      storageKey: normalized.normalizedPdfStorageKey,
      checksum: normalized.normalizedPdfChecksumSha256,
      pageCount: normalized.pageCount,
      converterName: normalized.converterName,
      converterVersion: normalized.converterVersion,
    };
  }

  async takeRequest(requestId: string, userId: string) {
    const [currentUser, request] = await Promise.all([
      this.getSignatureReviewContext(userId),
      this.prisma.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          document: {
            select: {
              departmentId: true,
            },
          },
        },
      }),
    ]);

    if (!request) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }

    const isSameDepartment =
      currentUser.departmentId !== null &&
      currentUser.departmentId === request.document.departmentId;

    if (!currentUser.isGlobalReviewer && !isSameDepartment) {
      throw new ForbiddenException(
        'Kamu tidak memiliki akses untuk mengambil pengajuan ini.',
      );
    }

    if (request.status !== 'SUBMITTED') {
      throw new ConflictException(
        'Pengajuan sudah diambil atau statusnya telah berubah.',
      );
    }

    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const result = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          status: 'SUBMITTED',
        },
        data: {
          status: 'UNDER_REVIEW',
          reviewedById: userId,
          reviewedAt: now,
        },
      });

      if (result.count === 0) {
        throw new ConflictException(
          'Pengajuan sudah diambil atau statusnya telah berubah.',
        );
      }

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_REQUEST_TAKEN',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          previousStatus: 'SUBMITTED',
          newStatus: 'UNDER_REVIEW',
        },
      });

      return tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          reviewedById: true,
          reviewedAt: true,
        },
      });
    });

    return {
      message: 'Pengajuan berhasil diambil untuk direview.',
      data: updated,
    };
  }

  async forwardForSignature(
    requestId: string,
    userId: string,
    reviewNote?: string,
    signerUserIds?: string[],
  ) {
    await this.assertCanReviewRequest(requestId, userId);

    if (
      !Array.isArray(signerUserIds) ||
      signerUserIds.length === 0 ||
      signerUserIds.length > 10
    ) {
      throw new BadRequestException(
        'Pilih minimal satu dan maksimal 10 signatory final.',
      );
    }

    const uniqueSignerIds = [...new Set(signerUserIds)];

    if (uniqueSignerIds.length !== signerUserIds.length) {
      throw new BadRequestException('Signatory final tidak boleh duplikat.');
    }

    const normalizedReviewNote = reviewNote?.trim() || null;
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const currentRequest = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          reviewedById: true,
          status: true,
          signers: {
            select: {
              id: true,
              signerUserId: true,
              status: true,
              stepOrder: true,
            },
          },
        },
      });

      if (!currentRequest) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      if (
        currentRequest.status !== 'UNDER_REVIEW' ||
        currentRequest.reviewedById !== userId
      ) {
        throw new ConflictException(
          'Status pengajuan berubah atau pengajuan tidak lagi ditugaskan kepada kamu.',
        );
      }

      const preservedApprovedSignerIds = currentRequest.signers
        .filter((signer) => signer.status === 'APPROVED')
        .map((signer) => signer.signerUserId);

      const cancelledSignerIds = currentRequest.signers
        .filter((signer) => signer.status === 'CANCELLED')
        .map((signer) => signer.signerUserId);

      const isReapproval = currentRequest.signers.length > 0;

      if (
        uniqueSignerIds.some((id) => preservedApprovedSignerIds.includes(id))
      ) {
        throw new BadRequestException(
          'Signatory yang sudah menyelesaikan persetujuan tidak dapat ditugaskan kembali.',
        );
      }

      const rejectedSignerIds = uniqueSignerIds.filter((id) =>
        currentRequest.signers.some(
          (signer) =>
            signer.signerUserId === id && signer.status === 'REJECTED',
        ),
      );

      if (rejectedSignerIds.length > 0) {
        throw new ConflictException(
          'Signatory yang sebelumnya menolak dokumen tidak dapat ditugaskan kembali.',
        );
      }

      // Lock Signature Profile dalam urutan deterministik.
      for (const signerId of [...uniqueSignerIds].sort()) {
        await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureProfile"
        WHERE "userId" = ${signerId}::uuid
        FOR UPDATE
      `;
      }

      const eligibleSigners = await tx.user.findMany({
        where: {
          id: { in: uniqueSignerIds },
          isActive: true,
          userRoles: {
            some: {
              role: {
                rolePermissions: {
                  some: {
                    permission: { code: 'signature.execute' },
                  },
                },
              },
            },
          },
          signatureProfile: {
            is: { status: 'ACTIVE' },
          },
        },
        select: {
          id: true,
          signatureProfile: {
            select: { id: true },
          },
        },
      });

      if (
        eligibleSigners.length !== uniqueSignerIds.length ||
        eligibleSigners.some((signer) => !signer.signatureProfile)
      ) {
        throw new BadRequestException(
          'Satu atau lebih signatory tidak aktif, tidak memiliki permission signature.execute, atau belum memiliki Signature Profile aktif.',
        );
      }

      const eligibleById = new Map(
        eligibleSigners.map((signer) => [signer.id, signer]),
      );

      const existingByUserId = new Map(
        currentRequest.signers.map((signer) => [signer.signerUserId, signer]),
      );

      // Lock riwayat signer dalam urutan deterministik.
      for (const signerId of [...uniqueSignerIds].sort()) {
        await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureSigner"
        WHERE "signatureRequestId" = ${requestId}::uuid
          AND "signerUserId" = ${signerId}::uuid
        FOR UPDATE
      `;
      }

      const removedPendingSignerIds = currentRequest.signers
        .filter(
          (signer) =>
            signer.status === 'PENDING' &&
            !uniqueSignerIds.includes(signer.signerUserId),
        )
        .map((signer) => signer.signerUserId);

      if (removedPendingSignerIds.length > 0) {
        await tx.signatureSigner.updateMany({
          where: {
            signatureRequestId: requestId,
            signerUserId: { in: removedPendingSignerIds },
            status: 'PENDING',
          },
          data: {
            status: 'CANCELLED',
            actedAt: now,
            decisionNote: normalizedReviewNote,
          },
        });
      }

      // Lepaskan sementara urutan signer yang belum selesai.
      // Urutan signer APPROVED tidak disentuh.
      await tx.signatureSigner.updateMany({
        where: {
          signatureRequestId: requestId,
          status: {
            in: ['PENDING', 'CANCELLED'],
          },
        },
        data: {
          stepOrder: null,
        },
      });

      // Signer yang sudah APPROVED mempertahankan urutan sebelumnya.
      const approvedStepOrders = currentRequest.signers
        .filter(
          (signer) => signer.status === 'APPROVED' && signer.stepOrder !== null,
        )
        .map((signer) => signer.stepOrder!);

      let nextStepOrder =
        approvedStepOrders.length > 0 ? Math.max(...approvedStepOrders) + 1 : 1;

      // Urutan final mengikuti urutan pilihan Document Control.
      for (const signerId of uniqueSignerIds) {
        const eligible = eligibleById.get(signerId)!;
        const existing = existingByUserId.get(signerId);

        if (!eligible.signatureProfile) {
          throw new BadRequestException(
            'Signature Profile signatory tidak valid.',
          );
        }

        if (!existing) {
          await tx.signatureSigner.create({
            data: {
              signatureRequestId: requestId,
              signerUserId: signerId,
              signatureProfileId: eligible.signatureProfile.id,
              status: 'PENDING',
              stepOrder: nextStepOrder,
            },
          });

          nextStepOrder++;
        } else if (existing.status === 'CANCELLED') {
          await tx.signatureSigner.update({
            where: { id: existing.id },
            data: {
              status: 'PENDING',
              actedAt: null,
              decisionNote: null,
              signatureProfileId: eligible.signatureProfile.id,
              signatureSnapshotStorageKey: null,
              signatureSnapshotChecksum: null,
              stepOrder: nextStepOrder,
            },
          });

          nextStepOrder++;
        } else if (existing.status === 'PENDING') {
          await tx.signatureSigner.update({
            where: { id: existing.id },
            data: {
              signatureProfileId: eligible.signatureProfile.id,
              stepOrder: nextStepOrder,
            },
          });

          nextStepOrder++;
        }
      }

      const updatedRequest = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          status: 'UNDER_REVIEW',
          reviewedById: userId,
        },
        data: {
          status: 'PENDING_MANAGEMENT_REVIEW',
          reviewNote: normalizedReviewNote,
          forwardedAt: now,
          managementReviewerId: uniqueSignerIds[0],
          managementReviewStatus: 'PENDING',
          managementReviewedAt: null,
          managementReviewNote: null,
        },
      });

      if (updatedRequest.count !== 1) {
        throw new ConflictException(
          'Status pengajuan sudah berubah. Silakan muat ulang.',
        );
      }

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_REQUEST_FORWARDED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: currentRequest.requestNumber,
          previousStatus: 'UNDER_REVIEW',
          newStatus: 'PENDING_MANAGEMENT_REVIEW',
          managementReviewerId: uniqueSignerIds[0],
          managementReviewStatus: 'PENDING',
          reviewNote: normalizedReviewNote,
          isReapproval,
          signerUserIds: uniqueSignerIds,
          signerCount: uniqueSignerIds.length,
          removedPendingSignerUserIds: removedPendingSignerIds,
          preservedApprovedSignerIds,
          previouslyCancelledSignerUserIds: cancelledSignerIds,
        },
      });

      return {
        id: requestId,
        requestNumber: currentRequest.requestNumber,
        requesterId: currentRequest.requesterId,
        status: 'PENDING_MANAGEMENT_REVIEW' as const,
        isReapproval,
        signerUserIds: uniqueSignerIds,
        preservedApprovedSignerIds,
        previouslyCancelledSignerUserIds: cancelledSignerIds,
      };
    });

    const forwardRecipients = await this.resolveActiveRecipientIds([
      result.requesterId,
      result.signerUserIds[0],
    ]);

    const managementReviewerId = result.signerUserIds[0];
    const forwardNotifications = forwardRecipients.map((recipientId) => {
      const isManagementReviewer = recipientId === managementReviewerId;
      return {
        recipientId,
        type: 'SIGNATURE_REQUEST_FORWARDED' as const,
        title: isManagementReviewer
          ? 'Permintaan review Management baru'
          : 'Pengajuan tanda tangan lolos review',
        message: isManagementReviewer
          ? `Pengajuan ${result.requestNumber} telah lolos review Document Control dan menunggu persetujuan Management Anda.`
          : `Pengajuan ${result.requestNumber} telah lolos review Document Control dan menunggu review Management.`,
        data: {
          requestId,
          requestNumber: result.requestNumber,
          status: result.status,
          isReapproval: result.isReapproval,
          signerUserIds: result.signerUserIds,
          targetMenu: 'signature-management',
        },
        idempotencyKey: `sig:${requestId}:forwarded:${recipientId}`,
      };
    });

    await this.notificationsService.createNotificationsMany(
      forwardNotifications,
    );

    return {
      message:
        'Pengajuan berhasil lolos review dengan signatory final yang telah ditetapkan. Lanjutkan ke pengaturan penempatan tanda tangan.',
      data: {
        id: result.id,
        requestNumber: result.requestNumber,
        status: result.status,
        isReapproval: result.isReapproval,
        signerUserIds: result.signerUserIds,
        preservedApprovedSignerUserIds: result.preservedApprovedSignerIds,
        previouslyCancelledSignerUserIds:
          result.previouslyCancelledSignerUserIds,
      },
    };
  }

  async returnForCorrection(requestId: string, userId: string, reason: string) {
    const normalizedReason = reason?.trim();

    if (!normalizedReason) {
      throw new BadRequestException('Alasan pengembalian wajib diisi.');
    }

    const request = await this.assertCanReviewRequest(requestId, userId);

    const now = new Date();

    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          status: 'UNDER_REVIEW',
        },
        data: {
          status: 'NEEDS_CORRECTION',
          reviewNote: normalizedReason,
        },
      });

      if (result.count === 0) {
        throw new ConflictException('Status pengajuan sudah berubah.');
      }

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_REQUEST_RETURNED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          previousStatus: 'UNDER_REVIEW',
          newStatus: 'NEEDS_CORRECTION',
          reason: normalizedReason,
        },
      });

      return tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          reviewNote: true,
          reviewedById: true,
        },
      });
    });

    await this.notificationsService.createNotification({
      recipientId: request.requesterId,
      type: 'SIGNATURE_REQUEST_RETURNED',
      title: 'Pengajuan tanda tangan perlu diperbaiki',
      message: `Pengajuan ${request.requestNumber} dikembalikan oleh Document Control. Alasan: ${normalizedReason}`,
      data: {
        requestId,
        requestNumber: request.requestNumber,
        reason: normalizedReason,
      },
    });

    return {
      message: 'Pengajuan berhasil dikembalikan kepada pemohon.',
      data: updated,
    };
  }

  async resubmitCorrection(
    requestId: string,
    userId: string,
    requestNote?: string,
  ) {
    const normalizedNote = requestNote?.trim() || null;

    const updated = await this.prisma.$transaction(async (tx) => {
      // Lock row agar proses resubmit tidak berjalan bersamaan.
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          status: true,
          requestNote: true,
          managementReviewerId: true,
          managementReviewStatus: true,
          managementReviewNote: true,
        },
      });

      if (!request) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      if (request.requesterId !== userId) {
        throw new ForbiddenException(
          'Hanya pemohon yang dapat memperbaiki pengajuan ini.',
        );
      }

      if (request.status !== 'NEEDS_CORRECTION') {
        throw new ConflictException(
          'Pengajuan ini tidak sedang menunggu perbaikan.',
        );
      }

      const result = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          requesterId: userId,
          status: 'NEEDS_CORRECTION',
        },
        data: {
          requestNote: normalizedNote,
          reviewNote: null,
          status: 'SUBMITTED',
          reviewedById: null,
          reviewedAt: null,
          forwardedAt: null,
        },
      });

      if (result.count !== 1) {
        throw new ConflictException(
          'Status pengajuan telah berubah. Silakan muat ulang.',
        );
      }

      // Simpan riwayat koreksi pemohon.
      await tx.signatureCorrectionLog.create({
        data: {
          signatureRequestId: requestId,
          actorUserId: userId,
          correctionType: 'REQUEST_UPDATED',
          reason: 'Pemohon memperbaiki dan mengirim ulang pengajuan.',
          beforeData: {
            requestNote: request.requestNote,
            status: request.status,
            managementReviewerId: request.managementReviewerId,
            managementReviewStatus: request.managementReviewStatus,
            managementReviewNote: request.managementReviewNote,
          },
          afterData: {
            requestNote: normalizedNote,
            status: 'SUBMITTED',
            managementReviewerId: request.managementReviewerId,
            managementReviewStatus: request.managementReviewStatus,
            managementReviewNote: request.managementReviewNote,
          },
        },
      });

      // Simpan audit trail.
      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_REQUEST_RESUBMITTED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          previousStatus: 'NEEDS_CORRECTION',
          newStatus: 'SUBMITTED',
          managementReviewStatus: request.managementReviewStatus,
        },
      });

      return tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          requestNote: true,
          submittedAt: true,
          managementReviewStatus: true,
          managementReviewNote: true,
        },
      });
    });

    if (updated) {
      const dcRecipientIds = await this.resolveDocumentControlIds();
      if (dcRecipientIds.length > 0) {
        const resubmittedAtKey = updated.submittedAt
          ? updated.submittedAt.toISOString()
          : 'latest';

        await this.notificationsService.createNotificationsMany(
          dcRecipientIds.map((recipientId) => ({
            recipientId,
            type: 'SIGNATURE_REQUEST_SUBMITTED',
            title: 'Perbaikan pengajuan dikirim ulang',
            message: `Pengajuan ${updated.requestNumber} telah diperbaiki oleh pemohon dan menunggu review ulang Document Control.`,
            data: {
              requestId,
              requestNumber: updated.requestNumber,
              status: updated.status,
              resubmitted: true,
              targetMenu: 'signature-management',
              targetTab: 'incoming',
            },
            idempotencyKey: `sig:${requestId}:resubmitted:${resubmittedAtKey}:${recipientId}`,
          })),
        );
      }
    }

    return {
      message: 'Perbaikan pengajuan berhasil dikirim ulang.',
      data: updated,
    };
  }

  async assignSigners(
    requestId: string,
    userId: string,
    signerUserIds: string[],
    signerPlacements: SignatureSignerPlacementDto[],
    reason?: string,
  ) {
    const [request, currentUser] = await Promise.all([
      this.prisma.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          requesterId: true,
          reviewedById: true,
          normalizedPdfChecksumSha256: true,
          normalizedPdfPageCount: true,
          normalizedPdfPages: true,
          document: {
            select: {
              departmentId: true,
            },
          },
        },
      }),
      this.getSignatureReviewContext(userId),
    ]);

    if (!request) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }

    const isSameDepartment =
      currentUser.departmentId !== null &&
      currentUser.departmentId === request.document.departmentId;

    if (
      (!currentUser.isGlobalReviewer && !isSameDepartment) ||
      request.reviewedById !== userId
    ) {
      throw new ForbiddenException(
        'Kamu tidak memiliki akses untuk menetapkan signatory pada pengajuan ini.',
      );
    }

    if (request.status !== 'APPROVED_FOR_SIGNATURE') {
      throw new ConflictException(
        'Pengajuan belum siap untuk penetapan signatory.',
      );
    }

    if (
      !Array.isArray(signerUserIds) ||
      signerUserIds.length === 0 ||
      signerUserIds.length > 10
    ) {
      throw new BadRequestException(
        'Pilih minimal satu dan maksimal 10 signatory.',
      );
    }

    const uniqueSignerIds = [...new Set(signerUserIds)];

    if (uniqueSignerIds.length !== signerUserIds.length) {
      throw new BadRequestException(
        'Terdapat signatory duplikat dalam daftar penetapan.',
      );
    }

    if (!Array.isArray(signerPlacements)) {
      throw new BadRequestException(
        'Konfigurasi placement signer wajib diisi.',
      );
    }

    if (signerPlacements.length !== uniqueSignerIds.length) {
      throw new BadRequestException(
        'Setiap signatory harus memiliki tepat satu konfigurasi placement.',
      );
    }

    if (!request.normalizedPdfChecksumSha256) {
      throw new ConflictException(
        'Normalized PDF belum tersedia untuk workspace.',
      );
    }
    const normalizedPages = readNormalizedPlacementPages(
      request.normalizedPdfPages,
      request.normalizedPdfPageCount,
    );

    const placementSignerIds = signerPlacements.map(
      (placement) => placement.signerUserId,
    );

    if (
      new Set(placementSignerIds).size !== placementSignerIds.length ||
      uniqueSignerIds.some((id) => !placementSignerIds.includes(id))
    ) {
      throw new BadRequestException(
        'Daftar placement harus sesuai dengan daftar signatory.',
      );
    }

    const canonicalSignerPlacements = canonicalizeSignerPlacements(
      signerPlacements,
      request.normalizedPdfChecksumSha256,
      normalizedPages,
    );

    const sortedSignerIds = [...uniqueSignerIds].sort();

    const result = await this.prisma.$transaction(async (tx) => {
      // Lock request agar proses penetapan tidak berjalan bersamaan.
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const currentRequest = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          reviewedById: true,
          snapshotChecksum: true,
          normalizedPdfChecksumSha256: true,
          normalizedPdfPageCount: true,
          normalizedPdfPages: true,
          document: {
            select: {
              departmentId: true,
            },
          },
          proposedSigners: {
            select: {
              signerUserId: true,
            },
          },
          signers: {
            select: {
              id: true,
              signerUserId: true,
              status: true,
            },
          },
        },
      });

      if (!currentRequest) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      const stillSameDepartment =
        currentUser.departmentId !== null &&
        currentUser.departmentId === currentRequest.document.departmentId;

      if (
        currentRequest.status !== 'APPROVED_FOR_SIGNATURE' ||
        currentRequest.reviewedById !== userId ||
        (!currentUser.isGlobalReviewer && !stillSameDepartment)
      ) {
        throw new ConflictException(
          'Pengajuan berubah atau tidak lagi dapat ditetapkan kepada signatory.',
        );
      }

      if (
        currentRequest.normalizedPdfChecksumSha256 !==
        request.normalizedPdfChecksumSha256
      ) {
        throw new ConflictException(
          'Normalized PDF berubah. Muat ulang workspace.',
        );
      }
      if (!currentRequest.normalizedPdfChecksumSha256) {
        throw new ConflictException('Normalized PDF belum tersedia.');
      }
      const lockedPages = readNormalizedPlacementPages(
        currentRequest.normalizedPdfPages,
        currentRequest.normalizedPdfPageCount,
      );
      const lockedSignerPlacements = canonicalizeSignerPlacements(
        signerPlacements,
        currentRequest.normalizedPdfChecksumSha256,
        lockedPages,
      );

      const existingByUserId = new Map(
        currentRequest.signers.map((signer) => [signer.signerUserId, signer]),
      );

      const approvedSignerIds = currentRequest.signers
        .filter((signer) => signer.status === 'APPROVED')
        .map((signer) => signer.signerUserId);

      // Daftar signer PENDING harus sama persis dengan hasil forward review.
      const expectedPendingSignerIds = currentRequest.signers
        .filter((signer) => signer.status === 'PENDING')
        .map((signer) => signer.signerUserId)
        .sort();

      const assignedSignerIds = [...uniqueSignerIds].sort();

      const isSameSignerSet =
        expectedPendingSignerIds.length === assignedSignerIds.length &&
        expectedPendingSignerIds.every(
          (signerId, index) => signerId === assignedSignerIds[index],
        );

      if (!isSameSignerSet) {
        throw new ConflictException(
          'Daftar signatory berubah dari hasil review. Muat ulang pengajuan dan lakukan pemeriksaan kembali.',
        );
      }

      // Signer yang sudah selesai tidak boleh ditugaskan kembali.
      if (uniqueSignerIds.some((id) => approvedSignerIds.includes(id))) {
        throw new BadRequestException(
          'Signatory yang sudah menyelesaikan tanda tangan tidak boleh ditugaskan kembali.',
        );
      }

      // REJECTED tidak boleh diaktifkan kembali melalui proses assignment.
      const rejectedSignerIds = uniqueSignerIds.filter(
        (id) => existingByUserId.get(id)?.status === 'REJECTED',
      );

      if (rejectedSignerIds.length > 0) {
        throw new ConflictException(
          'Signatory yang sebelumnya menolak dokumen tidak dapat ditugaskan kembali melalui proses ini.',
        );
      }

      // Lock Signature Profile secara deterministik.
      for (const signerId of sortedSignerIds) {
        await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureProfile"
        WHERE "userId" = ${signerId}::uuid
        FOR UPDATE
      `;
      }

      // Validasi ulang kelayakan seluruh signer.
      const validUsers = await tx.user.findMany({
        where: {
          id: {
            in: uniqueSignerIds,
          },
          isActive: true,
          userRoles: {
            some: {
              role: {
                rolePermissions: {
                  some: {
                    permission: {
                      code: 'signature.execute',
                    },
                  },
                },
              },
            },
          },
          signatureProfile: {
            is: {
              status: 'ACTIVE',
            },
          },
        },
        select: {
          id: true,
          fullName: true,
          signatureProfile: {
            select: {
              id: true,
            },
          },
        },
      });

      if (validUsers.length !== uniqueSignerIds.length) {
        throw new BadRequestException(
          'Satu atau lebih signatory tidak aktif, tidak memiliki permission signature.execute, atau belum memiliki Signature Profile aktif.',
        );
      }

      const validUserById = new Map(validUsers.map((user) => [user.id, user]));

      const activatedSignerIds: string[] = [];
      const reactivatedSignerIds: string[] = [];
      const existingPendingSignerIds: string[] = [];

      // Lock riwayat signer sebelum melakukan reaktivasi.
      for (const signerId of sortedSignerIds) {
        await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureSigner"
        WHERE "signatureRequestId" = ${requestId}::uuid
          AND "signerUserId" = ${signerId}::uuid
        FOR UPDATE
      `;
      }

      // Buat signer baru atau aktifkan kembali record CANCELLED.
      for (const signerId of uniqueSignerIds) {
        const existing = existingByUserId.get(signerId);
        const validUser = validUserById.get(signerId);

        if (!validUser?.signatureProfile) {
          throw new BadRequestException(
            'Signature Profile signatory tidak valid.',
          );
        }

        if (!existing) {
          await tx.signatureSigner.create({
            data: {
              signatureRequestId: requestId,
              signerUserId: signerId,
              signatureProfileId: validUser.signatureProfile.id,
              status: 'PENDING',
            },
          });

          activatedSignerIds.push(signerId);
          continue;
        }

        if (existing.status === 'PENDING') {
          existingPendingSignerIds.push(signerId);
          continue;
        }

        if (existing.status === 'CANCELLED') {
          await tx.signatureSigner.update({
            where: {
              id: existing.id,
            },
            data: {
              status: 'PENDING',
              actedAt: null,
              decisionNote: null,
              signatureProfileId: validUser.signatureProfile.id,
              signatureSnapshotStorageKey: null,
              signatureSnapshotChecksum: null,
            },
          });

          activatedSignerIds.push(signerId);
          reactivatedSignerIds.push(signerId);
          continue;
        }

        throw new ConflictException(
          'Riwayat status signatory berubah. Silakan muat ulang data.',
        );
      }

      if (
        activatedSignerIds.length === 0 &&
        existingPendingSignerIds.length === 0
      ) {
        throw new ConflictException(
          'Tidak ada signatory yang dapat diaktifkan.',
        );
      }

      // Ambil ID record SignatureSigner yang sebenarnya.
      const signerRecords = await tx.signatureSigner.findMany({
        where: {
          signatureRequestId: requestId,
        },
        select: {
          id: true,
          signerUserId: true,
          status: true,
        },
      });

      const signerRecordByUserId = new Map(
        signerRecords.map((signer) => [signer.signerUserId, signer]),
      );

      const approvedSignerRecordIds = signerRecords
        .filter((signer) => signer.status === 'APPROVED')
        .map((signer) => signer.id);

      // Pertahankan placement signer yang sudah APPROVED.
      const approvedPlacements =
        approvedSignerRecordIds.length > 0
          ? await tx.signatureRequestSignerPlacement.findMany({
              where: {
                signatureRequestId: requestId,
                signatureSignerId: {
                  in: approvedSignerRecordIds,
                },
              },
              select: {
                visualOrder: true,
              },
            })
          : [];

      const reservedVisualOrders = new Set(
        approvedPlacements.map((placement) => placement.visualOrder),
      );

      for (const placement of lockedSignerPlacements) {
        if (reservedVisualOrders.has(placement.visualOrder)) {
          throw new BadRequestException(
            `Visual order ${placement.visualOrder} sudah digunakan oleh signer yang telah menyelesaikan tanda tangan.`,
          );
        }
      }

      // Hapus draft placement signer yang belum APPROVED.
      // Placement signer APPROVED tetap dipertahankan.
      await tx.signatureRequestSignerPlacement.deleteMany({
        where: {
          signatureRequestId: requestId,
          ...(approvedSignerRecordIds.length > 0
            ? {
                signatureSignerId: {
                  notIn: approvedSignerRecordIds,
                },
              }
            : {}),
        },
      });

      // Buat ulang placement sesuai konfigurasi terbaru.
      await tx.signatureRequestSignerPlacement.createMany({
        data: lockedSignerPlacements.map((placement) => {
          const signerRecord = signerRecordByUserId.get(placement.signerUserId);

          if (!signerRecord || signerRecord.status !== 'PENDING') {
            throw new BadRequestException(
              `Record signer ${placement.signerUserId} tidak ditemukan atau tidak berstatus PENDING.`,
            );
          }

          const isOverlay = placement.placementMode === 'OVERLAY';

          return {
            signatureRequestId: requestId,
            signatureSignerId: signerRecord.id,
            placementMode: placement.placementMode,
            visualOrder: placement.visualOrder,

            pageIndex: isOverlay ? placement.pageIndex! : null,
            x: isOverlay ? placement.x! : null,
            y: isOverlay ? placement.y! : null,
            width: isOverlay ? placement.width! : null,
            height: isOverlay ? placement.height! : null,
            pageWidth: isOverlay ? placement.pageWidth! : null,
            pageHeight: isOverlay ? placement.pageHeight! : null,
            pageRotation: isOverlay ? placement.pageRotation! : null,
            cropBox: placement.cropBox
              ? (placement.cropBox as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,

            sourceSnapshotChecksum: placement.sourceSnapshotChecksum,
            coordinateVersion: placement.coordinateVersion,
            createdById: userId,
          };
        }),
      });

      // Perbarui status request setelah seluruh signer siap.
      const statusResult = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          status: 'APPROVED_FOR_SIGNATURE',
          reviewedById: userId,
        },
        data: {
          status: 'IN_SIGNATURE',
        },
      });

      if (statusResult.count !== 1) {
        throw new ConflictException(
          'Status pengajuan telah berubah. Silakan muat ulang.',
        );
      }

      // Initialize QR identities dalam transaksi assignment yang sama.
      const qrInitialization =
        await this.signatureSignerQrPlacementService.initializeForRequestInTransaction(
          tx,
          requestId,
          userId,
        );

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_SIGNERS_ASSIGNED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: currentRequest.requestNumber,
          signerUserIds: uniqueSignerIds,
          signerCount: uniqueSignerIds.length,
          newlyAssignedSignerUserIds: activatedSignerIds.filter(
            (id) => !reactivatedSignerIds.includes(id),
          ),
          reactivatedSignerUserIds: reactivatedSignerIds,
          existingPendingSignerUserIds: existingPendingSignerIds,
          preservedApprovedSignerUserIds: approvedSignerIds,
          previousStatus: 'APPROVED_FOR_SIGNATURE',
          newStatus: 'IN_SIGNATURE',
          reason: reason?.trim() || null,
          signerPlacements: signerPlacements.map((placement) => ({
            signerUserId: placement.signerUserId,
            placementMode: placement.placementMode,
            visualOrder: placement.visualOrder,
          })),
        },
      });

      return {
        requestId,
        requestNumber: currentRequest.requestNumber,
        status: 'IN_SIGNATURE' as const,
        activatedSignerIds,
        reactivatedSignerIds,
        existingPendingSignerIds,
        approvedSignerIds,
        qrInitialization,
      };
    });

    // Notifikasi untuk seluruh signer yang aktif setelah assignment.
    const notificationSignerIds = [
      ...new Set([
        ...result.activatedSignerIds,
        ...result.existingPendingSignerIds,
      ]),
    ];

    await Promise.allSettled(
      notificationSignerIds.map((signerId) =>
        this.notificationsService.createNotification({
          recipientId: signerId,
          type: 'SIGNATURE_REQUEST_UPDATED',
          title: 'Tugas tanda tangan baru',
          message: `Kamu ditugaskan untuk menandatangani dokumen ${result.requestNumber}.`,
          data: {
            requestId,
            requestNumber: result.requestNumber,
          },
        }),
      ),
    );

    const updated = await this.prisma.signatureRequest.findUnique({
      where: {
        id: requestId,
      },
      select: {
        id: true,
        requestNumber: true,
        status: true,
        signers: {
          orderBy: {
            createdAt: 'asc',
          },
          select: {
            id: true,
            signerUserId: true,
            status: true,
            actedAt: true,
          },
        },
      },
    });

    return {
      message: 'Signatory berhasil ditetapkan.',
      data: updated,
    };
  }

  async saveSignerPlacements(
    requestId: string,
    userId: string,
    signerPlacements: SignatureSignerPlacementDto[],
    qrPlacement?: SignatureQrPlacementDto,
  ) {
    const [request, currentUser] = await Promise.all([
      this.prisma.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          reviewedById: true,
          normalizedPdfChecksumSha256: true,
          normalizedPdfPageCount: true,
          normalizedPdfPages: true,
          document: { select: { departmentId: true } },
        },
      }),
      this.getSignatureReviewContext(userId),
    ]);
    if (!request)
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');

    const sameDepartment =
      currentUser.departmentId !== null &&
      currentUser.departmentId === request.document.departmentId;
    if (
      request.reviewedById !== userId ||
      (!currentUser.isGlobalReviewer && !sameDepartment)
    ) {
      throw new ForbiddenException(
        'Kamu tidak memiliki akses untuk mengatur placement pengajuan ini.',
      );
    }
    if (request.status !== 'IN_SIGNATURE') {
      throw new ConflictException(
        'Placement hanya dapat diubah selama proses tanda tangan belum dimulai finalisasi.',
      );
    }
    if (!request.normalizedPdfChecksumSha256) {
      throw new ConflictException(
        'Normalized PDF belum tersedia untuk workspace.',
      );
    }
    const pages = readNormalizedPlacementPages(
      request.normalizedPdfPages,
      request.normalizedPdfPageCount,
    );
    if (!Array.isArray(signerPlacements) || !signerPlacements.length) {
      throw new BadRequestException('Placement signer wajib diisi.');
    }
    const pendingPlacements = canonicalizeSignerPlacements(
      signerPlacements,
      request.normalizedPdfChecksumSha256,
      pages,
    );
    const canonicalQrPlacement = qrPlacement
      ? canonicalizeQrPlacement(
          qrPlacement,
          request.normalizedPdfChecksumSha256,
          pages,
        )
      : null;

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "SignatureRequest" WHERE id = ${requestId}::uuid FOR UPDATE
      `;
      const current = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          reviewedById: true,
          normalizedPdfChecksumSha256: true,
          normalizedPdfPageCount: true,
          normalizedPdfPages: true,
          document: { select: { departmentId: true } },
          signers: {
            select: { id: true, signerUserId: true, status: true },
          },
        },
      });
      if (
        !current ||
        current.status !== 'IN_SIGNATURE' ||
        current.reviewedById !== userId ||
        current.normalizedPdfChecksumSha256 !==
          request.normalizedPdfChecksumSha256
      ) {
        throw new ConflictException(
          'Request atau normalized PDF berubah. Muat ulang workspace.',
        );
      }
      const stillSameDepartment =
        currentUser.departmentId !== null &&
        currentUser.departmentId === current.document.departmentId;
      if (!currentUser.isGlobalReviewer && !stillSameDepartment) {
        throw new ForbiddenException(
          'Kamu tidak memiliki akses untuk mengatur placement pengajuan ini.',
        );
      }

      const pendingSigners = current.signers.filter(
        (signer) => signer.status === 'PENDING',
      );
      const approvedSigners = current.signers.filter(
        (signer) => signer.status === 'APPROVED',
      );
      const pendingIds = new Set(
        pendingSigners.map((signer) => signer.signerUserId),
      );
      if (
        !pendingIds.size ||
        pendingPlacements.length !== pendingIds.size ||
        pendingPlacements.some(
          (placement) => !pendingIds.has(placement.signerUserId),
        )
      ) {
        throw new ConflictException(
          'Daftar placement harus mencakup setiap signer PENDING dan tidak boleh mengubah signer yang sudah APPROVED.',
        );
      }

      const approvedRecords = approvedSigners.length
        ? await tx.signatureRequestSignerPlacement.findMany({
            where: {
              signatureRequestId: requestId,
              signatureSignerId: {
                in: approvedSigners.map((signer) => signer.id),
              },
            },
            select: {
              visualOrder: true,
              placementMode: true,
              pageIndex: true,
              x: true,
              y: true,
              width: true,
              height: true,
              pageWidth: true,
              pageHeight: true,
              pageRotation: true,
              cropBox: true,
              sourceSnapshotChecksum: true,
              coordinateVersion: true,
              signatureSigner: { select: { signerUserId: true } },
            },
          })
        : [];
      if (approvedRecords.length !== approvedSigners.length) {
        throw new ConflictException(
          'Placement signer APPROVED tidak lengkap; konfigurasi tidak aman untuk diubah.',
        );
      }
      const lockedPages = readNormalizedPlacementPages(
        current.normalizedPdfPages,
        current.normalizedPdfPageCount,
      );
      if (!current.normalizedPdfChecksumSha256) {
        throw new ConflictException('Normalized PDF belum tersedia.');
      }
      const preservedApproved = canonicalizeSignerPlacements(
        approvedRecords.map((record) => ({
          signerUserId: record.signatureSigner.signerUserId,
          placementMode: record.placementMode,
          visualOrder: record.visualOrder,
          sourceSnapshotChecksum: record.sourceSnapshotChecksum,
          coordinateVersion: record.coordinateVersion,
          pageIndex: record.pageIndex ?? undefined,
          x: record.x === null ? undefined : Number(record.x),
          y: record.y === null ? undefined : Number(record.y),
          width: record.width === null ? undefined : Number(record.width),
          height: record.height === null ? undefined : Number(record.height),
          pageWidth:
            record.pageWidth === null ? undefined : Number(record.pageWidth),
          pageHeight:
            record.pageHeight === null ? undefined : Number(record.pageHeight),
          pageRotation: record.pageRotation ?? undefined,
          cropBox: record.cropBox as Record<string, unknown> | undefined,
        })),
        current.normalizedPdfChecksumSha256,
        lockedPages,
      );
      const allVisualOrders = [...preservedApproved, ...pendingPlacements].map(
        (item) => item.visualOrder,
      );
      if (new Set(allVisualOrders).size !== allVisualOrders.length) {
        throw new BadRequestException(
          'Visual order harus unik di antara semua signer.',
        );
      }

      const signerRecordByUserId = new Map(
        pendingSigners.map((signer) => [signer.signerUserId, signer]),
      );
      await tx.signatureRequestSignerPlacement.deleteMany({
        where: {
          signatureRequestId: requestId,
          signatureSignerId: { in: pendingSigners.map((signer) => signer.id) },
        },
      });
      await tx.signatureRequestSignerPlacement.createMany({
        data: pendingPlacements.map((placement) => {
          const signer = signerRecordByUserId.get(placement.signerUserId)!;
          const overlay = placement.placementMode === 'OVERLAY';
          return {
            signatureRequestId: requestId,
            signatureSignerId: signer.id,
            placementMode: placement.placementMode,
            visualOrder: placement.visualOrder,
            pageIndex: overlay ? placement.pageIndex : null,
            x: overlay ? placement.x : null,
            y: overlay ? placement.y : null,
            width: overlay ? placement.width : null,
            height: overlay ? placement.height : null,
            pageWidth: overlay ? placement.pageWidth : null,
            pageHeight: overlay ? placement.pageHeight : null,
            pageRotation: overlay ? placement.pageRotation : null,
            cropBox: overlay
              ? (placement.cropBox as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
            sourceSnapshotChecksum: placement.sourceSnapshotChecksum,
            coordinateVersion: placement.coordinateVersion,
            createdById: userId,
          };
        }),
      });

      // Omitted payload means this signer-placement-only update must leave any
      // existing legacy PDF QR configuration untouched.
      if (canonicalQrPlacement) {
        const qr = canonicalQrPlacement;
        const manual = qr.placementMode === 'MANUAL';
        await tx.signatureRequestQrPlacement.upsert({
          where: { signatureRequestId: requestId },
          create: {
            signatureRequestId: requestId,
            placementMode: qr.placementMode,
            pageIndex: manual ? qr.pageIndex : null,
            x: manual ? qr.x : null,
            y: manual ? qr.y : null,
            width: manual ? qr.width : null,
            height: manual ? qr.height : null,
            pageWidth: manual ? qr.pageWidth : null,
            pageHeight: manual ? qr.pageHeight : null,
            pageRotation: manual ? qr.pageRotation : null,
            cropBox: manual
              ? (qr.cropBox as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
            sourceSnapshotChecksum: qr.sourceSnapshotChecksum,
            coordinateVersion: qr.coordinateVersion,
            createdById: userId,
          },
          update: {
            placementMode: qr.placementMode,
            pageIndex: manual ? qr.pageIndex : null,
            x: manual ? qr.x : null,
            y: manual ? qr.y : null,
            width: manual ? qr.width : null,
            height: manual ? qr.height : null,
            pageWidth: manual ? qr.pageWidth : null,
            pageHeight: manual ? qr.pageHeight : null,
            pageRotation: manual ? qr.pageRotation : null,
            cropBox: manual
              ? (qr.cropBox as unknown as Prisma.InputJsonValue)
              : Prisma.JsonNull,
            sourceSnapshotChecksum: qr.sourceSnapshotChecksum,
            coordinateVersion: qr.coordinateVersion,
            createdById: userId,
          },
        });
      }
      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_PLACEMENTS_UPDATED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: current.requestNumber,
          normalizedPdfChecksumSha256: current.normalizedPdfChecksumSha256,
          signerPlacements: pendingPlacements.map(
            ({ signerUserId, placementMode, visualOrder }) => ({
              signerUserId,
              placementMode,
              visualOrder,
            }),
          ),
          preservedApprovedSignerIds: approvedSigners.map(
            (signer) => signer.signerUserId,
          ),
          ...(canonicalQrPlacement
            ? { qrPlacementMode: canonicalQrPlacement.placementMode }
            : {}),
        },
      });
      return {
        message: 'Placement tanda tangan berhasil disimpan.',
        data: { requestId, status: current.status },
      };
    });
  }

  async updateSigners(
    requestId: string,
    userId: string,
    signerUserIds: string[],
    reason: string,
  ) {
    const normalizedReason = reason?.trim();

    if (!normalizedReason || normalizedReason.length < 10) {
      throw new BadRequestException(
        'Alasan perubahan penandatangan minimal 10 karakter.',
      );
    }

    if (!Array.isArray(signerUserIds) || signerUserIds.length === 0) {
      throw new BadRequestException(
        'Minimal satu penandatangan aktif harus ditetapkan.',
      );
    }

    const uniqueSignerIds = [...new Set(signerUserIds)];

    if (uniqueSignerIds.length !== signerUserIds.length) {
      throw new BadRequestException('Terdapat penandatangan duplikat.');
    }

    const currentUser = await this.getSignatureReviewContext(userId);

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureRequest"
        WHERE id = ${requestId}::uuid
        FOR UPDATE
      `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          requesterId: true,
          reviewedById: true,
          document: {
            select: {
              departmentId: true,
            },
          },
          proposedSigners: {
            select: {
              signerUserId: true,
            },
          },
          signers: {
            select: {
              id: true,
              signerUserId: true,
              status: true,
              signer: {
                select: {
                  fullName: true,
                },
              },
            },
          },
        },
      });

      if (!request) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      const isSameDepartment =
        currentUser.departmentId !== null &&
        currentUser.departmentId === request.document.departmentId;

      if (
        (!currentUser.isGlobalReviewer && !isSameDepartment) ||
        request.reviewedById !== userId
      ) {
        throw new ForbiddenException(
          'Kamu tidak memiliki akses untuk mengubah penandatangan pengajuan ini.',
        );
      }

      if (request.status !== 'IN_SIGNATURE') {
        throw new ConflictException(
          'Perubahan penandatangan hanya dapat dilakukan saat proses tanda tangan berlangsung.',
        );
      }

      const approvedSigners = request.signers.filter(
        (signer) => signer.status === 'APPROVED',
      );

      const pendingSigners = request.signers.filter(
        (signer) => signer.status === 'PENDING',
      );

      const approvedIds = new Set(
        approvedSigners.map((signer) => signer.signerUserId),
      );

      if (approvedSigners.length + uniqueSignerIds.length > 10) {
        throw new BadRequestException(
          'Maksimal 10 signatory untuk satu pengajuan tanda tangan.',
        );
      }

      if (uniqueSignerIds.some((id) => approvedIds.has(id))) {
        throw new BadRequestException(
          'Penandatangan yang sudah menyelesaikan tanda tangan tidak boleh dimasukkan kembali ke daftar perubahan.',
        );
      }

      const pendingIds = new Set(
        pendingSigners.map((signer) => signer.signerUserId),
      );

      const desiredIds = new Set(uniqueSignerIds);

      const addedIds = uniqueSignerIds.filter((id) => !pendingIds.has(id));

      const removedSigners = pendingSigners.filter(
        (signer) => !desiredIds.has(signer.signerUserId),
      );

      if (addedIds.length === 0 && removedSigners.length === 0) {
        throw new BadRequestException(
          'Tidak ada perubahan pada daftar penandatangan.',
        );
      }

      // Lock signature profiles to prevent concurrent profile changes.
      for (const signerId of [...uniqueSignerIds].sort()) {
        await tx.$queryRaw<{ id: string }[]>`
          SELECT id
          FROM "SignatureProfile"
          WHERE "userId" = ${signerId}::uuid
          FOR UPDATE
        `;
      }

      const validUsers = await tx.user.findMany({
        where: {
          id: { in: addedIds },
          isActive: true,
          userRoles: {
            some: {
              role: {
                rolePermissions: {
                  some: {
                    permission: {
                      code: 'signature.execute',
                    },
                  },
                },
              },
            },
          },
          signatureProfile: {
            is: {
              status: 'ACTIVE',
            },
          },
        },
        select: {
          id: true,
          fullName: true,
          signatureProfile: {
            select: {
              id: true,
            },
          },
        },
      });

      if (validUsers.length !== addedIds.length) {
        throw new BadRequestException(
          'Penandatangan baru harus aktif, memiliki permission signature.execute, dan mempunyai Signature Profile aktif.',
        );
      }

      // Lock historical signer rows before reactivating cancelled tasks.
      for (const signerId of [...addedIds].sort()) {
        await tx.$queryRaw<{ id: string }[]>`
          SELECT id
          FROM "SignatureSigner"
          WHERE "signatureRequestId" = ${requestId}::uuid
            AND "signerUserId" = ${signerId}::uuid
          FOR UPDATE
        `;
      }

      const historicalRows = addedIds.length
        ? await tx.signatureSigner.findMany({
            where: {
              signatureRequestId: requestId,
              signerUserId: { in: addedIds },
            },
            select: {
              id: true,
              signerUserId: true,
              status: true,
            },
          })
        : [];

      const allSignerOrders = await tx.signatureSigner.findMany({
        where: {
          signatureRequestId: requestId,
        },
        select: {
          stepOrder: true,
        },
      });

      let nextStepOrder =
        Math.max(0, ...allSignerOrders.map((item) => item.stepOrder ?? 0)) + 1;

      const historicalByUserId = new Map(
        historicalRows.map((row) => [row.signerUserId, row]),
      );

      const beforeData = {
        approvedSigners: approvedSigners.map((signer) => ({
          userId: signer.signerUserId,
          name: signer.signer.fullName,
        })),
        pendingSigners: pendingSigners.map((signer) => ({
          userId: signer.signerUserId,
          name: signer.signer.fullName,
        })),
      };

      // Cancel removed pending tasks. Approved tasks remain untouched.
      if (removedSigners.length > 0) {
        await tx.signatureSigner.updateMany({
          where: {
            signatureRequestId: requestId,
            signerUserId: {
              in: removedSigners.map((signer) => signer.signerUserId),
            },
            status: 'PENDING',
          },
          data: {
            status: 'CANCELLED',
            actedAt: new Date(),
            decisionNote: normalizedReason,
          },
        });
      }

      // Add new tasks or reactivate an earlier cancelled task.
      for (const signerId of addedIds) {
        const historical = historicalByUserId.get(signerId);
        const validUser = validUsers.find((item) => item.id === signerId);

        if (!validUser?.signatureProfile) {
          throw new BadRequestException(
            'Signature Profile signatory tidak valid.',
          );
        }

        if (historical) {
          if (historical.status !== 'CANCELLED') {
            throw new ConflictException(
              'Status penandatangan berubah. Silakan muat ulang data.',
            );
          }

          await tx.signatureSigner.update({
            where: { id: historical.id },
            data: {
              status: 'PENDING',
              actedAt: null,
              decisionNote: null,
              signatureProfileId: validUser.signatureProfile.id,
              signatureSnapshotStorageKey: null,
              signatureSnapshotChecksum: null,
              stepOrder: nextStepOrder++,
            },
          });
        } else {
          await tx.signatureSigner.create({
            data: {
              signatureRequestId: requestId,
              signerUserId: signerId,
              signatureProfileId: validUser.signatureProfile.id,
              status: 'PENDING',
              stepOrder: nextStepOrder++,
            },
          });
        }
      }

      const addedUsers = validUsers.filter((user) =>
        addedIds.includes(user.id),
      );

      const afterData = {
        approvedSigners: beforeData.approvedSigners,
        pendingSigners: uniqueSignerIds.map((id) => {
          const existing = pendingSigners.find(
            (signer) => signer.signerUserId === id,
          );

          const added = addedUsers.find((user) => user.id === id);

          return {
            userId: id,
            name: existing?.signer.fullName ?? added?.fullName ?? null,
          };
        }),
      };

      const correctionLogs = [];

      if (addedIds.length > 0) {
        correctionLogs.push({
          correctionType: 'SIGNER_ADDED' as const,
          reason: normalizedReason,
          beforeData,
          afterData,
        });
      }

      if (removedSigners.length > 0) {
        correctionLogs.push({
          correctionType: 'SIGNER_REMOVED' as const,
          reason: normalizedReason,
          beforeData,
          afterData,
        });
      }

      await tx.signatureCorrectionLog.createMany({
        data: correctionLogs.map((log) => ({
          signatureRequestId: requestId,
          actorUserId: userId,
          ...log,
        })),
      });

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_SIGNERS_UPDATED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          reason: normalizedReason,
          addedSignerUserIds: addedIds,
          removedSignerUserIds: removedSigners.map(
            (signer) => signer.signerUserId,
          ),
          preservedApprovedSignerUserIds: [...approvedIds],
        },
      });

      return {
        requestId,
        requestNumber: request.requestNumber,
        status: request.status,
        addedIds,
        removedIds: removedSigners.map((signer) => signer.signerUserId),
        requesterId: request.requesterId,
        pendingSignerUserIds: uniqueSignerIds,
        approvedSignerUserIds: [...approvedIds],
      };
    });

    const notificationJobs = [
      ...result.addedIds.map((recipientId) =>
        this.notificationsService.createNotification({
          recipientId,
          type: 'SIGNATURE_REQUEST_UPDATED',
          title: 'Tugas tanda tangan diperbarui',
          message: `Kamu ditugaskan untuk menandatangani dokumen ${result.requestNumber}.`,
          data: {
            requestId,
            requestNumber: result.requestNumber,
          },
        }),
      ),
      ...result.removedIds.map((recipientId) =>
        this.notificationsService.createNotification({
          recipientId,
          type: 'SIGNATURE_REQUEST_CANCELLED',
          title: 'Tugas tanda tangan dibatalkan',
          message: `Tugas tanda tangan untuk pengajuan ${result.requestNumber} telah dibatalkan karena perubahan penandatangan.`,
          data: {
            requestId,
            requestNumber: result.requestNumber,
          },
        }),
      ),
      this.notificationsService.createNotification({
        recipientId: result.requesterId,
        type: 'SIGNATURE_REQUEST_UPDATED',
        title: 'Penandatangan diperbarui',
        message: `Daftar penandatangan pengajuan ${result.requestNumber} telah diperbarui oleh Document Control.`,
        data: {
          requestId,
          requestNumber: result.requestNumber,
        },
      }),
    ];

    await Promise.allSettled(notificationJobs);

    const updated = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requestNumber: true,
        status: true,
        signers: {
          select: {
            id: true,
            signerUserId: true,
            status: true,
            actedAt: true,
          },
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    return {
      message: 'Daftar penandatangan berhasil diperbarui.',
      data: updated,
    };
  }

  async cancelApproval(requestId: string, userId: string, reason: string) {
    const normalizedReason = reason?.trim();

    if (!normalizedReason || normalizedReason.length < 10) {
      throw new BadRequestException(
        'Alasan pembatalan persetujuan minimal 10 karakter.',
      );
    }

    const currentUser = await this.getSignatureReviewContext(userId);

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          requesterId: true,
          reviewedById: true,
          document: {
            select: { departmentId: true },
          },
          signers: {
            select: {
              id: true,
              signerUserId: true,
              status: true,
              signer: {
                select: { fullName: true },
              },
            },
          },
        },
      });

      if (!request) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      const isSameDepartment =
        currentUser.departmentId !== null &&
        currentUser.departmentId === request.document.departmentId;

      if (
        (!currentUser.isGlobalReviewer && !isSameDepartment) ||
        request.reviewedById !== userId
      ) {
        throw new ForbiddenException(
          'Kamu tidak memiliki akses untuk membatalkan persetujuan ini.',
        );
      }

      if (request.status !== 'IN_SIGNATURE') {
        throw new ConflictException(
          'Hanya pengajuan yang sedang dalam proses tanda tangan yang dapat dibatalkan persetujuannya.',
        );
      }

      const pendingSigners = request.signers.filter(
        (signer) => signer.status === 'PENDING',
      );

      const approvedSigners = request.signers.filter(
        (signer) => signer.status === 'APPROVED',
      );

      if (pendingSigners.length === 0) {
        throw new ConflictException(
          'Tidak ada tugas tanda tangan yang masih menunggu. Persetujuan tidak dapat dibatalkan melalui proses ini.',
        );
      }

      const now = new Date();

      const updatedRequest = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          status: 'IN_SIGNATURE',
          reviewedById: userId,
        },
        data: {
          status: 'UNDER_REVIEW',
          reviewNote: normalizedReason,
        },
      });

      if (updatedRequest.count !== 1) {
        throw new ConflictException(
          'Status pengajuan sudah berubah. Silakan muat ulang.',
        );
      }

      await tx.signatureSigner.updateMany({
        where: {
          signatureRequestId: requestId,
          status: 'PENDING',
        },
        data: {
          status: 'CANCELLED',
          actedAt: now,
          decisionNote: normalizedReason,
        },
      });

      await tx.signatureCorrectionLog.create({
        data: {
          signatureRequestId: requestId,
          actorUserId: userId,
          correctionType: 'RESTARTED',
          reason: normalizedReason,
          beforeData: {
            status: 'IN_SIGNATURE',
            pendingSigners: pendingSigners.map((signer) => ({
              userId: signer.signerUserId,
              name: signer.signer.fullName,
            })),
            approvedSigners: approvedSigners.map((signer) => ({
              userId: signer.signerUserId,
              name: signer.signer.fullName,
            })),
          },
          afterData: {
            status: 'UNDER_REVIEW',
            cancelledSignerUserIds: pendingSigners.map(
              (signer) => signer.signerUserId,
            ),
            preservedApprovedSignerUserIds: approvedSigners.map(
              (signer) => signer.signerUserId,
            ),
          },
        },
      });

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_APPROVAL_CANCELLED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          reason: normalizedReason,
          previousStatus: 'IN_SIGNATURE',
          newStatus: 'UNDER_REVIEW',
          cancelledSignerUserIds: pendingSigners.map(
            (signer) => signer.signerUserId,
          ),
          preservedApprovedSignerUserIds: approvedSigners.map(
            (signer) => signer.signerUserId,
          ),
        },
      });

      return {
        requestId,
        requestNumber: request.requestNumber,
        requesterId: request.requesterId,
        status: 'UNDER_REVIEW' as const,
        cancelledSignerUserIds: pendingSigners.map(
          (signer) => signer.signerUserId,
        ),
      };
    });

    const notificationJobs = [
      this.notificationsService.createNotification({
        recipientId: result.requesterId,
        type: 'SIGNATURE_REQUEST_UPDATED',
        title: 'Persetujuan tanda tangan dibatalkan',
        message: `Pengajuan ${result.requestNumber} dikembalikan ke Document Control untuk verifikasi ulang.`,
        data: {
          requestId,
          requestNumber: result.requestNumber,
          reason: normalizedReason,
        },
      }),

      ...result.cancelledSignerUserIds.map((recipientId) =>
        this.notificationsService.createNotification({
          recipientId,
          type: 'SIGNATURE_REQUEST_CANCELLED',
          title: 'Tugas tanda tangan dibatalkan',
          message: `Tugas tanda tangan untuk pengajuan ${result.requestNumber} dibatalkan karena persetujuan sedang diverifikasi ulang.`,
          data: {
            requestId,
            requestNumber: result.requestNumber,
            reason: normalizedReason,
          },
        }),
      ),
    ];

    await Promise.allSettled(notificationJobs);

    return {
      message:
        'Persetujuan berhasil dibatalkan dan pengajuan dikembalikan ke Document Control.',
      data: result,
    };
  }

  async cancelRequest(requestId: string, userId: string, reason: string) {
    const normalizedReason = reason?.trim();

    if (!normalizedReason || normalizedReason.length < 10) {
      throw new BadRequestException('Alasan pembatalan minimal 10 karakter.');
    }

    const currentUser = await this.getSignatureReviewContext(userId);
    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureRequest"
        WHERE id = ${requestId}::uuid
        FOR UPDATE
      `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          reviewedById: true,
          status: true,
          document: { select: { departmentId: true } },
          signers: {
            select: {
              signerUserId: true,
              status: true,
            },
          },
        },
      });

      if (!request) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      const isSameDepartment =
        currentUser.departmentId !== null &&
        currentUser.departmentId === request.document.departmentId;

      if (
        (!currentUser.isGlobalReviewer && !isSameDepartment) ||
        request.reviewedById !== userId
      ) {
        throw new ForbiddenException(
          'Hanya reviewer Document Control yang ditugaskan yang dapat membatalkan pengajuan ini.',
        );
      }

      if (
        !['UNDER_REVIEW', 'APPROVED_FOR_SIGNATURE', 'IN_SIGNATURE'].includes(
          request.status,
        )
      ) {
        throw new ConflictException(
          'Pengajuan tidak berada pada status yang dapat dibatalkan.',
        );
      }

      const updatedRequest = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          reviewedById: userId,
          status: request.status,
        },
        data: {
          status: 'CANCELLED',
          cancelledAt: now,
        },
      });

      if (updatedRequest.count !== 1) {
        throw new ConflictException(
          'Status pengajuan sudah berubah. Silakan muat ulang.',
        );
      }

      const activeSignerIds = request.signers
        .filter((signer) => signer.status === 'PENDING')
        .map((signer) => signer.signerUserId);

      if (activeSignerIds.length > 0) {
        await tx.signatureSigner.updateMany({
          where: {
            signatureRequestId: requestId,
            status: 'PENDING',
          },
          data: {
            status: 'CANCELLED',
            actedAt: now,
            decisionNote: normalizedReason,
          },
        });
      }

      const preservedApprovedSignerIds = request.signers
        .filter((signer) => signer.status === 'APPROVED')
        .map((signer) => signer.signerUserId);

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_REQUEST_CANCELLED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          reason: normalizedReason,
          previousStatus: request.status,
          newStatus: 'CANCELLED',
          cancelledSignerUserIds: activeSignerIds,
          preservedApprovedSignerUserIds: preservedApprovedSignerIds,
        },
      });

      return {
        requestId,
        requestNumber: request.requestNumber,
        requesterId: request.requesterId,
        status: 'CANCELLED' as const,
        cancelledAt: now,
      };
    });

    await Promise.allSettled([
      this.notificationsService.createNotification({
        recipientId: result.requesterId,
        type: 'SIGNATURE_REQUEST_CANCELLED',
        title: 'Pengajuan tanda tangan dibatalkan',
        message: `Pengajuan ${result.requestNumber} dibatalkan oleh Document Control. Alasan: ${normalizedReason}`,
        data: {
          requestId,
          requestNumber: result.requestNumber,
          status: result.status,
          reason: normalizedReason,
        },
      }),
    ]);

    return {
      message: 'Pengajuan tanda tangan berhasil dibatalkan.',
      data: result,
    };
  }

  async approveManagementReview(
    requestId: string,
    userId: string,
    note?: string,
    auditContext: AuditContext = {},
  ) {
    const normalizedNote = note?.trim() || null;
    const now = new Date();

    const initialRequest = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        status: true,
        managementReviewerId: true,
        managementReviewStatus: true,
        reviewedById: true,
        documentVersion: {
          select: { originalFileName: true, mimeType: true },
        },
      },
    });
    if (!initialRequest) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }
    if (initialRequest.managementReviewerId !== userId) {
      throw new ForbiddenException(
        'Pengajuan ini tidak ditugaskan kepada kamu.',
      );
    }
    if (
      initialRequest.status !== 'PENDING_MANAGEMENT_REVIEW' ||
      initialRequest.managementReviewStatus !== 'PENDING'
    ) {
      throw new ConflictException(
        'Pengajuan sudah diproses atau tidak menunggu review Management.',
      );
    }

    const isDocxWorkflow =
      initialRequest.documentVersion.originalFileName
        .toLowerCase()
        .endsWith('.docx') ||
      initialRequest.documentVersion.mimeType
        .toLowerCase()
        .includes('wordprocessingml.document');

    // Siapkan Working Copy sebelum transisi agar approval tetap atomik dari
    // sisi workflow: jika inisialisasi gagal, request belum masuk IN_SIGNATURE.
    if (isDocxWorkflow) {
      if (!initialRequest.reviewedById) {
        throw new ConflictException(
          'Document Control reviewer tidak tersedia untuk menyiapkan Working Copy.',
        );
      }
      await this.signingWorkingCopyService.initializeFromSourceVersion({
        signatureRequestId: requestId,
        actorUserId: initialRequest.reviewedById,
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          status: true,
          reviewedById: true,
          managementReviewerId: true,
          managementReviewStatus: true,
          signers: {
            where: { status: { in: ['PENDING', 'APPROVED'] } },
            select: {
              id: true,
              signerUserId: true,
              status: true,
              stepOrder: true,
            },
            orderBy: { stepOrder: 'asc' },
          },
        },
      });

      if (!request) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      if (request.managementReviewerId !== userId) {
        throw new ForbiddenException(
          'Pengajuan ini tidak ditugaskan kepada kamu.',
        );
      }

      if (
        request.status !== 'PENDING_MANAGEMENT_REVIEW' ||
        request.managementReviewStatus !== 'PENDING'
      ) {
        throw new ConflictException(
          'Pengajuan sudah diproses atau tidak menunggu review Management.',
        );
      }

      const updated = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          managementReviewerId: userId,
          status: 'PENDING_MANAGEMENT_REVIEW',
          managementReviewStatus: 'PENDING',
        },
        data: {
          status: isDocxWorkflow ? 'IN_SIGNATURE' : 'APPROVED_FOR_SIGNATURE',
          managementReviewStatus: 'APPROVED',
          managementReviewedAt: now,
          managementReviewNote: normalizedNote,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException(
          'Keputusan Management gagal disimpan. Muat ulang data.',
        );
      }

      if (isDocxWorkflow) {
        if (!request.reviewedById || request.signers.length === 0) {
          throw new ConflictException(
            'Signer atau Document Control reviewer belum lengkap untuk memulai Signing Working Copy.',
          );
        }
        await this.signatureSignerQrPlacementService.initializeForRequestInTransaction(
          tx,
          requestId,
          request.reviewedById,
        );
      }

      const nextStatus = isDocxWorkflow
        ? ('IN_SIGNATURE' as const)
        : ('APPROVED_FOR_SIGNATURE' as const);

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_MANAGEMENT_REVIEW_APPROVED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          previousStatus: 'PENDING_MANAGEMENT_REVIEW',
          newStatus: nextStatus,
          managementReviewStatus: 'APPROVED',
          note: normalizedNote,
        },
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });

      return {
        id: request.id,
        requestNumber: request.requestNumber,
        requesterId: request.requesterId,
        reviewedById: request.reviewedById,
        status: nextStatus,
        managementReviewStatus: 'APPROVED' as const,
        managementReviewedAt: now,
        managementReviewNote: normalizedNote,
      };
    });

    const approveDcIds = await this.resolveAssignedDcOrFallbackIds(
      result.reviewedById,
    );
    const approveRecipientIds = await this.resolveActiveRecipientIds([
      result.requesterId,
      ...approveDcIds,
    ]);

    await this.notificationsService.createNotificationsMany(
      approveRecipientIds.map((recipientId) => {
        const isDc = approveDcIds.includes(recipientId);
        return {
          recipientId,
          type: 'SIGNATURE_REQUEST_DECISION',
          title: 'Pengajuan disetujui Management',
          message: isDocxWorkflow
            ? isDc
              ? `Pengajuan ${result.requestNumber} disetujui Management dan siap diproses pada Signing Working Copy.`
              : `Pengajuan ${result.requestNumber} disetujui Management dan siap dikerjakan pada Signing Working Copy.`
            : isDc
              ? `Pengajuan ${result.requestNumber} disetujui Management dan siap dilanjutkan ke penempatan tanda tangan.`
              : `Pengajuan ${result.requestNumber} telah disetujui Management dan akan dilanjutkan ke persiapan tanda tangan.`,
          data: {
            requestId,
            requestNumber: result.requestNumber,
            status: result.status,
            managementReviewStatus: result.managementReviewStatus,
            targetMenu: 'signature-management',
          },
          idempotencyKey: `sig:${requestId}:mgmt-approved:${recipientId}`,
        };
      }),
    );

    return {
      message: isDocxWorkflow
        ? 'Pengajuan disetujui Management dan masuk ke proses Signing Working Copy.'
        : 'Pengajuan disetujui oleh Management dan siap dilanjutkan ke persiapan tanda tangan.',
      data: result,
    };
  }

  async requestManagementCorrection(
    requestId: string,
    userId: string,
    reason: string,
    auditContext: AuditContext = {},
  ) {
    const normalizedReason = reason?.trim();
    if (!normalizedReason) {
      throw new BadRequestException(
        'Alasan pengembalian untuk perbaikan wajib diisi.',
      );
    }

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "SignatureRequest" WHERE id = ${requestId}::uuid FOR UPDATE
      `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          reviewedById: true,
          status: true,
          managementReviewerId: true,
          managementReviewStatus: true,
        },
      });
      if (!request) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }
      if (request.managementReviewerId !== userId) {
        throw new ForbiddenException(
          'Pengajuan ini tidak ditugaskan kepada kamu.',
        );
      }
      if (
        request.status !== 'PENDING_MANAGEMENT_REVIEW' ||
        request.managementReviewStatus !== 'PENDING'
      ) {
        throw new ConflictException(
          'Pengajuan sudah diproses atau tidak menunggu review Management.',
        );
      }

      const updated = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          managementReviewerId: userId,
          status: 'PENDING_MANAGEMENT_REVIEW',
          managementReviewStatus: 'PENDING',
        },
        data: {
          status: 'NEEDS_CORRECTION',
          managementReviewStatus: 'REQUEST_CORRECTION',
          managementReviewedAt: now,
          managementReviewNote: normalizedReason,
          reviewNote: normalizedReason,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Keputusan koreksi Management gagal disimpan. Muat ulang data.',
        );
      }

      await tx.signatureCorrectionLog.create({
        data: {
          signatureRequestId: requestId,
          actorUserId: userId,
          correctionType: 'MANAGEMENT_CORRECTION_REQUESTED',
          reason: normalizedReason,
          beforeData: {
            status: request.status,
            managementReviewStatus: request.managementReviewStatus,
          },
          afterData: {
            status: 'NEEDS_CORRECTION',
            managementReviewStatus: 'REQUEST_CORRECTION',
            managementReviewNote: normalizedReason,
          },
        },
      });

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_MANAGEMENT_REVIEW_CORRECTION_REQUESTED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          previousStatus: 'PENDING_MANAGEMENT_REVIEW',
          newStatus: 'NEEDS_CORRECTION',
          managementReviewStatus: 'REQUEST_CORRECTION',
          reason: normalizedReason,
        },
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });

      return {
        id: request.id,
        requestNumber: request.requestNumber,
        requesterId: request.requesterId,
        reviewedById: request.reviewedById,
        status: 'NEEDS_CORRECTION' as const,
        managementReviewStatus: 'REQUEST_CORRECTION' as const,
        managementReviewedAt: now,
        managementReviewNote: normalizedReason,
      };
    });

    const correctionDcIds = await this.resolveAssignedDcOrFallbackIds(
      result.reviewedById,
    );
    const correctionRecipientIds = await this.resolveActiveRecipientIds([
      result.requesterId,
      ...correctionDcIds,
    ]);

    await this.notificationsService.createNotificationsMany(
      correctionRecipientIds.map((recipientId) => ({
        recipientId,
        type: 'SIGNATURE_REQUEST_RETURNED',
        title: 'Pengajuan perlu diperbaiki',
        message: `Pengajuan ${result.requestNumber} dikembalikan Management untuk diperbaiki. Alasan: ${normalizedReason}`,
        data: {
          requestId,
          requestNumber: result.requestNumber,
          status: result.status,
          reason: normalizedReason,
          targetMenu: 'signature-management',
        },
        idempotencyKey: `sig:${requestId}:mgmt-correction:${recipientId}`,
      })),
    );

    return {
      message: 'Pengajuan dikembalikan kepada pemohon untuk diperbaiki.',
      data: result,
    };
  }

  async rejectManagementReview(
    requestId: string,
    userId: string,
    reason: string,
    auditContext: AuditContext = {},
  ) {
    const normalizedReason = reason?.trim();

    if (!normalizedReason) {
      throw new BadRequestException('Alasan penolakan Management wajib diisi.');
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          reviewedById: true,
          status: true,
          managementReviewerId: true,
          managementReviewStatus: true,
        },
      });

      if (!request) {
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      }

      if (request.managementReviewerId !== userId) {
        throw new ForbiddenException(
          'Pengajuan ini tidak ditugaskan kepada kamu.',
        );
      }

      if (
        request.status !== 'PENDING_MANAGEMENT_REVIEW' ||
        request.managementReviewStatus !== 'PENDING'
      ) {
        throw new ConflictException(
          'Pengajuan sudah diproses atau tidak menunggu review Management.',
        );
      }

      const updated = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          managementReviewerId: userId,
          status: 'PENDING_MANAGEMENT_REVIEW',
          managementReviewStatus: 'PENDING',
        },
        data: {
          status: 'REJECTED',
          managementReviewStatus: 'REJECTED',
          managementReviewedAt: now,
          managementReviewNote: normalizedReason,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException(
          'Keputusan Management gagal disimpan. Muat ulang data.',
        );
      }

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_MANAGEMENT_REVIEW_REJECTED',
        entityType: 'SIGNATURE_REQUEST',
        entityId: requestId,
        metadata: {
          requestNumber: request.requestNumber,
          previousStatus: 'PENDING_MANAGEMENT_REVIEW',
          newStatus: 'REJECTED',
          managementReviewStatus: 'REJECTED',
          reason: normalizedReason,
        },
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });

      return {
        id: request.id,
        requestNumber: request.requestNumber,
        requesterId: request.requesterId,
        reviewedById: request.reviewedById,
        status: 'REJECTED' as const,
        managementReviewStatus: 'REJECTED' as const,
        managementReviewedAt: now,
        managementReviewNote: normalizedReason,
      };
    });

    const rejectMgmtDcIds = await this.resolveAssignedDcOrFallbackIds(
      result.reviewedById,
    );
    const rejectMgmtRecipientIds = await this.resolveActiveRecipientIds([
      result.requesterId,
      ...rejectMgmtDcIds,
    ]);

    await this.notificationsService.createNotificationsMany(
      rejectMgmtRecipientIds.map((recipientId) => ({
        recipientId,
        type: 'SIGNATURE_REQUEST_DECISION',
        title: 'Pengajuan ditolak Management',
        message: `Pengajuan ${result.requestNumber} ditolak Management. Alasan: ${normalizedReason}`,
        data: {
          requestId,
          requestNumber: result.requestNumber,
          status: result.status,
          managementReviewStatus: result.managementReviewStatus,
          reason: normalizedReason,
          targetMenu: 'signature-management',
        },
        idempotencyKey: `sig:${requestId}:mgmt-rejected:${recipientId}`,
      })),
    );

    return {
      message: 'Pengajuan ditolak oleh Management.',
      data: result,
    };
  }

  async getManagementReviewTasks(userId: string, page = 1, limit = 10) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(50, Math.max(1, limit));

    const where = {
      managementReviewerId: userId,
      managementReviewStatus: 'PENDING' as const,
      status: 'PENDING_MANAGEMENT_REVIEW' as const,
    };

    const [data, total] = await Promise.all([
      this.prisma.signatureRequest.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: {
          forwardedAt: 'desc',
        },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          managementReviewStatus: true,
          managementReviewNote: true,
          forwardedAt: true,
          requestNote: true,
          documentMajorVersion: true,
          documentMinorVersion: true,
          snapshotFileName: true,
          snapshotMimeType: true,
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
            },
          },
          requester: {
            select: {
              id: true,
              fullName: true,
              employeeNo: true,
            },
          },
          signers: {
            orderBy: {
              stepOrder: 'asc',
            },
            select: {
              id: true,
              signerUserId: true,
              status: true,
              stepOrder: true,
              signer: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.signatureRequest.count({ where }),
    ]);

    return {
      data,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async getMySignatureTasks(userId: string, page = 1, limit = 10) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(50, Math.max(1, limit));

    const where = {
      signerUserId: userId,
      status: 'PENDING' as const,
      signatureRequest: {
        is: {
          status: 'IN_SIGNATURE' as const,
        },
      },
    };

    const [data, total] = await Promise.all([
      this.prisma.signatureSigner.findMany({
        where,
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
        orderBy: {
          createdAt: 'desc',
        },
        select: {
          id: true,
          status: true,
          createdAt: true,
          signatureRequest: {
            select: {
              id: true,
              requestNumber: true,
              status: true,
              requestNote: true,
              documentMajorVersion: true,
              documentMinorVersion: true,
              snapshotFileName: true,
              snapshotMimeType: true,
              document: {
                select: {
                  id: true,
                  documentNumber: true,
                  title: true,
                },
              },
              requester: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.signatureSigner.count({ where }),
    ]);

    return {
      data,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async signRequest(
    requestId: string,
    userId: string,
    auditContext: AuditContext = {},
  ) {
    // 1. Pastikan user merupakan signatory yang ditugaskan.
    const signer = await this.prisma.signatureSigner.findFirst({
      where: {
        signatureRequestId: requestId,
        signerUserId: userId,
        status: 'PENDING',
        signatureRequest: {
          is: {
            status: 'IN_SIGNATURE',
          },
        },
      },
      select: {
        id: true,
        signatureRequest: {
          select: {
            id: true,
            requestNumber: true,
            requesterId: true,
            status: true,
          },
        },
      },
    });

    if (!signer) {
      throw new NotFoundException(
        'Tugas tanda tangan tidak ditemukan atau sudah diproses.',
      );
    }

    // 2. Ambil profil tanda tangan aktif.
    const profile = await this.prisma.signatureProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        signatureStorageKey: true,
        signatureChecksum: true,
        status: true,
      },
    });

    if (!profile || profile.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Profil tanda tangan aktif belum tersedia.',
      );
    }

    // 3. Baca file profil dari private storage.
    const storageRoot = resolve(process.cwd(), 'storage');
    const profilePath = resolve(storageRoot, profile.signatureStorageKey);

    if (
      profilePath === storageRoot ||
      !profilePath.startsWith(`${storageRoot}${sep}`)
    ) {
      throw new NotFoundException('File profil tanda tangan tidak ditemukan.');
    }

    let signatureBuffer: Buffer;

    try {
      signatureBuffer = await readFile(profilePath);
    } catch {
      throw new NotFoundException('File profil tanda tangan tidak ditemukan.');
    }

    const actualChecksum = createHash('sha256')
      .update(signatureBuffer)
      .digest('hex');

    if (actualChecksum !== profile.signatureChecksum) {
      throw new ConflictException(
        'Integritas profil tanda tangan tidak valid.',
      );
    }

    const isPng =
      signatureBuffer.length >= 8 &&
      signatureBuffer
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));

    const isJpeg =
      signatureBuffer.length >= 3 &&
      signatureBuffer[0] === 0xff &&
      signatureBuffer[1] === 0xd8 &&
      signatureBuffer[2] === 0xff;

    if (!isPng && !isJpeg) {
      throw new BadRequestException('Format profil tanda tangan tidak valid.');
    }

    // 4. Simpan snapshot tanda tangan secara privat.
    const extension = extname(profile.signatureStorageKey).toLowerCase();

    if (!['.png', '.jpg', '.jpeg'].includes(extension)) {
      throw new BadRequestException('Format profil tanda tangan tidak valid.');
    }

    const now = new Date();
    const year = String(now.getFullYear());
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('signature-request-signatures', year, month);

    const destinationDirectory = resolve(storageRoot, relativeDirectory);

    await mkdir(destinationDirectory, {
      recursive: true,
      mode: 0o700,
    });

    const snapshotFileName = `${randomUUID()}${extension}`;
    const snapshotPath = resolve(destinationDirectory, snapshotFileName);

    const snapshotStorageKey = join(
      relativeDirectory,
      snapshotFileName,
    ).replace(/\\/g, '/');

    const snapshotChecksum = actualChecksum;

    try {
      await writeFile(snapshotPath, signatureBuffer, {
        flag: 'wx',
        mode: 0o600,
      });

      // 5. Simpan keputusan secara atomik.
      const result = await this.prisma.$transaction(async (tx) => {
        // Mengunci request agar penandatanganan paralel
        // tidak menyebabkan status COMPLETED terlewat.
        await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "SignatureRequest"
        WHERE id = ${requestId}::uuid
        FOR UPDATE
      `;

        const currentRequest = await tx.signatureRequest.findUnique({
          where: { id: requestId },
          select: {
            id: true,
            requestNumber: true,
            requesterId: true,
            status: true,
            snapshotChecksum: true,
            snapshotFileName: true,
            snapshotMimeType: true,
            normalizedPdfStorageKey: true,
            normalizedPdfChecksumSha256: true,
          },
        });

        if (currentRequest?.status !== 'IN_SIGNATURE') {
          throw new ConflictException(
            'Pengajuan tidak lagi dalam proses penandatanganan.',
          );
        }

        // Pastikan hanya signer dengan stepOrder terkecil yang masih PENDING
        // yang dapat menyetujui dokumen.
        const pendingSigners = await tx.signatureSigner.findMany({
          where: {
            signatureRequestId: requestId,
            status: 'PENDING',
          },
          orderBy: [{ stepOrder: 'asc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            stepOrder: true,
          },
        });

        if (pendingSigners.length === 0) {
          throw new ConflictException(
            'Tidak ada tugas tanda tangan yang masih menunggu.',
          );
        }

        // Urutan wajib tersedia dan tidak boleh duplikat.
        const stepOrders = pendingSigners.map((item) => item.stepOrder);

        if (
          stepOrders.some((order) => order === null) ||
          new Set(stepOrders).size !== stepOrders.length
        ) {
          throw new ConflictException(
            'Urutan penandatangan tidak valid. Hubungi Document Control.',
          );
        }

        const activeSigner = pendingSigners[0];

        if (activeSigner.id !== signer.id) {
          throw new ForbiddenException(
            'Belum giliran kamu untuk menandatangani dokumen. Tunggu penandatangan sebelumnya menyelesaikan tugasnya.',
          );
        }

        if (currentRequest.snapshotFileName?.toLowerCase().endsWith('.docx')) {
          await this.signingWorkingCopyService.assertSignerQrReady(
            requestId,
            userId,
          );
        }

        await tx.$queryRaw`
            SELECT id
            FROM "SignatureProfile"
            WHERE id = ${profile.id}::uuid
            FOR UPDATE
            `;

        // Profil harus tetap aktif dan tidak berubah
        // sejak gambar dibaca.
        const currentProfile = await tx.signatureProfile.findFirst({
          where: {
            id: profile.id,
            userId,
            status: 'ACTIVE',
            signatureChecksum: actualChecksum,
            signatureStorageKey: profile.signatureStorageKey,
          },
          select: { id: true },
        });

        if (!currentProfile) {
          throw new ConflictException(
            'Profil tanda tangan berubah atau sudah dinonaktifkan.',
          );
        }

        const updated = await tx.signatureSigner.updateMany({
          where: {
            id: signer.id,
            signerUserId: userId,
            status: 'PENDING',
          },
          data: {
            signatureProfileId: profile.id,
            signatureSnapshotStorageKey: snapshotStorageKey,
            signatureSnapshotChecksum: snapshotChecksum,
            status: 'APPROVED',
            actedAt: now,
          },
        });

        if (updated.count !== 1) {
          throw new ConflictException('Tugas tanda tangan sudah diproses.');
        }

        const pendingCount = await tx.signatureSigner.count({
          where: {
            signatureRequestId: requestId,
            status: 'PENDING',
          },
        });

        let completionRequired = false;

        if (pendingCount === 0) {
          const nonApprovedSignerCount = await tx.signatureSigner.count({
            where: {
              signatureRequestId: requestId,
              status: { not: 'APPROVED' },
            },
          });
          const approvedSigners = await tx.signatureSigner.findMany({
            where: { signatureRequestId: requestId, status: 'APPROVED' },
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              signerUserId: true,
              status: true,
              actedAt: true,
              signatureSnapshotStorageKey: true,
              signatureSnapshotChecksum: true,
              signer: {
                select: {
                  fullName: true,
                  department: { select: { name: true } },
                },
              },
            },
          });
          if (
            !approvedSigners.length ||
            nonApprovedSignerCount !== 0 ||
            approvedSigners.some(
              (item) =>
                !item.actedAt ||
                !item.signatureSnapshotStorageKey ||
                !item.signatureSnapshotChecksum ||
                !/^[a-f0-9]{64}$/.test(item.signatureSnapshotChecksum),
            )
          ) {
            throw new ConflictException(
              'Snapshot tanda tangan signer belum lengkap.',
            );
          }

          for (const item of approvedSigners) {
            const key = item.signatureSnapshotStorageKey!;
            const root = resolve(process.cwd(), 'storage');
            const snapshotPath = resolve(root, key);
            if (
              key.includes('\\') ||
              !snapshotPath.startsWith(`${root}${sep}`)
            ) {
              throw new ConflictException('Snapshot tanda tangan tidak valid.');
            }
            const [realRoot, realSnapshot] = await Promise.all([
              realpath(root).catch(() => null),
              realpath(snapshotPath).catch(() => null),
            ]);
            if (
              !realRoot ||
              !realSnapshot ||
              !realSnapshot.startsWith(`${realRoot}${sep}`)
            ) {
              throw new ConflictException(
                'Snapshot tanda tangan tidak tersedia pada private storage.',
              );
            }
            const bytes = await readFile(realSnapshot).catch(() => null);
            if (
              !bytes ||
              createHash('sha256').update(bytes).digest('hex') !==
                item.signatureSnapshotChecksum
            ) {
              throw new ConflictException(
                'Checksum snapshot tanda tangan tidak cocok.',
              );
            }
          }

          // Final DOCX validation and locking run after this approval
          // transaction commits. The lock operation rechecks all signers,
          // the active revision checksum, and every QR placement.
          completionRequired = true;
        }

        await this.auditLogService.logInTransaction(tx, {
          actorUserId: userId,
          action: 'SIGNATURE_REQUEST_SIGNED',
          entityType: 'SIGNATURE_SIGNER',
          entityId: signer.id,
          metadata: {
            requestId,
            requestNumber: currentRequest.requestNumber,
            signatureProfileId: profile.id,
            signatureSnapshotChecksum: snapshotChecksum,
            pendingSigners: pendingCount,
            completionPending: completionRequired,
          },
          ipAddress: auditContext.ipAddress,
          userAgent: auditContext.userAgent,
        });

        return {
          requestNumber: currentRequest.requestNumber,
          requesterId: currentRequest.requesterId,
          completionRequired,
          pendingSigners: pendingCount,
        };
      });

      if (result.completionRequired) {
        const workspace = await this.prisma.signatureWorkingCopy.findUnique({
          where: { signatureRequestId: requestId },
          select: { currentRevision: true },
        });
        if (!workspace) {
          throw new ConflictException(
            'Signing Working Copy belum tersedia untuk menyelesaikan request.',
          );
        }
        await this.signingWorkingCopyService.lockWorkingCopy({
          signatureRequestId: requestId,
          actorUserId: userId,
          expectedRevision: workspace.currentRevision,
          ipAddress: auditContext.ipAddress,
          userAgent: auditContext.userAgent,
        });
      }

      return {
        message: result.completionRequired
          ? 'Seluruh signer telah menyetujui. Dokumen DOCX dikunci dan request selesai.'
          : 'Tanda tangan berhasil direkam.',
        data: {
          requestId,
          requestNumber: result.requestNumber,
          status: result.completionRequired ? 'COMPLETED' : 'IN_SIGNATURE',
          pendingSigners: result.pendingSigners,
        },
      };
    } catch (error) {
      const persistedSigner = await this.prisma.signatureSigner
        .findUnique({
          where: { id: signer.id },
          select: { signatureSnapshotStorageKey: true },
        })
        .catch(() => null);
      if (persistedSigner?.signatureSnapshotStorageKey !== snapshotStorageKey) {
        await unlink(snapshotPath).catch(() => undefined);
      }
      throw error;
    }
  }

  async retryFinalization(
    requestId: string,
    userId: string,
    auditContext: AuditContext = {},
  ) {
    const currentUser = await this.getSignatureReviewContext(userId);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SignatureRequest" WHERE id = ${requestId}::uuid FOR UPDATE`;
      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          status: true,
          reviewedById: true,
          document: { select: { departmentId: true } },
          documentArtifact: { select: { id: true, status: true } },
        },
      });
      if (!request)
        throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
      const sameDepartment =
        currentUser.departmentId !== null &&
        currentUser.departmentId === request.document.departmentId;
      if (
        (!currentUser.isGlobalReviewer && !sameDepartment) ||
        request.reviewedById !== userId
      )
        throw new ForbiddenException(
          'Tidak memiliki akses untuk mengulang finalisasi pengajuan ini.',
        );
      if (
        request.status !== 'FINALIZATION_FAILED' ||
        request.documentArtifact?.status !== 'FAILED'
      )
        throw new ConflictException(
          'Hanya finalisasi yang gagal terminal yang dapat dicoba ulang.',
        );
      const artifact = await tx.signatureDocumentArtifact.updateMany({
        where: { id: request.documentArtifact.id, status: 'FAILED' },
        data: {
          status: 'QUEUED',
          attemptCount: 0,
          lastAttemptAt: null,
          lastErrorCode: null,
          leaseToken: null,
          leaseUntil: null,
        },
      });
      const requestUpdate = await tx.signatureRequest.updateMany({
        where: { id: requestId, status: 'FINALIZATION_FAILED' },
        data: { status: 'FINALIZING', completedAt: null },
      });
      if (artifact.count !== 1 || requestUpdate.count !== 1)
        throw new ConflictException(
          'Status finalisasi berubah. Muat ulang data.',
        );
      await this.finalizationOutbox.enqueueFinalizationRetry(
        tx,
        request.documentArtifact.id,
      );
      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_FINALIZATION_RETRIED',
        entityType: 'SIGNATURE_DOCUMENT_ARTIFACT',
        entityId: request.documentArtifact.id,
        metadata: { requestId, requestNumber: request.requestNumber },
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });
      return {
        message: 'Finalisasi dijadwalkan ulang.',
        data: { requestId, status: 'FINALIZING' as const },
      };
    });
  }

  async rejectSignature(
    requestId: string,
    userId: string,
    reason: string,
    auditContext: AuditContext = {},
  ) {
    const normalizedReason = reason.trim();

    if (!normalizedReason) {
      throw new BadRequestException('Alasan penolakan wajib diisi.');
    }

    const signer = await this.prisma.signatureSigner.findFirst({
      where: {
        signatureRequestId: requestId,
        signerUserId: userId,
        status: 'PENDING',
        signatureRequest: {
          is: { status: 'IN_SIGNATURE' },
        },
      },
      select: {
        id: true,
        signatureRequest: {
          select: {
            id: true,
            requestNumber: true,
            requesterId: true,
          },
        },
      },
    });

    if (!signer) {
      throw new NotFoundException(
        'Tugas tanda tangan tidak ditemukan atau sudah diproses.',
      );
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${requestId}::uuid
      FOR UPDATE
    `;

      const request = await tx.signatureRequest.findUnique({
        where: { id: requestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          reviewedById: true,
          status: true,
        },
      });

      if (request?.status !== 'IN_SIGNATURE') {
        throw new ConflictException(
          'Pengajuan tidak lagi dalam proses penandatanganan.',
        );
      }

      const updated = await tx.signatureSigner.updateMany({
        where: {
          id: signer.id,
          signerUserId: userId,
          status: 'PENDING',
        },
        data: {
          status: 'REJECTED',
          decisionNote: normalizedReason,
          actedAt: now,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException('Tugas tanda tangan sudah diproses.');
      }

      const requestUpdated = await tx.signatureRequest.updateMany({
        where: {
          id: requestId,
          status: 'IN_SIGNATURE',
        },
        data: {
          status: 'REJECTED',
        },
      });

      if (requestUpdated.count !== 1) {
        throw new ConflictException('Status pengajuan gagal diperbarui.');
      }

      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_REQUEST_REJECTED',
        entityType: 'SIGNATURE_SIGNER',
        entityId: signer.id,
        metadata: {
          requestId,
          requestNumber: request.requestNumber,
          reason: normalizedReason,
          previousStatus: 'IN_SIGNATURE',
          newStatus: 'REJECTED',
        },
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });

      // Batalkan seluruh signer lain yang masih menunggu tanda tangan.
      await tx.signatureSigner.updateMany({
        where: {
          signatureRequestId: requestId,
          status: 'PENDING',
          signerUserId: {
            not: userId,
          },
        },
        data: {
          status: 'CANCELLED',
          actedAt: now,
          decisionNote: 'Dibatalkan karena penandatangan lain menolak dokumen.',
        },
      });

      return {
        requestNumber: request.requestNumber,
        requesterId: request.requesterId,
        reviewedById: request.reviewedById,
      };
    });

    const rejectSignerDcIds = await this.resolveAssignedDcOrFallbackIds(
      result.reviewedById,
    );
    const rejectSignerRecipientIds = await this.resolveActiveRecipientIds([
      result.requesterId,
      ...rejectSignerDcIds,
    ]);

    await this.notificationsService.createNotificationsMany(
      rejectSignerRecipientIds.map((recipientId) => ({
        recipientId,
        type: 'SIGNATURE_REQUEST_DECISION',
        title: 'Pengajuan tanda tangan ditolak',
        message: `Pengajuan ${result.requestNumber} ditolak oleh signatory. Alasan: ${normalizedReason}`,
        data: {
          requestId,
          requestNumber: result.requestNumber,
          status: 'REJECTED',
          reason: normalizedReason,
          targetMenu: 'signature-management',
        },
        idempotencyKey: `sig:${requestId}:signer-rejected:${recipientId}`,
      })),
    );

    return {
      message: 'Penolakan tanda tangan berhasil direkam.',
      data: {
        requestId,
        requestNumber: result.requestNumber,
        status: 'REJECTED',
        reason: normalizedReason,
      },
    };
  }

  async getSignatureHistoryList(userId: string, page = 1, limit = 10) {
    const normalizedPage = Math.max(1, Math.floor(Number(page) || 1));
    const normalizedLimit = Math.min(
      100,
      Math.max(1, Math.floor(Number(limit) || 10)),
    );

    const where = {
      OR: [
        { requesterId: userId },

        {
          signers: {
            some: {
              signerUserId: userId,
            },
          },
        },

        { reviewedById: userId },
        { managementReviewerId: userId },
      ],
    };

    const [total, requests] = await this.prisma.$transaction([
      this.prisma.signatureRequest.count({ where }),

      this.prisma.signatureRequest.findMany({
        where,
        orderBy: [{ completedAt: 'desc' }, { updatedAt: 'desc' }],
        skip: (normalizedPage - 1) * normalizedLimit,
        take: normalizedLimit,
        select: {
          id: true,
          requestNumber: true,
          status: true,
          requestNote: true,
          submittedAt: true,
          reviewedAt: true,
          completedAt: true,
          documentMajorVersion: true,
          documentMinorVersion: true,

          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
            },
          },

          requester: {
            select: {
              id: true,
              fullName: true,
              employeeNo: true,
            },
          },

          reviewedBy: {
            select: {
              id: true,
              fullName: true,
              employeeNo: true,
            },
          },

          proposedSigners: {
            orderBy: {
              stepOrder: 'asc',
            },
            select: {
              id: true,
              stepOrder: true,
              signerUserId: true,
              signer: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                },
              },
            },
          },

          signers: {
            orderBy: {
              createdAt: 'asc',
            },
            select: {
              id: true,
              status: true,
              actedAt: true,
              signer: {
                select: {
                  id: true,
                  fullName: true,
                  employeeNo: true,
                },
              },
            },
          },
        },
      }),
    ]);

    return {
      data: requests,
      meta: {
        page: normalizedPage,
        limit: normalizedLimit,
        total,
        totalPages: Math.ceil(total / normalizedLimit),
      },
    };
  }

  async getSignatureHistory(requestId: string, userId: string) {
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requestNumber: true,
        reviewedById: true,
        status: true,
        requestNote: true,
        reviewNote: true,
        documentMajorVersion: true,
        documentMinorVersion: true,
        submittedAt: true,
        reviewedAt: true,
        forwardedAt: true,
        completedAt: true,
        cancelledAt: true,
        normalizedPdfChecksumSha256: true,
        normalizedPdfPageCount: true,
        normalizedPdfPages: true,
        normalizationConverterName: true,
        normalizationConverterVersion: true,
        normalizedAt: true,
        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
            departmentId: true,
          },
        },
        requester: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
          },
        },
        reviewedBy: {
          select: {
            id: true,
            fullName: true,
            employeeNo: true,
          },
        },
        proposedSigners: {
          orderBy: {
            stepOrder: 'asc',
          },
          select: {
            id: true,
            stepOrder: true,
            signerUserId: true,
            signer: {
              select: {
                id: true,
                fullName: true,
                employeeNo: true,
              },
            },
          },
        },
        signers: {
          orderBy: {
            createdAt: 'asc',
          },
          select: {
            id: true,
            status: true,
            decisionNote: true,
            actedAt: true,
            createdAt: true,
            signatureSnapshotChecksum: true,
            signatureProfile: {
              select: {
                id: true,
              },
            },
            signer: {
              select: {
                id: true,
                fullName: true,
                employeeNo: true,
                department: {
                  select: {
                    id: true,
                    name: true,
                  },
                },
              },
            },
          },
        },
        signerPlacements: {
          orderBy: { visualOrder: 'asc' },
          select: {
            placementMode: true,
            visualOrder: true,
            pageIndex: true,
            x: true,
            y: true,
            width: true,
            height: true,
            pageWidth: true,
            pageHeight: true,
            pageRotation: true,
            cropBox: true,
            sourceSnapshotChecksum: true,
            coordinateVersion: true,
            signatureSigner: { select: { signerUserId: true } },
          },
        },
        qrPlacement: {
          select: {
            placementMode: true,
            pageIndex: true,
            x: true,
            y: true,
            width: true,
            height: true,
            pageWidth: true,
            pageHeight: true,
            pageRotation: true,
            cropBox: true,
            sourceSnapshotChecksum: true,
            coordinateVersion: true,
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(
        'Riwayat pengajuan tanda tangan tidak ditemukan.',
      );
    }

    await this.assertRequestAccess({
      userId,
      requesterId: request.requester.id,
      status: request.status,
      departmentId: request.document.departmentId,
      reviewedById: request.reviewedById,
      signerUserIds: request.signers.map((signer) => signer.signer.id),
    });

    const cancellationAudit =
      request.status === 'CANCELLED'
        ? await this.prisma.auditLog.findFirst({
            where: {
              action: 'SIGNATURE_REQUEST_CANCELLED',
              entityType: 'SIGNATURE_REQUEST',
              entityId: requestId,
            },
            orderBy: { createdAt: 'desc' },
            select: {
              createdAt: true,
              metadata: true,
              actor: {
                select: {
                  id: true,
                  fullName: true,
                },
              },
            },
          })
        : null;

    const cancellationMetadata = cancellationAudit?.metadata;
    const cancellationReason =
      cancellationMetadata &&
      typeof cancellationMetadata === 'object' &&
      !Array.isArray(cancellationMetadata) &&
      'reason' in cancellationMetadata &&
      typeof cancellationMetadata.reason === 'string'
        ? cancellationMetadata.reason
        : request.reviewNote;

    return {
      data: {
        id: request.id,
        requestNumber: request.requestNumber,
        status: request.status,

        document: {
          id: request.document.id,
          documentNumber: request.document.documentNumber,
          title: request.document.title,
          majorVersion: request.documentMajorVersion,
          minorVersion: request.documentMinorVersion,
        },

        requester: request.requester,
        reviewer: request.reviewedBy,

        proposedSigners: request.proposedSigners.map((item) => ({
          id: item.id,
          stepOrder: item.stepOrder,
          signerUserId: item.signerUserId,
          user: item.signer,
        })),

        notes: {
          request: request.requestNote,
          review: request.reviewNote,
        },

        cancellation:
          request.status === 'CANCELLED'
            ? {
                cancelledAt:
                  request.cancelledAt ?? cancellationAudit?.createdAt ?? null,
                cancelledBy:
                  cancellationAudit?.actor ?? request.reviewedBy ?? null,
                reason: cancellationReason,
              }
            : null,

        timeline: {
          submittedAt: request.submittedAt,
          reviewedAt: request.reviewedAt,
          forwardedAt: request.forwardedAt,
          completedAt: request.completedAt,
          cancelledAt:
            request.cancelledAt ?? cancellationAudit?.createdAt ?? null,
        },

        normalizedPdf:
          request.normalizedPdfChecksumSha256 &&
          request.normalizationConverterName &&
          request.normalizationConverterVersion &&
          request.normalizedAt
            ? {
                checksumSha256: request.normalizedPdfChecksumSha256,
                pageCount: request.normalizedPdfPageCount,
                pages: readNormalizedPlacementPages(
                  request.normalizedPdfPages,
                  request.normalizedPdfPageCount,
                ),
                converterName: request.normalizationConverterName,
                converterVersion: request.normalizationConverterVersion,
                normalizedAt: request.normalizedAt,
              }
            : null,
        signerPlacements: request.signerPlacements.map((placement) =>
          serializeStoredPlacement(
            placement.signatureSigner.signerUserId,
            placement,
          ),
        ),
        qrPlacement: request.qrPlacement
          ? serializeStoredQrPlacement(request.qrPlacement)
          : null,

        signers: request.signers.map((signer) => ({
          id: signer.id,
          user: signer.signer,
          status: signer.status,
          decisionNote: signer.decisionNote,
          actedAt: signer.actedAt,
          assignedAt: signer.createdAt,
          signature: signer.signatureSnapshotChecksum
            ? {
                recorded: true,
                checksum: signer.signatureSnapshotChecksum,
                profileId: signer.signatureProfile?.id ?? null,
              }
            : null,
        })),
      },
    };
  }

  async getSignerSnapshot(requestId: string, signerId: string, userId: string) {
    // Validasi akses terhadap pengajuan.
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requesterId: true,
        reviewedById: true,
        status: true,
        document: {
          select: {
            departmentId: true,
          },
        },
        signers: {
          select: {
            signerUserId: true,
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException('Pengajuan tanda tangan tidak ditemukan.');
    }

    await this.assertRequestAccess({
      userId,
      requesterId: request.requesterId,
      status: request.status,
      departmentId: request.document.departmentId,
      reviewedById: request.reviewedById,
      signerUserIds: request.signers.map((item) => item.signerUserId),
    });

    // Ambil snapshot signatory.
    const signer = await this.prisma.signatureSigner.findFirst({
      where: {
        id: signerId,
        signatureRequestId: requestId,
        status: 'APPROVED',
      },
      select: {
        signatureSnapshotStorageKey: true,
        signatureSnapshotChecksum: true,
      },
    });

    if (
      !signer?.signatureSnapshotStorageKey ||
      !signer.signatureSnapshotChecksum
    ) {
      throw new NotFoundException('Snapshot tanda tangan tidak ditemukan.');
    }

    // Validasi lokasi file di private storage.
    const storageRoot = resolve(process.cwd(), 'storage');

    const filePath = resolve(storageRoot, signer.signatureSnapshotStorageKey);

    if (
      filePath === storageRoot ||
      !filePath.startsWith(`${storageRoot}${sep}`)
    ) {
      throw new NotFoundException('File snapshot tidak ditemukan.');
    }

    let buffer: Buffer;

    try {
      buffer = await readFile(filePath);
    } catch {
      throw new NotFoundException(
        'File snapshot tanda tangan tidak ditemukan.',
      );
    }

    // Verifikasi integritas file.
    const checksum = createHash('sha256').update(buffer).digest('hex');

    if (checksum !== signer.signatureSnapshotChecksum) {
      throw new ConflictException(
        'Integritas snapshot tanda tangan tidak valid.',
      );
    }

    const extension = extname(filePath).toLowerCase();

    const mimeType =
      extension === '.png'
        ? 'image/png'
        : extension === '.jpg' || extension === '.jpeg'
          ? 'image/jpeg'
          : null;

    if (!mimeType) {
      throw new BadRequestException(
        'Format snapshot tanda tangan tidak valid.',
      );
    }

    return {
      buffer,
      mimeType,
      fileName: `signature-${signerId}${extension}`,
    };
  }
}

function serializeStoredPlacement(
  signerUserId: string,
  placement: {
    placementMode: string;
    visualOrder: number;
    pageIndex: number | null;
    x: unknown;
    y: unknown;
    width: unknown;
    height: unknown;
    pageWidth: unknown;
    pageHeight: unknown;
    pageRotation: number | null;
    cropBox: unknown;
    sourceSnapshotChecksum: string;
    coordinateVersion: number;
  },
) {
  return {
    signerUserId,
    placementMode: placement.placementMode,
    visualOrder: placement.visualOrder,
    pageIndex: placement.pageIndex,
    x: decimalOrNull(placement.x),
    y: decimalOrNull(placement.y),
    width: decimalOrNull(placement.width),
    height: decimalOrNull(placement.height),
    pageWidth: decimalOrNull(placement.pageWidth),
    pageHeight: decimalOrNull(placement.pageHeight),
    pageRotation: placement.pageRotation,
    cropBox: placement.cropBox,
    sourceSnapshotChecksum: placement.sourceSnapshotChecksum,
    coordinateVersion: placement.coordinateVersion,
  };
}

function serializeStoredQrPlacement(placement: {
  placementMode: string;
  pageIndex: number | null;
  x: unknown;
  y: unknown;
  width: unknown;
  height: unknown;
  pageWidth: unknown;
  pageHeight: unknown;
  pageRotation: number | null;
  cropBox: unknown;
  sourceSnapshotChecksum: string;
  coordinateVersion: number;
}) {
  return {
    placementMode: placement.placementMode,
    pageIndex: placement.pageIndex,
    x: decimalOrNull(placement.x),
    y: decimalOrNull(placement.y),
    width: decimalOrNull(placement.width),
    height: decimalOrNull(placement.height),
    pageWidth: decimalOrNull(placement.pageWidth),
    pageHeight: decimalOrNull(placement.pageHeight),
    pageRotation: placement.pageRotation,
    cropBox: placement.cropBox,
    sourceSnapshotChecksum: placement.sourceSnapshotChecksum,
    coordinateVersion: placement.coordinateVersion,
  };
}

function decimalOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}
