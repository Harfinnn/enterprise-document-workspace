import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { PublicDocumentVerificationResponseDto } from './dto/public-document-verification-response.dto.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;

@Injectable()
export class PublicDocumentVerificationService {
  constructor(private readonly prisma: PrismaService) {}

  async verify(identifier: string): Promise<PublicDocumentVerificationResponseDto> {
    const invalid = (): PublicDocumentVerificationResponseDto => ({
      status: 'INVALID', valid: false, revoked: false,
    });
    if (typeof identifier !== 'string' || !UUID_V4.test(identifier)) return invalid();

    const artifact = await this.prisma.signatureDocumentArtifact.findUnique({
      where: { publicVerificationIdentifier: identifier.toLowerCase() },
      select: {
        status: true,
        revokedAt: true,
        finalChecksumSha256: true,
        readyAt: true,
        storageKey: true,
        fileName: true,
        mimeType: true,
        fileSize: true,
        pageCount: true,
        finalizerVersion: true,
        normalizedPdfStorageKey: true,
        normalizedPdfChecksumSha256: true,
      },
    });
    if (!artifact || artifact.status !== 'READY') return invalid();

    const metadataComplete = Boolean(
      artifact.storageKey?.trim() && artifact.fileName?.trim() &&
      artifact.mimeType === 'application/pdf' && artifact.fileSize !== null && artifact.fileSize > 0n &&
      artifact.pageCount !== null && artifact.pageCount > 0 &&
      artifact.normalizedPdfStorageKey?.trim() && SHA256.test(artifact.normalizedPdfChecksumSha256 ?? '') &&
      SHA256.test(artifact.finalChecksumSha256 ?? '') && artifact.finalizerVersion?.trim() && artifact.readyAt,
    );
    if (!metadataComplete) return invalid();

    return {
      status: artifact.revokedAt ? 'REVOKED' : 'VALID',
      valid: artifact.revokedAt === null,
      revoked: artifact.revokedAt !== null,
      issuedAt: artifact.readyAt!.toISOString(),
      sha256: artifact.finalChecksumSha256!,
    };
  }
}
