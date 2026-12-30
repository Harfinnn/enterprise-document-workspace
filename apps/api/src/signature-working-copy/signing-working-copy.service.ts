import { Prisma } from '../generated/prisma/client.js';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';
import { DocumentsService } from '../documents/documents.service.js';

import { SigningWorkingCopyStorageService } from './signing-working-copy-storage.service.js';
import {
  SignatureQrDocxVerifierService,
  type VerifiedSignatureQrPlacement,
} from '../signature/signature-qr-docx-verifier.service.js';

import { SignatureRequestService } from '../signature/signature-request.service.js';
import { DocxCompletionWatermarkService } from './docx-completion-watermark.service.js';
import { PdfWatermarkFlattenerService } from './pdf-watermark-flattener.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { NotificationRecipientResolverService } from '../notifications/notification-recipient-resolver.service.js';

interface InitializeSigningWorkingCopyInput {
  signatureRequestId: string;
  actorUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

interface SaveSigningRevisionInput {
  signatureRequestId: string;
  actorUserId: string;
  expectedRevision: number;
  idempotencyKey: string;
  bytes: Buffer;
  fileName: string;
  ipAddress?: string;
  userAgent?: string;
}

function sha256Hex(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex');
}

function toPdfFileName(docxFileName: string): string {
  const trimmed = docxFileName?.trim();
  if (!trimmed) return 'signed-document.pdf';
  return `${trimmed.replace(/\.docx$/i, '')}.pdf`;
}

interface SignatureRequestAccess {
  assertRequestAccess(params: {
    userId: string;
    requesterId: string;
    status: string;
    departmentId: string | null;
    reviewedById: string | null;
    signerUserIds: string[];
  }): Promise<void>;
}

@Injectable()
export class SigningWorkingCopyService {
  private readonly logger = new Logger(SigningWorkingCopyService.name);

  private async createWatermarkSnapshot(
    tx: Prisma.TransactionClient,
    signatureRequestId: string,
  ): Promise<void> {
    const existingSnapshot = await tx.signatureWatermarkSnapshot.findUnique({
      where: { signatureRequestId },
      select: { id: true },
    });

    if (existingSnapshot) {
      return;
    }

    const template = await tx.watermarkTemplate.findFirst({
      where: {
        isDefault: true,
        isActive: true,
      },
      select: {
        id: true,
        version: true,
        config: true,
      },
    });

    if (!template) {
      this.logger.warn(
        `Tidak ada template watermark default aktif saat menyelesaikan SignatureRequest ${signatureRequestId}; snapshot watermark dilewati.`,
      );
      return;
    }

    await tx.signatureWatermarkSnapshot.createMany({
      data: [
        {
          signatureRequestId,
          templateId: template.id,
          templateVersion: template.version,
          configSnapshot: template.config as Prisma.InputJsonValue,
        },
      ],
      skipDuplicates: true,
    });
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly documentsService: DocumentsService,
    private readonly storage: SigningWorkingCopyStorageService,
    private readonly qrVerifier: SignatureQrDocxVerifierService,
    private readonly completionWatermark: DocxCompletionWatermarkService,
    private readonly pdfWatermarkFlattener: PdfWatermarkFlattenerService,
    @Optional()
    @Inject(forwardRef(() => SignatureRequestService))
    private readonly signatureRequestService?: SignatureRequestAccess,
    @Optional()
    private readonly notificationsService?: NotificationsService,
    @Optional()
    private readonly recipientResolver?: NotificationRecipientResolverService,
  ) {}

