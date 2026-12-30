import { describe, expect, it, vi } from 'vitest';

import {
  DOCUMENT_CONTROL_ROLE_CODE,
  NotificationRecipientResolverService,
} from './notification-recipient-resolver.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

function createResolver() {
  const findMany = vi.fn();
  const prisma = {
    user: {
      findMany,
    },
  } as unknown as PrismaService;

  const resolver = new NotificationRecipientResolverService(prisma);
  return { resolver, findMany };
}

describe('NotificationRecipientResolverService', () => {
  it('resolves all active DOCUMENT_CONTROL users globally without department filter and deduplicates IDs', async () => {
    const { resolver, findMany } = createResolver();
    findMany.mockResolvedValue([
      { id: 'dc-1' },
      { id: 'dc-2' },
      { id: 'dc-1' },
    ]);

    const result = await resolver.resolveDocumentControlRecipients();

    expect(findMany).toHaveBeenCalledWith({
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
    expect(result).toEqual(['dc-1', 'dc-2']);
  });

  it('filters out null/empty IDs and returns only unique active users', async () => {
    const { resolver, findMany } = createResolver();
    findMany.mockResolvedValue([{ id: 'user-1' }, { id: 'user-3' }]);

    const result = await resolver.resolveActiveUsers([
      'user-1',
      null,
      '  ',
      'user-1',
      'user-2',
      'user-3',
      undefined,
    ]);

    expect(findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['user-1', 'user-2', 'user-3'] },
        isActive: true,
      },
      select: { id: true },
    });
    expect(result).toEqual(['user-1', 'user-3']);
  });

  it('returns empty array without querying database when no valid IDs are provided', async () => {
    const { resolver, findMany } = createResolver();

    const result = await resolver.resolveActiveUsers([null, undefined, '']);

    expect(findMany).not.toHaveBeenCalled();
    expect(result).toEqual([]);
  });

  it('uses assigned Document Control reviewer when active', async () => {
    const { resolver, findMany } = createResolver();
    findMany.mockResolvedValueOnce([{ id: 'dc-assigned' }]);

    const result =
      await resolver.resolveAssignedOrDocumentControlFallback('dc-assigned');

    expect(result).toEqual(['dc-assigned']);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('falls back to all active Document Control users when assigned reviewer is missing or inactive', async () => {
    const { resolver, findMany } = createResolver();
    findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'dc-pool-1' }, { id: 'dc-pool-2' }]);

    const result =
      await resolver.resolveAssignedOrDocumentControlFallback('dc-inactive');

    expect(result).toEqual(['dc-pool-1', 'dc-pool-2']);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('deduplicates requester, Document Control reviewer, and signers for completion notifications', async () => {
    const { resolver, findMany } = createResolver();
    findMany.mockResolvedValue([
      { id: 'req-1' },
      { id: 'dc-1' },
      { id: 'signer-1' },
    ]);

    const result = await resolver.resolveCompletionRecipients({
      requesterId: 'req-1',
      reviewedById: 'dc-1',
      signerUserIds: ['signer-1', 'req-1', null],
    });

    expect(findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['req-1', 'dc-1', 'signer-1'] },
        isActive: true,
      },
      select: { id: true },
    });
    expect(result).toEqual(['req-1', 'dc-1', 'signer-1']);
  });
});
