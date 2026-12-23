import { createHash } from 'node:crypto';
import { BadRequestException, GoneException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { DocumentsService } from '../documents/documents.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';
import { ArtifactStorageService } from '../signature-finalization/artifact-storage.service.js';

interface AuditContext { ipAddress?: string; userAgent?: string; }
const SHA256 = /^[a-f0-9]{64}$/;
const PDF_MAGIC = Buffer.from('%PDF-');

@Injectable()
export class SignatureDocumentArtifactService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentsService,
    private readonly storage: ArtifactStorageService,
    private readonly audit: AuditLogService,
  ) {}

  async download(requestId: string, userId: string, auditContext: AuditContext = {}) {
    const request = await this.prisma.signatureRequest.findUnique({
      where: { id: requestId },
      select: { id: true, requestNumber: true, documentId: true, documentVersionId: true },
    });
    if (!request) throw new NotFoundException('PDF final tidak tersedia.');

    // Reuse EDW's existing document version access policy before reading the artifact.
    await this.documents.getVersionFile(request.documentId, request.documentVersionId, userId);
    const artifact = await this.prisma.signatureDocumentArtifact.findUnique({
      where: { signatureRequestId: requestId },
      select: {
        id: true, status: true, revokedAt: true, storageKey: true, fileName: true,
        mimeType: true, fileSize: true, pageCount: true, finalChecksumSha256: true,
        finalizerVersion: true, readyAt: true,
      },
    });
    if (!artifact || artifact.status !== 'READY' || !artifact.readyAt) {
      throw new NotFoundException('PDF final tidak tersedia.');
    }
    if (artifact.revokedAt) throw new GoneException('PDF final telah dicabut.');
    if (
      !artifact.storageKey?.trim() || !artifact.fileName?.trim() ||
      artifact.mimeType !== 'application/pdf' || artifact.fileSize === null || artifact.fileSize <= 0n ||
      artifact.pageCount === null || artifact.pageCount < 1 ||
      !SHA256.test(artifact.finalChecksumSha256 ?? '') || !artifact.finalizerVersion?.trim()
    ) throw new BadRequestException('Metadata PDF final tidak lengkap.');

    const bytes = await this.storage.readPrivateFile(artifact.storageKey);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    if (
      BigInt(bytes.length) !== artifact.fileSize ||
      !bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC) ||
      checksum !== artifact.finalChecksumSha256
    ) throw new BadRequestException('Integritas PDF final tidak valid.');

    await this.audit.logOrThrow({
      actorUserId: userId,
      action: 'SIGNATURE_DOCUMENT_ARTIFACT_DOWNLOADED',
      entityType: 'SIGNATURE_DOCUMENT_ARTIFACT',
      entityId: artifact.id,
      metadata: { requestId, requestNumber: request.requestNumber, finalChecksumSha256: checksum },
      ipAddress: auditContext.ipAddress,
      userAgent: auditContext.userAgent,
    });

    return {
      buffer: bytes,
      mimeType: 'application/pdf' as const,
      fileName: `signature-${safeFilePart(request.requestNumber)}.pdf`,
    };
  }

  async revoke(requestId: string, userId: string, auditContext: AuditContext = {}) {
    return this.prisma.$transaction(async (tx) => {
      const artifact = await tx.signatureDocumentArtifact.findUnique({
        where: { signatureRequestId: requestId },
        select: { id: true, status: true, revokedAt: true, signatureRequest: { select: { requestNumber: true } } },
      });
      if (!artifact || artifact.status !== 'READY') throw new NotFoundException('PDF final tidak tersedia.');
      if (artifact.revokedAt) return { status: 'REVOKED' as const, revokedAt: artifact.revokedAt };
      const revokedAt = new Date();
      const updated = await tx.signatureDocumentArtifact.updateMany({
        where: { id: artifact.id, status: 'READY', revokedAt: null },
        data: { revokedAt },
      });
      if (updated.count !== 1) throw new GoneException('Status PDF final berubah.');
      await this.audit.logInTransaction(tx, {
        actorUserId: userId,
        action: 'SIGNATURE_DOCUMENT_ARTIFACT_REVOKED',
        entityType: 'SIGNATURE_DOCUMENT_ARTIFACT',
        entityId: artifact.id,
        metadata: { requestId, requestNumber: artifact.signatureRequest.requestNumber, revokedAt: revokedAt.toISOString() },
        ipAddress: auditContext.ipAddress,
        userAgent: auditContext.userAgent,
      });
      return { status: 'REVOKED' as const, revokedAt };
    });
  }
}

function safeFilePart(value: string): string {
  const safe = value.normalize('NFKC').replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').slice(0, 80);
  return safe || 'signed-document';
}
