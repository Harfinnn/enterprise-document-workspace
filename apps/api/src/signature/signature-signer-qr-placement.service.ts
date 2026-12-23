
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';
import { Prisma } from '../generated/prisma/client.js';

import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';

@Injectable()
export class SignatureSignerQrPlacementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  /**
   * Standalone initialization.
   * Creates its own transaction.
   */
  async initializeForRequest(
    signatureRequestId: string,
    actorUserId: string,
  ) {
    return this.prisma.$transaction((tx) =>
      this.initializeForRequestInTransaction(
        tx,
        signatureRequestId,
        actorUserId,
      ),
    );
  }

  /**
   * Initializes QR identities inside an existing transaction.
   * This method does not create a new transaction.
   */
  async initializeForRequestInTransaction(
    tx: Prisma.TransactionClient,
    signatureRequestId: string,
    actorUserId: string,
  ) {
    // Serialize QR configuration for this request.
    await tx.$queryRaw<{ id: string }[]>`
      SELECT id
      FROM "SignatureRequest"
      WHERE id = ${signatureRequestId}::uuid
      FOR UPDATE
    `;

    const request = await tx.signatureRequest.findUnique({
      where: { id: signatureRequestId },
      select: {
        id: true,
        requestNumber: true,
        status: true,
        reviewedById: true,
        document: {
          select: {
            departmentId: true,
          },
        },
      },
    });

    if (!request) {
      throw new NotFoundException(
        'Pengajuan tanda tangan tidak ditemukan.',
      );
    }

    // Get reviewer authorization context.
    const currentUser = await tx.user.findUnique({
      where: { id: actorUserId },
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

    if (!currentUser) {
      throw new NotFoundException('Pengguna tidak ditemukan.');
    }

    const roleCodes = currentUser.userRoles.map(
      (item) => item.role.code,
    );

    const isGlobalReviewer = roleCodes.some((code) =>
      ['SUPERADMIN', 'IT_SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const sameDepartment =
      currentUser.departmentId !== null &&
      currentUser.departmentId === request.document.departmentId;

    if (
      request.reviewedById !== actorUserId ||
      (!isGlobalReviewer && !sameDepartment)
    ) {
      throw new ForbiddenException(
        'Kamu tidak memiliki akses untuk mengatur QR pengajuan ini.',
      );
    }

    if (request.status !== 'IN_SIGNATURE') {
      throw new ConflictException(
        'Konfigurasi QR hanya dapat dilakukan selama proses tanda tangan.',
      );
    }

    // Fetch signer and their assigned Signature Profile snapshot.
    const signers = await tx.signatureSigner.findMany({
      where: {
        signatureRequestId,
        status: {
          in: ['PENDING', 'APPROVED'],
        },
      },
      select: {
        id: true,
        signerUserId: true,
        signatureProfileId: true,
        signatureProfile: {
          select: {
            id: true,
            userId: true,
            publicVerificationIdentifier: true,
            status: true,
          },
        },
        qrPlacement: {
          select: {
            id: true,
            profileVerificationIdentifier: true,
            floatingObjectId: true,
            state: true,
          },
        },
      },
      orderBy: {
        stepOrder: 'asc',
      },
    });

    if (signers.length === 0) {
      throw new ConflictException(
        'Belum ada signer aktif untuk dikonfigurasi.',
      );
    }

    const createdSignerIds: string[] = [];
    const existingSignerIds: string[] = [];

    for (const signer of signers) {
      const profile = signer.signatureProfile;

      if (
        !signer.signatureProfileId ||
        !profile ||
        profile.id !== signer.signatureProfileId ||
        profile.userId !== signer.signerUserId ||
        !profile.publicVerificationIdentifier
      ) {
        throw new BadRequestException(
          `Snapshot Signature Profile signer ${signer.signerUserId} tidak valid.`,
        );
      }

      if (signer.qrPlacement) {
        // Existing QR identity must remain immutable.
        if (
          signer.qrPlacement.profileVerificationIdentifier !==
            profile.publicVerificationIdentifier ||
          !signer.qrPlacement.floatingObjectId
        ) {
          throw new ConflictException(
            `Identitas QR signer ${signer.signerUserId} tidak konsisten dengan snapshot profil.`,
          );
        }

        existingSignerIds.push(signer.signerUserId);
        continue;
      }

      await tx.signatureSignerQrPlacement.create({
        data: {
          signatureRequestId,
          signatureSignerId: signer.id,
          profileVerificationIdentifier:
            profile.publicVerificationIdentifier,
          floatingObjectId: randomUUID(),
          state: 'PENDING',
          configuredById: actorUserId,
        },
      });

      createdSignerIds.push(signer.signerUserId);
    }

    await this.auditLogService.logInTransaction(tx, {
      actorUserId,
      action: 'SIGNATURE_SIGNER_QR_PLACEMENTS_INITIALIZED',
      entityType: 'SIGNATURE_REQUEST',
      entityId: signatureRequestId,
      metadata: {
        requestNumber: request.requestNumber,
        createdSignerIds,
        existingSignerIds,
        createdCount: createdSignerIds.length,
        existingCount: existingSignerIds.length,
      },
    });

    return {
      signatureRequestId,
      createdSignerIds,
      existingSignerIds,
      createdCount: createdSignerIds.length,
      existingCount: existingSignerIds.length,
    };
  }
}
