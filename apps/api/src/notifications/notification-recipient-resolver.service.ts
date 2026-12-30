import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service.js';

export const DOCUMENT_CONTROL_ROLE_CODE = 'DOCUMENT_CONTROL';

@Injectable()
export class NotificationRecipientResolverService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolve seluruh user aktif dengan role DOCUMENT_CONTROL.
   * Mengikuti cakupan global getIncomingRequests() (tanpa filter department).
   */
  async resolveDocumentControlRecipients(): Promise<string[]> {
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        userRoles: {
          some: {
            role: {
              code: DOCUMENT_CONTROL_ROLE_CODE,
            },
          },
        },
      },
      select: { id: true },
    });

    return deduplicateIds(users.map((user) => user.id));
  }

  /**
   * Resolve hanya user yang ada dan berstatus aktif berdasarkan daftar ID.
   * Hasil selalu terdeduplikasi.
   */
  async resolveActiveUsers(
    userIds: Array<string | null | undefined>,
  ): Promise<string[]> {
    const uniqueIds = deduplicateIds(userIds);
    if (uniqueIds.length === 0) {
      return [];
    }

    const users = await this.prisma.user.findMany({
      where: {
        id: { in: uniqueIds },
        isActive: true,
      },
      select: { id: true },
    });

    return deduplicateIds(users.map((user) => user.id));
  }

  /**
   * Resolve Document Control reviewer yang ditugaskan jika masih aktif.
   * Jika tidak ada / sudah nonaktif, fallback ke seluruh DOCUMENT_CONTROL aktif.
   */
  async resolveAssignedOrDocumentControlFallback(
    assignedUserId: string | null | undefined,
  ): Promise<string[]> {
    if (assignedUserId) {
      const activeAssigned = await this.resolveActiveUsers([assignedUserId]);
      if (activeAssigned.length > 0) {
        return activeAssigned;
      }
    }

    return this.resolveDocumentControlRecipients();
  }

  /**
   * Resolve seluruh penerima penyelesaian tanda tangan (requester, DC, dan signer terkait).
   * Seluruh ID difilter aktif dan terdeduplikasi.
   */
  async resolveCompletionRecipients(params: {
    requesterId?: string | null;
    reviewedById?: string | null;
    signerUserIds?: Array<string | null | undefined>;
  }): Promise<string[]> {
    return this.resolveActiveUsers([
      params.requesterId,
      params.reviewedById,
      ...(params.signerUserIds ?? []),
    ]);
  }
}

function deduplicateIds(ids: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}
