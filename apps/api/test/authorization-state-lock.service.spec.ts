import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { AuthorizationStateLockService } from '../src/authorization/services/authorization-state-lock.service.js';

describe('AuthorizationStateLockService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('executes the void-returning advisory lock without Prisma result deserialization', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ set_config: '5000ms' }]),
      $executeRaw: vi.fn().mockResolvedValue(1),
    } as any;

    await expect(
      AuthorizationStateLockService.acquire(tx, {
        operation: 'access_control.assign_role_permissions',
      }),
    ).resolves.toBeUndefined();

    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(tx.$executeRaw.mock.calls[0][0].sql).toContain(
      'pg_advisory_xact_lock(4543575, 1)',
    );
  });

  it('uses only the TransactionClient supplied for the active mutation', async () => {
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockResolvedValue(1),
    } as any;
    const otherTx = {
      $queryRaw: vi.fn(),
      $executeRaw: vi.fn(),
    } as any;

    await AuthorizationStateLockService.acquire(tx, {
      operation: 'access_control.assign_role_permissions',
    });

    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(otherTx.$queryRaw).not.toHaveBeenCalled();
    expect(otherTx.$executeRaw).not.toHaveBeenCalled();
  });

  it('rolls back the transaction and releases its transaction-scoped lock on callback failure', async () => {
    let lockHeld = false;
    const rollback = vi.fn(() => {
      lockHeld = false;
    });
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn(async () => {
        lockHeld = true;
        return 1;
      }),
    } as any;
    const transaction = async (
      callback: (client: typeof tx) => Promise<never>,
    ) => {
      try {
        return await callback(tx);
      } catch (error) {
        rollback();
        throw error;
      }
    };

    await expect(
      transaction(async (client) => {
        await AuthorizationStateLockService.acquire(client, {
          operation: 'access_control.assign_role_permissions',
        });
        throw new Error('mutation failed');
      }),
    ).rejects.toThrow('mutation failed');

    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(rollback).toHaveBeenCalledOnce();
    expect(lockHeld).toBe(false);
  });

  it('logs safe structured failure details and remains fail-closed', async () => {
    const originalError = Object.assign(
      new Error(
        'canceling statement: password=hunter2 DATABASE_URL=postgres://user:pw@db/edw Bearer abc.def.ghi',
      ),
      { code: '55P03' },
    );
    const queryRaw = vi.fn().mockResolvedValue([]);
    const executeRaw = vi.fn().mockRejectedValue(originalError);
    const loggerError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const tx = { $queryRaw: queryRaw, $executeRaw: executeRaw } as any;

    let thrown: unknown;
    try {
      await AuthorizationStateLockService.acquire(tx, {
        operation: 'access_control.assign_role_permissions',
        requestId: 'req-123',
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ServiceUnavailableException);
    expect((thrown as ServiceUnavailableException).getStatus()).toBe(503);
    expect((thrown as Error).message).toContain(
      'Perubahan akses sedang diproses atau koordinasi database tidak tersedia.',
    );
    expect((thrown as Error & { cause?: unknown }).cause).toBe(originalError);
    expect(queryRaw).toHaveBeenCalledOnce();
    expect(executeRaw).toHaveBeenCalledOnce();

    const log = JSON.parse(loggerError.mock.calls[0][0] as string);
    expect(log).toMatchObject({
      event: 'authorization_state_lock_acquire_failed',
      operation: 'access_control.assign_role_permissions',
      requestId: 'req-123',
      errorName: 'Error',
      postgresCode: '55P03',
    });
    expect(log.durationMs).toEqual(expect.any(Number));
    expect(log.errorMessage).toContain('password=[REDACTED]');
    expect(log.errorMessage).toContain('DATABASE_URL=[REDACTED]');
    expect(log.errorMessage).not.toContain('hunter2');
    expect(log.errorMessage).not.toContain('postgres://');
    expect(log.errorMessage).not.toContain('abc.def.ghi');
  });

  it('preserves the 503 when the Nest logger itself throws', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {
      throw new Error('logger unavailable');
    });
    const fallback = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([]),
      $executeRaw: vi.fn().mockRejectedValue(new Error('lock timeout')),
    } as any;

    await expect(
      AuthorizationStateLockService.acquire(tx, {
        operation: 'access_control.assign_role_permissions',
      }),
    ).rejects.toMatchObject({
      message:
        'Perubahan akses sedang diproses atau koordinasi database tidak tersedia. Silakan coba kembali.',
      status: 503,
    });
    expect(fallback).toHaveBeenCalledOnce();
  });
});
