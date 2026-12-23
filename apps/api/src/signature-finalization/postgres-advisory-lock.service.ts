import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Inject } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { FINALIZATION_RECONCILER_LOCK_KEY } from './signature-finalization.constants.js';

export const SIGNATURE_FINALIZATION_LOCK_POOL = Symbol('SIGNATURE_FINALIZATION_LOCK_POOL');

export interface AdvisoryLockLease {
  assertHeld(): Promise<void>;
  release(): Promise<void>;
}

/** Holds a session advisory lock on one checked-out PostgreSQL connection. */
@Injectable()
export class PostgresAdvisoryLockService implements OnModuleDestroy {
  constructor(@Inject(SIGNATURE_FINALIZATION_LOCK_POOL) private readonly pool: Pool) {}

  async tryAcquire(): Promise<AdvisoryLockLease | null> {
    const client = await this.pool.connect();
    let acquired = false;
    try {
      const result = await client.query<{ locked: boolean }>(
        'SELECT pg_try_advisory_lock($1, $2) AS locked',
        FINALIZATION_RECONCILER_LOCK_KEY,
      );
      acquired = result.rows[0]?.locked === true;
      if (!acquired) {
        client.release();
        return null;
      }
      let connectionError: Error | undefined;
      const onConnectionError = (error: Error) => { connectionError = error; };
      client.on('error', onConnectionError);
      return {
        assertHeld: async () => {
          if (connectionError) throw new Error('RECONCILER_ADVISORY_CONNECTION_LOST', { cause: connectionError });
          await this.assertLockHeld(client);
          if (connectionError) throw new Error('RECONCILER_ADVISORY_CONNECTION_LOST', { cause: connectionError });
        },
        release: () => this.releaseLock(client, onConnectionError, Boolean(connectionError)),
      };
    } catch (error) {
      // A failed lock query leaves session state uncertain; destroy this client.
      client.release(true);
      throw error;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  private async releaseLock(client: PoolClient, onConnectionError: (error: Error) => void, connectionLost: boolean): Promise<void> {
    let destroyClient = connectionLost;
    if (connectionLost) {
      client.removeListener('error', onConnectionError);
      client.release(true);
      return;
    }
    try {
      const result = await client.query<{ unlocked: boolean }>(
        'SELECT pg_advisory_unlock($1, $2) AS unlocked',
        FINALIZATION_RECONCILER_LOCK_KEY,
      );
      if (result.rows[0]?.unlocked !== true) {
        destroyClient = true;
        throw new Error('RECONCILER_ADVISORY_UNLOCK_NOT_HELD');
      }
    } catch (error) {
      destroyClient = true;
      throw error;
    } finally {
      // Destroying the PostgreSQL session also releases any session lock.
      client.removeListener('error', onConnectionError);
      client.release(destroyClient);
    }
  }

  private async assertLockHeld(client: PoolClient): Promise<void> {
    const result = await client.query<{ held: boolean }>(
      `SELECT EXISTS (
        SELECT 1 FROM pg_locks
        WHERE locktype = 'advisory' AND pid = pg_backend_pid()
          AND classid = $1::oid AND objid = $2::oid AND objsubid = 2 AND granted
      ) AS held`,
      FINALIZATION_RECONCILER_LOCK_KEY,
    );
    if (result.rows[0]?.held !== true) throw new Error('RECONCILER_ADVISORY_LOCK_LOST');
  }
}