  async initializeFromSourceVersion(input: InitializeSigningWorkingCopyInput) {
    const { signatureRequestId, actorUserId, ipAddress, userAgent } = input;

    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: signatureRequestId },
      select: {
        id: true,
        documentId: true,
        documentVersionId: true,
        reviewedById: true,
        status: true,
        document: { select: { departmentId: true } },
      },
    });

    if (!request) {
      throw new NotFoundException('Signature Request tidak ditemukan.');
    }
    if (request.reviewedById !== actorUserId) {
      throw new ForbiddenException(
        'Hanya Document Control yang meninjau request ini yang dapat menginisialisasi Signing Working Copy.',
      );
    }
    await this.assertReviewerActor(
      actorUserId,
      actorUserId,
      request.document.departmentId,
    );
    if (
      request.status !== 'PENDING_MANAGEMENT_REVIEW' &&
      request.status !== 'IN_SIGNATURE'
    ) {
      throw new ConflictException(
        'Signing Working Copy hanya dapat diinisialisasi untuk request yang menunggu Management Review atau sedang IN_SIGNATURE.',
      );
    }

    const existing = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      include: {
        revisions: {
          where: { revision: 0 },
          take: 1,
        },
      },
    });

    if (existing) {
      if (existing.sourceVersionId !== request.documentVersionId) {
        throw new ConflictException(
          'Signing Working Copy sudah dibuat dari versi sumber yang berbeda.',
        );
      }

      return this.toWorkspaceResponse(existing);
    }

    // Mengambil versi sumber melalui mekanisme otorisasi dan
    // pemeriksaan integritas yang sudah tersedia di DocumentsService.
    const source = await this.documentsService.getVersionFile(
      request.documentId,
      request.documentVersionId,
      actorUserId,
    );

    if (
      !source.fileName.toLowerCase().endsWith('.docx') ||
      !source.mimeType.toLowerCase().includes('wordprocessingml.document')
    ) {
      throw new BadRequestException(
        'Signing Working Copy hanya mendukung dokumen DOCX.',
      );
    }

    const sourceBytes = await readFile(source.filePath);

    const sourceChecksum = createHash('sha256')
      .update(sourceBytes)
      .digest('hex');

    const stored = await this.storage.storeSigningDocx({
      bytes: sourceBytes,
      fileName: source.fileName,
    });

    if (stored.checksumSha256 !== sourceChecksum) {
      await this.storage.removeSigningDocx(stored.storageKey);

      throw new ConflictException(
        'Checksum dokumen sumber tidak sesuai dengan hasil penyimpanan.',
      );
    }

    try {
      const workspace = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "SignatureRequest" WHERE id = ${signatureRequestId}::uuid FOR UPDATE`;
        const currentRequest = await tx.signatureRequest.findUnique({
          where: { id: signatureRequestId },
          select: { status: true, reviewedById: true, documentVersionId: true },
        });
        if (
          (currentRequest?.status !== 'PENDING_MANAGEMENT_REVIEW' &&
            currentRequest?.status !== 'IN_SIGNATURE') ||
          currentRequest.reviewedById !== actorUserId ||
          currentRequest.documentVersionId !== request.documentVersionId
        ) {
          throw new ConflictException(
            'Signature Request berubah sebelum Signing Working Copy berhasil dibuat.',
          );
        }
        const created = await tx.signatureWorkingCopy.create({
          data: {
            signatureRequestId: request.id,
            sourceVersionId: request.documentVersionId,
            currentRevision: 0,
            currentChecksum: stored.checksumSha256,
            status: 'OPEN',
            revisions: {
              create: {
                revision: 0,
                storageKey: stored.storageKey,
                checksumSha256: stored.checksumSha256,
                fileName: stored.fileName,
                mimeType: stored.mimeType,
                fileSize: stored.fileSize,
                createdById: actorUserId,
              },
            },
          },
          include: {
            revisions: {
              where: { revision: 0 },
              take: 1,
            },
          },
        });

        await this.auditLogService.logInTransaction(tx, {
          actorUserId,
          action: 'SIGNING_WORKING_COPY_INITIALIZED',
          entityType: 'SignatureWorkingCopy',
          entityId: created.id,
          ipAddress,
          userAgent,
          metadata: {
            signatureRequestId: request.id,
            sourceVersionId: request.documentVersionId,
            revision: 0,
            checksumSha256: stored.checksumSha256,
            fileSize: stored.fileSize.toString(),
          },
        });

        return created;
      });

      return this.toWorkspaceResponse(workspace);
    } catch (error) {
      // File hanya boleh dibersihkan jika belum direferensikan
      // oleh revision yang berhasil tersimpan di database.
      await this.removeIfUnreferenced(stored.storageKey);

      if (isPrismaUniqueConstraintError(error)) {
        const concurrent = await this.prisma.signatureWorkingCopy.findUnique({
          where: { signatureRequestId },
          include: {
            revisions: {
              where: { revision: 0 },
              take: 1,
            },
          },
        });

        if (concurrent) {
          if (concurrent.sourceVersionId !== request.documentVersionId) {
            throw new ConflictException(
              'Signing Working Copy sudah dibuat dari versi sumber yang berbeda.',
            );
          }

          return this.toWorkspaceResponse(concurrent);
        }
      }

      throw error;
    }
  }

  async readCurrentRevision(signatureRequestId: string) {
    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        signatureRequestId: true,
        currentRevision: true,
        currentChecksum: true,
        status: true,
      },
    });

    if (!workspace) {
      throw new NotFoundException('Signing Working Copy belum diinisialisasi.');
    }

    const verified = await this.readAndVerifyRevision({
      workspace,
      targetRevision: workspace.currentRevision,
      isCurrentPointerRead: true,
    });

    return {
      workspaceId: verified.workspaceId,
      signatureRequestId: verified.signatureRequestId,
      revision: verified.revision,
      checksumSha256: verified.checksumSha256,
      fileName: verified.fileName,
      mimeType: verified.mimeType,
      fileSize: verified.fileSize,
      status: workspace.status,
      bytes: verified.bytes,
    };
  }

  async getRevisionMetadata(
    signatureRequestId: string,
    revision: number,
    actorUserId: string,
  ) {
    if (!Number.isInteger(revision) || revision < 0) {
      throw new BadRequestException(
        'Nomor revision tidak valid dan tidak boleh negatif.',
      );
    }

    await this.assertAuthorizedWorkspaceRequest(
      signatureRequestId,
      actorUserId,
    );

    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        signatureRequestId: true,
        currentRevision: true,
        currentChecksum: true,
      },
    });

    if (!workspace) {
      throw new NotFoundException('Signing Working Copy belum diinisialisasi.');
    }

    const revisionRecord =
      await this.prisma.signatureWorkingCopyRevision.findUnique({
        where: {
          signatureWorkingCopyId_revision: {
            signatureWorkingCopyId: workspace.id,
            revision,
          },
        },
        select: {
          revision: true,
          checksumSha256: true,
          fileName: true,
          mimeType: true,
          fileSize: true,
          createdAt: true,
          createdById: true,
        },
      });

    if (!revisionRecord) {
      throw new NotFoundException(
        `Revision ${revision} tidak ditemukan pada Signing Working Copy.`,
      );
    }

    if (
      revisionRecord.revision === workspace.currentRevision &&
      workspace.currentChecksum !== null &&
      revisionRecord.checksumSha256 !== workspace.currentChecksum
    ) {
      throw new ConflictException(
        'Checksum revision tidak konsisten dengan pointer workspace.',
      );
    }

    return {
      data: {
        workspaceId: workspace.id,
        signatureRequestId: workspace.signatureRequestId,
        revision: revisionRecord.revision,
        checksumSha256: revisionRecord.checksumSha256,
        fileName: revisionRecord.fileName,
        mimeType: revisionRecord.mimeType,
        fileSize: revisionRecord.fileSize.toString(),
        createdAt: revisionRecord.createdAt,
        createdById: revisionRecord.createdById,
      },
    };
  }

  async readWorkingCopyDocx(
    signatureRequestId: string,
    actorUserId: string,
    requestedRevision?: number,
  ) {
    if (
      requestedRevision !== undefined &&
      (!Number.isInteger(requestedRevision) || requestedRevision < 0)
    ) {
      throw new BadRequestException(
        'Nomor revision tidak valid dan tidak boleh negatif.',
      );
    }

    await this.assertAuthorizedWorkspaceRequest(
      signatureRequestId,
      actorUserId,
    );

    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        signatureRequestId: true,
        currentRevision: true,
        currentChecksum: true,
        status: true,
      },
    });

    if (!workspace) {
      throw new NotFoundException('Signing Working Copy belum diinisialisasi.');
    }

    const isCurrentPointerRead = requestedRevision === undefined;
    const targetRevision = requestedRevision ?? workspace.currentRevision;

    return this.readAndVerifyRevision({
      workspace,
      targetRevision,
      isCurrentPointerRead,
    });
  }

  async readFinalDocx(signatureRequestId: string, actorUserId: string) {
    const finalDocx = await this.buildFinalDocxDownload(
      signatureRequestId,
      actorUserId,
    );

    await this.auditLogService.log({
      actorUserId,
      action: 'SIGNATURE_FINAL_DOCX_DOWNLOADED',
      entityType: 'SignatureRequest',
      entityId: signatureRequestId,
      metadata: {
        workspaceId: finalDocx.workspace.id,
        revision: finalDocx.revision.revision,
        checksumSha256: finalDocx.revision.checksumSha256,
        completedAt: finalDocx.completedAt.toISOString(),
        watermarkApplied: true,
        watermarkSource: finalDocx.watermarkSource,
        watermarkTemplateId: finalDocx.resolvedTemplateId,
        watermarkTemplateVersion: finalDocx.resolvedTemplateVersion,
      },
    });

    return {
      ...finalDocx.revision,
      bytes: finalDocx.downloadBytes,
      fileSize: finalDocx.downloadBytes.length.toString(),
    };
  }

  async readFinalPdf(signatureRequestId: string, actorUserId: string) {
    const finalDocx = await this.buildFinalDocxDownload(
      signatureRequestId,
      actorUserId,
    );
    const flattened = await this.pdfWatermarkFlattener.convertAndFlattenDocx(
      finalDocx.downloadBytes,
      { dpi: 300 },
    );

    await this.auditLogService.log({
      actorUserId,
      action: 'SIGNATURE_FINAL_PDF_DOWNLOADED',
      entityType: 'SignatureRequest',
      entityId: signatureRequestId,
      metadata: {
        workspaceId: finalDocx.workspace.id,
        revision: finalDocx.revision.revision,
        checksumSha256: finalDocx.revision.checksumSha256,
        completedAt: finalDocx.completedAt.toISOString(),
        watermarkApplied: true,
        watermarkSource: finalDocx.watermarkSource,
        watermarkTemplateId: finalDocx.resolvedTemplateId,
        watermarkTemplateVersion: finalDocx.resolvedTemplateVersion,
        pdfChecksumSha256: flattened.checksumSha256,
        pdfPageCount: flattened.pageCount,
        pdfDpi: flattened.dpi,
        pdfFileSize: flattened.pdfBytes.length.toString(),
      },
    });

    return {
      ...finalDocx.revision,
      bytes: flattened.pdfBytes,
      fileName: toPdfFileName(finalDocx.revision.fileName),
      mimeType: flattened.mimeType,
      fileSize: flattened.pdfBytes.length.toString(),
      pageCount: flattened.pageCount,
      dpi: flattened.dpi,
      pdfChecksumSha256: flattened.checksumSha256,
    };
  }

  private async buildFinalDocxDownload(
    signatureRequestId: string,
    actorUserId: string,
  ) {
    await this.assertAuthorizedWorkspaceRequest(
      signatureRequestId,
      actorUserId,
    );

    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: signatureRequestId },
      select: {
        status: true,
        completedAt: true,
      },
    });

    if (!request) {
      throw new NotFoundException('Signature Request tidak ditemukan.');
    }

    if (request.status !== 'COMPLETED') {
      throw new ConflictException('Dokumen belum selesai ditandatangani.');
    }

    if (!request.completedAt) {
      throw new ConflictException('Waktu penyelesaian dokumen tidak tersedia.');
    }

    // Prioritaskan snapshot watermark saat completion agar dokumen final
    // konsisten meskipun template master berubah setelah dokumen selesai.
    const watermarkSnapshot =
      await this.prisma.signatureWatermarkSnapshot.findUnique({
        where: { signatureRequestId },
        select: {
          templateId: true,
          templateVersion: true,
          configSnapshot: true,
        },
      });

    const activeWatermarkTemplate = watermarkSnapshot
      ? null
      : await this.prisma.watermarkTemplate.findFirst({
          where: {
            isDefault: true,
            isActive: true,
          },
          select: {
            id: true,
            name: true,
            version: true,
            config: true,
          },
        });

    const resolvedWatermarkConfig =
      watermarkSnapshot?.configSnapshot ?? activeWatermarkTemplate?.config;
    const resolvedTemplateId =
      watermarkSnapshot?.templateId ?? activeWatermarkTemplate?.id ?? null;
    const resolvedTemplateVersion =
      watermarkSnapshot?.templateVersion ??
      activeWatermarkTemplate?.version ??
      null;
    const watermarkSource = watermarkSnapshot
      ? 'snapshot'
      : activeWatermarkTemplate
        ? 'active_default'
        : 'fallback_timestamp';

    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        signatureRequestId: true,
        currentRevision: true,
        currentChecksum: true,
        status: true,
      },
    });

    if (!workspace || workspace.status !== 'LOCKED') {
      throw new ConflictException('Signing Working Copy final belum terkunci.');
    }

    const revision = await this.readAndVerifyRevision({
      workspace,
      targetRevision: workspace.currentRevision,
      isCurrentPointerRead: true,
    });

    const watermarkConfig = resolvedWatermarkConfig as
      | {
          pages?: {
            mode?: string;
          };
        }
      | undefined;

    const downloadedAt = new Date();
    let downloadBytes: Buffer;

    if (!watermarkConfig) {
      // Fallback jika belum ada snapshot maupun template default aktif.
      downloadBytes = await this.completionWatermark.addCompletionTimestamp(
        revision.bytes,
        request.completedAt,
      );
    } else if (
      watermarkConfig.pages?.mode === 'last' ||
      watermarkConfig.pages?.mode === 'all'
    ) {
      downloadBytes = await this.completionWatermark.addConfiguredWatermark(
        revision.bytes,
        request.completedAt,
        resolvedWatermarkConfig as unknown as Parameters<
          typeof this.completionWatermark.addConfiguredWatermark
        >[2],
        downloadedAt,
      );
    } else if (watermarkConfig.pages?.mode === 'selected') {
      throw new ConflictException(
        'Mode watermark untuk halaman terpilih belum didukung renderer.',
      );
    } else {
      throw new ConflictException('Mode watermark tidak didukung renderer.');
    }

    return {
      workspace,
      revision,
      downloadBytes,
      downloadedAt,
      completedAt: request.completedAt,
      watermarkSource,
      resolvedTemplateId,
      resolvedTemplateVersion,
    };
  }

  private async assertAuthorizedWorkspaceRequest(
    signatureRequestId: string,
    actorUserId: string,
  ): Promise<void> {
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: signatureRequestId },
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

    await this.verifyRequestReadAccess({
      userId: actorUserId,
      requesterId: request.requesterId,
      status: request.status,
      departmentId: request.document.departmentId,
      reviewedById: request.reviewedById,
      signerUserIds: request.signers.map((signer) => signer.signerUserId),
    });
  }

  private async readAndVerifyRevision(params: {
    workspace: {
      id: string;
      signatureRequestId: string;
      currentRevision: number;
      currentChecksum: string | null;
      status: string;
    };
    targetRevision: number;
    isCurrentPointerRead: boolean;
  }) {
    const { workspace, targetRevision, isCurrentPointerRead } = params;

    if (isCurrentPointerRead && !workspace.currentChecksum) {
      throw new ConflictException('Checksum revision aktif belum tersedia.');
    }

    const revision = await this.prisma.signatureWorkingCopyRevision.findUnique({
      where: {
        signatureWorkingCopyId_revision: {
          signatureWorkingCopyId: workspace.id,
          revision: targetRevision,
        },
      },
      select: {
        id: true,
        revision: true,
        storageKey: true,
        checksumSha256: true,
        fileName: true,
        mimeType: true,
        fileSize: true,
        createdAt: true,
        createdById: true,
      },
    });

    if (!revision) {
      if (isCurrentPointerRead) {
        throw new ConflictException('Data revision aktif tidak ditemukan.');
      }
      throw new NotFoundException(
        `Revision ${targetRevision} tidak ditemukan pada Signing Working Copy.`,
      );
    }

    if (
      (isCurrentPointerRead ||
        revision.revision === workspace.currentRevision) &&
      workspace.currentChecksum !== null &&
      revision.checksumSha256 !== workspace.currentChecksum
    ) {
      throw new ConflictException(
        'Checksum revision tidak konsisten dengan pointer workspace.',
      );
    }

    const bytes = await this.storage.readSigningDocx(revision.storageKey);
    const actualChecksum = sha256Hex(bytes);

    if (actualChecksum !== revision.checksumSha256) {
      throw new ConflictException(
        'Integritas file revision gagal diverifikasi.',
      );
    }

    return {
      workspaceId: workspace.id,
      signatureRequestId: workspace.signatureRequestId,
      revision: revision.revision,
      checksumSha256: actualChecksum,
      fileName: revision.fileName,
      mimeType: revision.mimeType,
      fileSize: revision.fileSize.toString(),
      createdAt: revision.createdAt,
      createdById: revision.createdById,
      status: workspace.status,
      bytes,
    };
  }

  async saveRevision(input: SaveSigningRevisionInput) {
    const {
      signatureRequestId,
      actorUserId,
      expectedRevision,
      idempotencyKey,
      bytes,
      fileName,
      ipAddress,
      userAgent,
    } = input;

    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new BadRequestException('Expected revision tidak valid.');
    }

    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new BadRequestException('File DOCX tidak boleh kosong.');
    }

    if (
      typeof idempotencyKey !== 'string' ||
      idempotencyKey.length < 16 ||
      idempotencyKey.length > 128 ||
      !/^[a-zA-Z0-9_-]+$/.test(idempotencyKey)
    ) {
      throw new BadRequestException('Idempotency key tidak valid.');
    }

    const idempotencyKeyHash = sha256Hex(idempotencyKey);

    const requestPayloadSha256 = sha256Hex(
      JSON.stringify({
        signatureRequestId,
        actorUserId,
        expectedRevision,
        fileName: fileName.trim(),
        contentSha256: sha256Hex(bytes),
      }),
    );

    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        currentRevision: true,
        currentChecksum: true,
        status: true,
      },
    });

    if (!workspace) {
      throw new NotFoundException('Signing Working Copy belum diinisialisasi.');
    }

    const previousRevision =
      await this.prisma.signatureWorkingCopyRevision.findFirst({
        where: {
          signatureWorkingCopyId: workspace.id,
          idempotencyKeyHash,
        },
        select: {
          revision: true,
          checksumSha256: true,
          fileName: true,
          mimeType: true,
          fileSize: true,
          createdAt: true,
          requestPayloadSha256: true,
        },
      });

    if (previousRevision) {
      if (previousRevision.requestPayloadSha256 !== requestPayloadSha256) {
        throw new ConflictException(
          'Idempotency key sudah digunakan untuk payload yang berbeda.',
        );
      }

      return {
        workspaceId: workspace.id,
        signatureRequestId,
        revision: previousRevision.revision,
        checksumSha256: previousRevision.checksumSha256,
        fileName: previousRevision.fileName,
        mimeType: previousRevision.mimeType,
        fileSize: previousRevision.fileSize.toString(),
        createdAt: previousRevision.createdAt,
      };
    }

    if (workspace.status !== 'OPEN') {
      throw new ConflictException('Signing Working Copy sudah dikunci.');
    }

    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: signatureRequestId },
      select: {
        id: true,
        status: true,
        reviewedById: true,
      },
    });

    if (!request || request.status !== 'IN_SIGNATURE') {
      throw new ConflictException(
        'Signature Request tidak berada pada tahap penandatanganan.',
      );
    }

    if (workspace.currentRevision !== expectedRevision) {
      throw new ConflictException(
        'Revision sudah berubah. Muat ulang dokumen sebelum menyimpan.',
      );
    }

    if (!workspace.currentChecksum) {
      throw new ConflictException('Checksum revision aktif tidak tersedia.');
    }

    // Pastikan file revision sebelumnya masih utuh.
    const current = await this.readCurrentRevision(signatureRequestId);

    if (current.revision !== expectedRevision) {
      throw new ConflictException(
        'Revision aktif berubah. Muat ulang dokumen.',
      );
    }

    // Validasi format DOCX sebelum file baru disimpan.
    this.storage.validateDocx(bytes);

    // Ambil signer aktif dan snapshot identitas QR dari database.
    const signerRows = await this.prisma.signatureSigner.findMany({
      where: {
        signatureRequestId,
      },
      select: {
        id: true,
        signerUserId: true,
        status: true,
        stepOrder: true,
        qrPlacement: {
          select: {
            id: true,
            profileVerificationIdentifier: true,
            floatingObjectId: true,
            state: true,
            placedAtRevision: true,
            placedAtChecksum: true,
          },
        },
      },
      orderBy: {
        stepOrder: 'asc',
      },
    });

    const pendingSigners = signerRows
      .filter((signer) => signer.status === 'PENDING')
      .sort(
        (a, b) =>
          (a.stepOrder ?? Number.MAX_SAFE_INTEGER) -
          (b.stepOrder ?? Number.MAX_SAFE_INTEGER),
      );

    const activeSigner = pendingSigners[0];

    if (!activeSigner || activeSigner.stepOrder === null) {
      throw new ConflictException(
        'Signer aktif dengan urutan yang valid tidak ditemukan.',
      );
    }

    if (activeSigner.signerUserId !== actorUserId) {
      throw new ForbiddenException(
        'Hanya signer aktif yang dapat menyimpan revision dokumen.',
      );
    }

    if (!activeSigner.qrPlacement) {
      throw new ConflictException(
        'Konfigurasi QR signer aktif belum tersedia.',
      );
    }

    const signerSnapshots = signerRows
      .filter((signer) => signer.qrPlacement !== null)
      .map((signer) => ({
        signerId: signer.id,
        publicVerificationIdentifier:
          signer.qrPlacement!.profileVerificationIdentifier,
      }));

    if (signerSnapshots.length === 0) {
      throw new ConflictException(
        'Snapshot identitas QR signer tidak ditemukan.',
      );
    }

    // Verifikasi QR pada DOCX revision yang akan disimpan.
    // requiredSignerId memastikan QR signer aktif wajib tersedia.
    const verified = await this.qrVerifier.verifyDocx({
      docxBytes: bytes,
      requiredSignerId: activeSigner.id,
      signerSnapshots,
    });

    // Pastikan seluruh QR yang ditemukan memiliki identitas
    // floating object yang sesuai dengan konfigurasi server.
    for (const placement of verified.placements) {
      const signer = signerRows.find((item) => item.id === placement.signerId);

      if (
        !signer?.qrPlacement ||
        signer.qrPlacement.floatingObjectId !== placement.persistentDrawingId
      ) {
        throw new ConflictException(
          'Identitas floating QR tidak sesuai dengan konfigurasi signer.',
        );
      }
    }

    // QR yang sebelumnya sudah PLACED tidak boleh hilang,
    // berganti identitas gambar, atau berpindah geometri.
    const previouslyPlaced = signerRows.filter(
      (signer) =>
        signer.qrPlacement?.state === 'PLACED' ||
        signer.qrPlacement?.state === 'LOCKED',
    );

    const previouslyPlacedIds = new Set(
      previouslyPlaced.map((signer) => signer.id),
    );

    for (const placement of verified.placements) {
      if (
        placement.signerId !== activeSigner.id &&
        !previouslyPlacedIds.has(placement.signerId)
      ) {
        throw new ConflictException(
          'Signer yang belum aktif tidak boleh menambahkan QR ke dokumen.',
        );
      }
    }

    for (const signer of previouslyPlaced) {
      const qr = signer.qrPlacement!;
      const baselineRevision =
        await this.prisma.signatureWorkingCopyRevision.findUnique({
          where: {
            signatureWorkingCopyId_revision: {
              signatureWorkingCopyId: workspace.id,
              revision: qr.placedAtRevision ?? -1,
            },
          },
          select: { storageKey: true, checksumSha256: true },
        });
      if (
        !baselineRevision ||
        !qr.placedAtChecksum ||
        baselineRevision.checksumSha256 !== qr.placedAtChecksum
      ) {
        throw new ConflictException(
          `Revision dasar QR signer ${signer.signerUserId} tidak ditemukan atau checksum-nya tidak konsisten.`,
        );
      }
      const baselineBytes = await this.storage.readSigningDocx(
        baselineRevision.storageKey,
      );
      if (
        createHash('sha256').update(baselineBytes).digest('hex') !==
        qr.placedAtChecksum
      ) {
        throw new ConflictException(
          `Integritas revision dasar QR signer ${signer.signerUserId} gagal diverifikasi.`,
        );
      }

      const baselineVerification = await this.qrVerifier.verifyDocx({
        docxBytes: baselineBytes,
        requiredSignerId: signer.id,
        signerSnapshots,
      });
      const baselinePlacement = baselineVerification.placements.find(
        (item) => item.signerId === signer.id,
      );
      const previousVerification = await this.qrVerifier.verifyDocx({
        docxBytes: current.bytes,
        requiredSignerId: signer.id,
        signerSnapshots,
      });

      const previousPlacement = previousVerification.placements.find(
        (item) => item.signerId === signer.id,
      );

      const nextPlacement = verified.placements.find(
        (item) => item.signerId === signer.id,
      );

      if (!baselinePlacement || !previousPlacement || !nextPlacement) {
        throw new ConflictException(
          `QR signer ${signer.signerUserId} tidak ditemukan pada revision dasar, sebelumnya, atau revision baru.`,
        );
      }
      assertQrPlacementContinuity(
        signer.signerUserId,
        baselinePlacement,
        previousPlacement,
      );
      assertQrPlacementContinuity(
        signer.signerUserId,
        baselinePlacement,
        nextPlacement,
      );
    }

    const newRevision = expectedRevision + 1;

    // Simpan sebagai file baru dengan storage key unik.
    const stored = await this.storage.storeSigningDocx({
      bytes,
      fileName,
    });

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "SignatureRequest" WHERE id = ${signatureRequestId}::uuid FOR UPDATE`;

        const concurrentRevision =
          await tx.signatureWorkingCopyRevision.findFirst({
            where: {
              signatureWorkingCopyId: workspace.id,
              idempotencyKeyHash,
            },
            select: {
              id: true,
              revision: true,
              checksumSha256: true,
              fileName: true,
              mimeType: true,
              fileSize: true,
              createdAt: true,
              requestPayloadSha256: true,
            },
          });

        if (concurrentRevision) {
          if (
            concurrentRevision.requestPayloadSha256 !== requestPayloadSha256
          ) {
            throw new ConflictException(
              'Idempotency key sudah digunakan untuk payload yang berbeda.',
            );
          }

          return concurrentRevision;
        }

        const lockedRequest = await tx.signatureRequest.findUnique({
          where: { id: signatureRequestId },
          select: { id: true, status: true, reviewedById: true },
        });
        const lockedSignerRows = await tx.signatureSigner.findMany({
          where: {
            signatureRequestId,
            status: { in: ['PENDING', 'APPROVED'] },
          },
          select: {
            id: true,
            signerUserId: true,
            status: true,
            stepOrder: true,
            qrPlacement: {
              select: {
                id: true,
                profileVerificationIdentifier: true,
                floatingObjectId: true,
                state: true,
                placedAtRevision: true,
                placedAtChecksum: true,
              },
            },
          },
          orderBy: { stepOrder: 'asc' },
        });

        if (
          !lockedRequest ||
          lockedRequest.status !== request.status ||
          lockedRequest.reviewedById !== request.reviewedById ||
          signerConfigurationFingerprint(lockedSignerRows) !==
            signerConfigurationFingerprint(signerRows)
        ) {
          throw new ConflictException(
            'Konfigurasi signer berubah saat dokumen sedang disimpan. Muat ulang dokumen.',
          );
        }

        // Optimistic concurrency: hanya satu request yang boleh
        // menggeser pointer dari revision yang diharapkan.
        const updated = await tx.signatureWorkingCopy.updateMany({
          where: {
            id: workspace.id,
            currentRevision: expectedRevision,
            currentChecksum: workspace.currentChecksum,
            status: 'OPEN',
          },
          data: {
            currentRevision: newRevision,
            currentChecksum: stored.checksumSha256,
          },
        });

        if (updated.count !== 1) {
          throw new ConflictException(
            'Revision sudah berubah atau workspace telah dikunci.',
          );
        }

        const revision = await tx.signatureWorkingCopyRevision.create({
          data: {
            signatureWorkingCopyId: workspace.id,
            revision: newRevision,
            storageKey: stored.storageKey,
            checksumSha256: stored.checksumSha256,
            fileName: stored.fileName,
            mimeType: stored.mimeType,
            fileSize: stored.fileSize,
            idempotencyKeyHash,
            requestPayloadSha256,
            createdById: actorUserId,
          },
          select: {
            id: true,
            revision: true,
            checksumSha256: true,
            fileName: true,
            mimeType: true,
            fileSize: true,
            createdAt: true,
          },
        });

        // Perbarui metadata QR berdasarkan hasil verifikasi DOCX.
        // Dilakukan dalam transaksi yang sama dengan pembuatan revision.
        const placedAt = new Date();

        for (const placement of verified.placements) {
          const signer = signerRows.find(
            (item) => item.id === placement.signerId,
          );

          if (!signer?.qrPlacement) {
            throw new ConflictException(
              'Data konfigurasi QR signer tidak ditemukan.',
            );
          }

          if (signer.qrPlacement.state === 'PENDING') {
            await tx.signatureSignerQrPlacement.update({
              where: { id: signer.qrPlacement.id },
              data: {
                state: 'PLACED',
                placedAtRevision: newRevision,
                placedAtChecksum: stored.checksumSha256,
                placedAt,
              },
            });
          }
        }

        await this.auditLogService.logInTransaction(tx, {
          actorUserId,
          action: 'SIGNING_WORKING_COPY_REVISION_SAVED',
          entityType: 'SignatureWorkingCopy',
          entityId: workspace.id,
          ipAddress,
          userAgent,
          metadata: {
            signatureRequestId,
            revision: newRevision,
            previousRevision: expectedRevision,
            previousChecksum: workspace.currentChecksum,
            checksumSha256: stored.checksumSha256,
            fileSize: stored.fileSize.toString(),
            activeSignerId: activeSigner.id,
            verifiedQrSignerIds: verified.placements.map(
              (placement) => placement.signerId,
            ),
            verifiedQrCount: verified.placements.length,
          },
        });

        return revision;
      });

      await this.removeIfUnreferenced(stored.storageKey);

      return {
        workspaceId: workspace.id,
        signatureRequestId,
        revision: result.revision,
        checksumSha256: result.checksumSha256,
        fileName: result.fileName,
        mimeType: result.mimeType,
        fileSize: result.fileSize.toString(),
        createdAt: result.createdAt,
      };
    } catch (error) {
      // File staging milik request ini tidak digunakan jika
      // transaksi gagal atau revision lain sudah lebih dahulu tersimpan.
      await this.removeIfUnreferenced(stored.storageKey);

      // Tangani unique constraint violation.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const concurrentRevision =
          await this.prisma.signatureWorkingCopyRevision.findFirst({
            where: {
              signatureWorkingCopyId: workspace.id,
              idempotencyKeyHash,
            },
            select: {
              revision: true,
              checksumSha256: true,
              fileName: true,
              mimeType: true,
              fileSize: true,
              createdAt: true,
              requestPayloadSha256: true,
            },
          });

        if (concurrentRevision) {
          if (
            concurrentRevision.requestPayloadSha256 !== requestPayloadSha256
          ) {
            throw new ConflictException(
              'Idempotency key sudah digunakan untuk payload yang berbeda.',
            );
          }

          return {
            workspaceId: workspace.id,
            signatureRequestId,
            revision: concurrentRevision.revision,
            checksumSha256: concurrentRevision.checksumSha256,
            fileName: concurrentRevision.fileName,
            mimeType: concurrentRevision.mimeType,
            fileSize: concurrentRevision.fileSize.toString(),
            createdAt: concurrentRevision.createdAt,
          };
        }
      }

      throw error;
    }
  }

  async lockWorkingCopy(input: {
    signatureRequestId: string;
    actorUserId: string;
    expectedRevision: number;
    ipAddress?: string;
    userAgent?: string;
  }) {
    const {
      signatureRequestId,
      actorUserId,
      expectedRevision,
      ipAddress,
      userAgent,
    } = input;

    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      throw new BadRequestException('Expected revision tidak valid.');
    }

    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        currentRevision: true,
        currentChecksum: true,
        status: true,
      },
    });

    if (!workspace) {
      throw new NotFoundException('Signing Working Copy tidak ditemukan.');
    }

    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: signatureRequestId },
      select: {
        id: true,
        status: true,
        reviewedById: true,
        document: { select: { departmentId: true } },
      },
    });
    if (!request) {
      throw new NotFoundException('Signature Request tidak ditemukan.');
    }

    if (workspace.currentRevision !== expectedRevision) {
      throw new ConflictException(
        'Revision sudah berubah. Muat ulang dokumen sebelum mengunci.',
      );
    }

    if (!workspace.currentChecksum) {
      throw new ConflictException('Checksum revision aktif tidak tersedia.');
    }

    // Baca revision aktif sekaligus memverifikasi checksum file.
    const current = await this.readCurrentRevision(signatureRequestId);

    if (
      current.revision !== expectedRevision ||
      current.checksumSha256 !== workspace.currentChecksum
    ) {
      throw new ConflictException('Integritas revision aktif tidak konsisten.');
    }

    // Ambil snapshot QR signer dari database.
    const signerRows = await this.prisma.signatureSigner.findMany({
      where: { signatureRequestId },
      select: {
        id: true,
        signerUserId: true,
        status: true,
        stepOrder: true,
        qrPlacement: {
          select: {
            id: true,
            profileVerificationIdentifier: true,
            floatingObjectId: true,
            state: true,
            placedAtRevision: true,
            placedAtChecksum: true,
          },
        },
      },
      orderBy: {
        stepOrder: 'asc',
      },
    });

    signerRows.sort(
      (a, b) =>
        (a.stepOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.stepOrder ?? Number.MAX_SAFE_INTEGER),
    );

    if (
      signerRows.length === 0 ||
      signerRows.some(
        (signer) => signer.status !== 'APPROVED' || signer.stepOrder === null,
      )
    ) {
      throw new ConflictException(
        'Working Copy hanya dapat dikunci setelah seluruh signer wajib menyelesaikan approval.',
      );
    }

    const lastSigner = signerRows.at(-1)!;
    if (
      actorUserId !== lastSigner.signerUserId &&
      actorUserId !== request.reviewedById
    ) {
      throw new ForbiddenException(
        'Actor tidak berwenang mengunci Signing Working Copy.',
      );
    }
    if (actorUserId === request.reviewedById) {
      await this.assertReviewerActor(
        actorUserId,
        actorUserId,
        request.document.departmentId,
      );
    }

    if (
      signerRows.some(
        (signer) =>
          !signer.qrPlacement ||
          (workspace.status === 'OPEN'
            ? signer.qrPlacement.state !== 'PLACED'
            : signer.qrPlacement.state !== 'LOCKED') ||
          signer.qrPlacement.placedAtRevision === null ||
          !signer.qrPlacement.placedAtChecksum,
      )
    ) {
      throw new ConflictException(
        'Setiap signer wajib memiliki QR placement tervalidasi sebelum workspace dikunci.',
      );
    }

    const signerSnapshots = signerRows
      .filter((signer) => signer.qrPlacement !== null)
      .map((signer) => ({
        signerId: signer.id,
        publicVerificationIdentifier:
          signer.qrPlacement!.profileVerificationIdentifier,
      }));

    if (signerSnapshots.length === 0) {
      throw new ConflictException(
        'Snapshot identitas QR signer tidak ditemukan.',
      );
    }

    // Verifikasi QR pada revision yang akan dikunci.
    const verified = await this.qrVerifier.verifyDocx({
      docxBytes: current.bytes,
      requiredSignerId: lastSigner.id,
      signerSnapshots,
    });

    // Setiap QR harus sesuai dengan identitas floating object
    // yang telah ditetapkan server.
    for (const placement of verified.placements) {
      const signer = signerRows.find((item) => item.id === placement.signerId);

      if (
        !signer?.qrPlacement ||
        signer.qrPlacement.floatingObjectId !== placement.persistentDrawingId
      ) {
        throw new ConflictException(
          'Identitas floating QR tidak sesuai dengan konfigurasi signer.',
        );
      }
    }

    if (verified.placements.length !== signerRows.length) {
      throw new ConflictException(
        'Jumlah QR terverifikasi tidak sesuai dengan jumlah signer wajib.',
      );
    }

    // Check each QR against the immutable revision that first established its
    // PLACED state; document checksum changes from later signers are expected.
    for (const signer of signerRows) {
      const qr = signer.qrPlacement!;
      const placement = verified.placements.find(
        (item) => item.signerId === signer.id,
      );
      const baselineRevision =
        await this.prisma.signatureWorkingCopyRevision.findUnique({
          where: {
            signatureWorkingCopyId_revision: {
              signatureWorkingCopyId: workspace.id,
              revision: qr.placedAtRevision!,
            },
          },
          select: { revision: true, storageKey: true, checksumSha256: true },
        });
      if (
        !placement ||
        placement.persistentDrawingId !== qr.floatingObjectId ||
        !baselineRevision ||
        baselineRevision.checksumSha256 !== qr.placedAtChecksum
      ) {
        throw new ConflictException(
          `QR signer ${signer.signerUserId} tidak sesuai dengan snapshot placement yang tersimpan.`,
        );
      }
      const baselineBytes = await this.storage.readSigningDocx(
        baselineRevision.storageKey,
      );
      const baselineChecksum = createHash('sha256')
        .update(baselineBytes)
        .digest('hex');
      if (baselineChecksum !== qr.placedAtChecksum) {
        throw new ConflictException(
          `Revision dasar QR signer ${signer.signerUserId} gagal diverifikasi.`,
        );
      }
      const baseline = await this.qrVerifier.verifyDocx({
        docxBytes: baselineBytes,
        requiredSignerId: signer.id,
        signerSnapshots,
      });
      const baselinePlacement = baseline.placements.find(
        (item) => item.signerId === signer.id,
      );
      if (!baselinePlacement) {
        throw new ConflictException(
          `QR signer ${signer.signerUserId} tidak ditemukan pada revision dasar placement.`,
        );
      }
      assertQrPlacementContinuity(
        signer.signerUserId,
        baselinePlacement,
        placement,
      );
    }

    if (workspace.status !== 'OPEN' && workspace.status !== 'LOCKED') {
      throw new ConflictException(
        'Status Signing Working Copy tidak memungkinkan untuk dikunci.',
      );
    }

    const lockedAt = new Date();

    const lockResult = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "SignatureRequest" WHERE id = ${signatureRequestId}::uuid FOR UPDATE`;
      const lockedRequest = await tx.signatureRequest.findUnique({
        where: { id: signatureRequestId },
        select: {
          id: true,
          requestNumber: true,
          requesterId: true,
          status: true,
          reviewedById: true,
        },
      });
      const lockedSignerRows = await tx.signatureSigner.findMany({
        where: {
          signatureRequestId,
        },
        select: {
          id: true,
          signerUserId: true,
          status: true,
          stepOrder: true,
          qrPlacement: {
            select: {
              id: true,
              profileVerificationIdentifier: true,
              floatingObjectId: true,
              state: true,
              placedAtRevision: true,
              placedAtChecksum: true,
            },
          },
        },
        orderBy: { stepOrder: 'asc' },
      });
      if (
        !lockedRequest ||
        !['IN_SIGNATURE', 'COMPLETED'].includes(lockedRequest.status) ||
        lockedRequest.reviewedById !== request.reviewedById ||
        signerConfigurationFingerprint(lockedSignerRows) !==
          signerConfigurationFingerprint(signerRows)
      ) {
        throw new ConflictException(
          'Konfigurasi signer berubah saat workspace sedang dikunci.',
        );
      }

      if (workspace.status === 'LOCKED') {
        const currentWorkspace = await tx.signatureWorkingCopy.findUnique({
          where: { id: workspace.id },
          select: {
            currentRevision: true,
            currentChecksum: true,
            status: true,
          },
        });
        if (
          currentWorkspace?.status !== 'LOCKED' ||
          currentWorkspace.currentRevision !== expectedRevision ||
          currentWorkspace.currentChecksum !== current.checksumSha256
        ) {
          throw new ConflictException(
            'Workspace terkunci tetapi pointer revision tidak konsisten.',
          );
        }
        if (lockedRequest.status === 'IN_SIGNATURE') {
          const completed = await tx.signatureRequest.updateMany({
            where: { id: signatureRequestId, status: 'IN_SIGNATURE' },
            data: { status: 'COMPLETED', completedAt: new Date() },
          });
          if (completed.count !== 1) {
            throw new ConflictException(
              'Status request berubah sebelum completion.',
            );
          }
          await this.createWatermarkSnapshot(tx, signatureRequestId);
          await this.auditLogService.logInTransaction(tx, {
            actorUserId,
            action: 'SIGNATURE_REQUEST_COMPLETED',
            entityType: 'SignatureRequest',
            entityId: signatureRequestId,
            ipAddress,
            userAgent,
            metadata: {
              workspaceId: workspace.id,
              revision: current.revision,
              checksumSha256: current.checksumSha256,
            },
          });
        }
        return {
          workspaceId: workspace.id,
          signatureRequestId,
          revision: current.revision,
          checksumSha256: current.checksumSha256,
          status: 'LOCKED' as const,
          alreadyLocked: true,
          completedNow: lockedRequest.status === 'IN_SIGNATURE',
          requestNumber: lockedRequest.requestNumber,
          requesterId: lockedRequest.requesterId,
          reviewedById: lockedRequest.reviewedById,
          signerUserIds: lockedSignerRows.map((row) => row.signerUserId),
        };
      }

      // CAS: hanya revision dan workspace yang masih sesuai
      // yang boleh dikunci.
      const updated = await tx.signatureWorkingCopy.updateMany({
        where: {
          id: workspace.id,
          currentRevision: expectedRevision,
          currentChecksum: workspace.currentChecksum,
          status: 'OPEN',
        },
        data: {
          status: 'LOCKED',
          lockedAt,
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException(
          'Workspace berubah atau sudah dikunci oleh proses lain.',
        );
      }

      // Kunci seluruh QR yang telah berhasil diverifikasi.
      for (const placement of verified.placements) {
        const signer = signerRows.find(
          (item) => item.id === placement.signerId,
        );

        if (!signer?.qrPlacement) {
          throw new ConflictException(
            'Data konfigurasi QR signer tidak ditemukan.',
          );
        }

        const updatedPlacement = await tx.signatureSignerQrPlacement.updateMany(
          {
            where: {
              id: signer.qrPlacement.id,
              signatureRequestId,
              signatureSignerId: signer.id,
              state: 'PLACED',
            },
            data: { state: 'LOCKED', lockedAt },
          },
        );
        if (updatedPlacement.count !== 1) {
          throw new ConflictException(
            'QR placement berubah sebelum workspace berhasil dikunci.',
          );
        }
      }

      const completed = await tx.signatureRequest.updateMany({
        where: { id: signatureRequestId, status: 'IN_SIGNATURE' },
        data: { status: 'COMPLETED', completedAt: lockedAt },
      });
      if (completed.count !== 1) {
        throw new ConflictException(
          'Status request berubah sebelum completion.',
        );
      }

      await this.createWatermarkSnapshot(tx, signatureRequestId);

      await this.auditLogService.logInTransaction(tx, {
        actorUserId,
        action: 'SIGNATURE_REQUEST_COMPLETED',
        entityType: 'SignatureRequest',
        entityId: signatureRequestId,
        ipAddress,
        userAgent,
        metadata: {
          workspaceId: workspace.id,
          revision: expectedRevision,
          checksumSha256: current.checksumSha256,
          signerCount: signerRows.length,
        },
      });

      await this.auditLogService.logInTransaction(tx, {
        actorUserId,
        action: 'SIGNING_WORKING_COPY_LOCKED',
        entityType: 'SignatureWorkingCopy',
        entityId: workspace.id,
        ipAddress,
        userAgent,
        metadata: {
          signatureRequestId,
          revision: expectedRevision,
          checksumSha256: current.checksumSha256,
          activeSignerId: lastSigner.id,
          verifiedQrSignerIds: verified.placements.map(
            (placement) => placement.signerId,
          ),
          verifiedQrCount: verified.placements.length,
        },
      });

      return {
        workspaceId: workspace.id,
        signatureRequestId,
        revision: expectedRevision,
        checksumSha256: current.checksumSha256,
        status: 'LOCKED' as const,
        lockedAt,
        completedNow: true,
        requestNumber: lockedRequest.requestNumber,
        requesterId: lockedRequest.requesterId,
        reviewedById: lockedRequest.reviewedById,
        signerUserIds: lockedSignerRows.map((row) => row.signerUserId),
      };
    });

    if (lockResult.completedNow && this.notificationsService) {
      try {
        const recipients = this.recipientResolver
          ? await this.recipientResolver.resolveCompletionRecipients({
              requesterId: lockResult.requesterId,
              reviewedById: lockResult.reviewedById,
              signerUserIds: lockResult.signerUserIds,
            })
          : [
              ...new Set(
                [
                  lockResult.requesterId,
                  lockResult.reviewedById,
                  ...lockResult.signerUserIds,
                ].filter((id): id is string => Boolean(id)),
              ),
            ];

        if (recipients.length > 0) {
          await this.notificationsService.createNotificationsMany(
            recipients.map((recipientId) => ({
              recipientId,
              type: 'SIGNATURE_REQUEST_COMPLETED',
              title: 'Penandatanganan selesai',
              message: `Dokumen ${lockResult.requestNumber} telah selesai ditandatangani oleh seluruh penandatangan.`,
              data: {
                requestId: signatureRequestId,
                requestNumber: lockResult.requestNumber,
                status: 'COMPLETED',
                targetMenu: 'signature-management',
              },
              idempotencyKey: `sig:${signatureRequestId}:completed:${recipientId}`,
            })),
          );
        }
      } catch (error) {
        this.logger.warn(
          `Gagal mengirim notifikasi completion untuk request ${signatureRequestId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return {
      workspaceId: lockResult.workspaceId,
      signatureRequestId: lockResult.signatureRequestId,
      revision: lockResult.revision,
      checksumSha256: lockResult.checksumSha256,
      status: lockResult.status,
      ...('alreadyLocked' in lockResult
        ? { alreadyLocked: lockResult.alreadyLocked }
        : { lockedAt: lockResult.lockedAt }),
    };
  }

  async assertSignerQrReady(
    signatureRequestId: string,
    signerUserId: string,
  ): Promise<void> {
    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        status: true,
        currentRevision: true,
        currentChecksum: true,
      },
    });

    if (!workspace || workspace.status !== 'OPEN') {
      throw new ConflictException(
        'Signing Working Copy belum tersedia atau tidak dapat digunakan.',
      );
    }

    const current = await this.readCurrentRevision(signatureRequestId);

    if (
      current.revision !== workspace.currentRevision ||
      current.checksumSha256 !== workspace.currentChecksum
    ) {
      throw new ConflictException('Integritas revision aktif tidak konsisten.');
    }

    const signers = await this.prisma.signatureSigner.findMany({
      where: {
        signatureRequestId,
      },
      select: {
        id: true,
        signerUserId: true,
        status: true,
        qrPlacement: {
          select: {
            state: true,
            floatingObjectId: true,
            profileVerificationIdentifier: true,
            placedAtRevision: true,
            placedAtChecksum: true,
          },
        },
      },
    });

    const signer = signers.find(
      (item) => item.signerUserId === signerUserId && item.status === 'PENDING',
    );

    if (!signer?.qrPlacement) {
      throw new ConflictException('Konfigurasi QR signer belum tersedia.');
    }

    const qr = signer.qrPlacement;

    if (
      qr.state !== 'PLACED' ||
      !qr.floatingObjectId ||
      qr.placedAtRevision === null ||
      !qr.placedAtChecksum
    ) {
      throw new ConflictException(
        'QR tanda tangan Anda belum ditempatkan dan disimpan pada Working Copy.',
      );
    }

    const signerSnapshots = signers
      .filter((item) => item.qrPlacement !== null)
      .map((item) => ({
        signerId: item.id,
        publicVerificationIdentifier:
          item.qrPlacement!.profileVerificationIdentifier,
      }));

    const verified = await this.qrVerifier.verifyDocx({
      docxBytes: current.bytes,
      requiredSignerId: signer.id,
      signerSnapshots,
    });

    const placement = verified.placements.find(
      (item) => item.signerId === signer.id,
    );

    if (!placement || placement.persistentDrawingId !== qr.floatingObjectId) {
      throw new ConflictException(
        'QR tanda tangan tidak valid atau tidak ditemukan pada Working Copy.',
      );
    }

    const baselineRevision =
      await this.prisma.signatureWorkingCopyRevision.findUnique({
        where: {
          signatureWorkingCopyId_revision: {
            signatureWorkingCopyId: workspace.id,
            revision: qr.placedAtRevision,
          },
        },
        select: {
          storageKey: true,
          checksumSha256: true,
        },
      });

    if (
      !baselineRevision ||
      baselineRevision.checksumSha256 !== qr.placedAtChecksum
    ) {
      throw new ConflictException(
        'Revision dasar QR tidak ditemukan atau checksum tidak konsisten.',
      );
    }

    const baselineBytes = await this.storage.readSigningDocx(
      baselineRevision.storageKey,
    );

    if (sha256Hex(baselineBytes) !== qr.placedAtChecksum) {
      throw new ConflictException(
        'Integritas revision dasar QR gagal diverifikasi.',
      );
    }

    const baseline = await this.qrVerifier.verifyDocx({
      docxBytes: baselineBytes,
      requiredSignerId: signer.id,
      signerSnapshots,
    });

    const baselinePlacement = baseline.placements.find(
      (item) => item.signerId === signer.id,
    );

    if (!baselinePlacement) {
      throw new ConflictException(
        'QR tidak ditemukan pada revision dasar placement.',
      );
    }

    assertQrPlacementContinuity(signerUserId, baselinePlacement, placement);
  }

  async getWorkspaceStatus(signatureRequestId: string, actorUserId: string) {
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: signatureRequestId },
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

    await this.verifyRequestReadAccess({
      userId: actorUserId,
      requesterId: request.requesterId,
      status: request.status,
      departmentId: request.document.departmentId,
      reviewedById: request.reviewedById,
      signerUserIds: request.signers.map((signer) => signer.signerUserId),
    });

    const workspace = await this.prisma.signatureWorkingCopy.findUnique({
      where: { signatureRequestId },
      select: {
        id: true,
        signatureRequestId: true,
        sourceVersionId: true,
        status: true,
        currentRevision: true,
        currentChecksum: true,
        lockedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!workspace) {
      throw new NotFoundException('Signing Working Copy belum diinisialisasi.');
    }

    const signerRows = await this.prisma.signatureSigner.findMany({
      where: {
        signatureRequestId,
        status: {
          in: ['PENDING', 'APPROVED'],
        },
      },
      select: {
        id: true,
        signerUserId: true,
        status: true,
        stepOrder: true,
        qrPlacement: {
          select: {
            id: true,
            state: true,
            floatingObjectId: true,
            profileVerificationIdentifier: true,
            placedAtRevision: true,
            placedAtChecksum: true,
          },
        },
      },
      orderBy: {
        stepOrder: 'asc',
      },
    });

    const sortedSigners = [...signerRows].sort(
      (a, b) =>
        (a.stepOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.stepOrder ?? Number.MAX_SAFE_INTEGER),
    );

    // Aturan active signer identik dengan saveRevision():
    // signer PENDING dengan stepOrder terkecil dan stepOrder !== null.
    const pendingSigners = sortedSigners.filter(
      (signer) => signer.status === 'PENDING',
    );

    const firstPendingSigner = pendingSigners[0];

    const activeSigner =
      firstPendingSigner && firstPendingSigner.stepOrder !== null
        ? firstPendingSigner
        : null;

    const canEdit =
      workspace.status === 'OPEN' &&
      workspace.lockedAt === null &&
      request.status === 'IN_SIGNATURE' &&
      activeSigner !== null &&
      activeSigner.signerUserId === actorUserId &&
      activeSigner.status === 'PENDING' &&
      activeSigner.qrPlacement !== null &&
      Boolean(activeSigner.qrPlacement.floatingObjectId);

    return {
      data: {
        workspaceId: workspace.id,
        signatureRequestId: workspace.signatureRequestId,
        sourceVersionId: workspace.sourceVersionId,
        status: workspace.status,
        currentRevision: workspace.currentRevision,
        currentChecksum: workspace.currentChecksum,
        lockedAt: workspace.lockedAt,
        createdAt: workspace.createdAt,
        updatedAt: workspace.updatedAt,

        activeSigner: activeSigner
          ? {
              signerId: activeSigner.id,
              signerUserId: activeSigner.signerUserId,
              stepOrder: activeSigner.stepOrder,
              status: activeSigner.status,
            }
          : null,

        canEdit,

        signers: sortedSigners.map((signer) => ({
          signerId: signer.id,
          signerUserId: signer.signerUserId,
          stepOrder: signer.stepOrder,
          status: signer.status,
        })),

        qrPlacements: sortedSigners
          .filter((signer) => signer.qrPlacement !== null)
          .map((signer) => {
            const qrPlacement = signer.qrPlacement!;

            const canExposeFloatingObjectId =
              canEdit &&
              activeSigner !== null &&
              signer.id === activeSigner.id &&
              signer.signerUserId === actorUserId;

            return {
              signerId: signer.id,
              stepOrder: signer.stepOrder,
              state: qrPlacement.state,

              floatingObjectId: canExposeFloatingObjectId
                ? qrPlacement.floatingObjectId
                : null,

              profileVerificationIdentifier: canExposeFloatingObjectId
                ? qrPlacement.profileVerificationIdentifier
                : null,

              placedAtRevision: qrPlacement.placedAtRevision,
              placedAtChecksum: qrPlacement.placedAtChecksum,
            };
          }),
      },
    };
  }

  private async verifyRequestReadAccess(params: {
    userId: string;
    requesterId: string;
    status: string;
    departmentId: string | null;
    reviewedById: string | null;
    signerUserIds: string[];
  }): Promise<void> {
    if (this.signatureRequestService) {
      await this.signatureRequestService.assertRequestAccess(params);
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: params.userId },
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
    const isRequester = params.requesterId === params.userId;
    const isAssignedSigner = params.signerUserIds.includes(params.userId);
    const isSameDepartment =
      user.departmentId !== null && user.departmentId === params.departmentId;
    const isAssignedReviewer =
      params.reviewedById === params.userId &&
      (isGlobalReviewer || isSameDepartment);
    const canReadDepartmentSubmission =
      params.status === 'SUBMITTED' && (isGlobalReviewer || isSameDepartment);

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

  private async removeIfUnreferenced(storageKey: string): Promise<void> {
    try {
      const reference =
        await this.prisma.signatureWorkingCopyRevision.findUnique({
          where: { storageKey },
          select: { id: true },
        });
      if (!reference) await this.storage.removeSigningDocx(storageKey);
    } catch (error) {
      // A database outage is not proof that this staged file is unreferenced.
      this.logger.warn(
        'Staged signing DOCX cleanup deferred because its database reference could not be checked.',
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async assertReviewerActor(
    actorUserId: string,
    reviewedById: string | null,
    departmentId: string | null,
  ): Promise<void> {
    if (reviewedById !== actorUserId) {
      throw new ForbiddenException(
        'Actor bukan Document Control reviewer untuk request ini.',
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: {
        departmentId: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user) throw new NotFoundException('Pengguna tidak ditemukan.');
    const roleCodes = user.userRoles.map((item) => item.role.code);
    const isGlobalReviewer = roleCodes.some((code) =>
      ['SUPERADMIN', 'IT_SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );
    const sameDepartment =
      departmentId !== null &&
      user.departmentId !== null &&
      user.departmentId === departmentId;
    if (!isGlobalReviewer && !sameDepartment) {
      throw new ForbiddenException(
        'Actor tidak memiliki kewenangan Document Control pada departemen request ini.',
      );
    }
  }

  private toWorkspaceResponse(workspace: {
    id: string;
    signatureRequestId: string;
    sourceVersionId: string;
    currentRevision: number;
    currentChecksum: string | null;
    status: string;
    revisions: Array<{
      revision: number;
      checksumSha256: string;
      fileName: string;
      mimeType: string;
      fileSize: bigint;
      createdAt: Date;
    }>;
  }) {
    return {
      id: workspace.id,
      signatureRequestId: workspace.signatureRequestId,
      sourceVersionId: workspace.sourceVersionId,
      currentRevision: workspace.currentRevision,
      currentChecksum: workspace.currentChecksum,
      status: workspace.status,
      initialRevision: workspace.revisions[0]
        ? {
            revision: workspace.revisions[0].revision,
            checksumSha256: workspace.revisions[0].checksumSha256,
            fileName: workspace.revisions[0].fileName,
            mimeType: workspace.revisions[0].mimeType,
            fileSize: workspace.revisions[0].fileSize.toString(),
            createdAt: workspace.revisions[0].createdAt,
          }
        : null,
    };
  }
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

function signerConfigurationFingerprint(
  signerRows: readonly {
    id: string;
    signerUserId: string;
    status: string;
    stepOrder: number | null;
    qrPlacement: {
      id: string;
      profileVerificationIdentifier: string;
      floatingObjectId: string;
      state: string;
      placedAtRevision: number | null;
      placedAtChecksum: string | null;
    } | null;
  }[],
): string {
  return JSON.stringify(
    [...signerRows]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((signer) => ({
        id: signer.id,
        signerUserId: signer.signerUserId,
        status: signer.status,
        stepOrder: signer.stepOrder,
        qrPlacement: signer.qrPlacement
          ? {
              id: signer.qrPlacement.id,
              profileVerificationIdentifier:
                signer.qrPlacement.profileVerificationIdentifier,
              floatingObjectId: signer.qrPlacement.floatingObjectId,
              state: signer.qrPlacement.state,
              placedAtRevision: signer.qrPlacement.placedAtRevision,
              placedAtChecksum: signer.qrPlacement.placedAtChecksum,
            }
          : null,
      })),
  );
}

export function assertQrPlacementContinuity(
  signerUserId: string,
  trusted: VerifiedSignatureQrPlacement,
  candidate: VerifiedSignatureQrPlacement,
): void {
  if (
    trusted.signerId !== candidate.signerId ||
    trusted.persistentDrawingId !== candidate.persistentDrawingId ||
    trusted.mediaChecksumSha256 !== candidate.mediaChecksumSha256 ||
    JSON.stringify(trusted.geometry) !== JSON.stringify(candidate.geometry)
  ) {
    throw new ConflictException(
      `Identitas, payload, gambar, atau geometri QR signer ${signerUserId} berubah.`,
    );
  }
}
