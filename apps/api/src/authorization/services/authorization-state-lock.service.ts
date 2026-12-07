import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';

/** Serializes authorization-state writers across API instances and CLI tasks. */
export class AuthorizationStateLockService {
  private static readonly LOCK_TIMEOUT = '5000ms';
  private static readonly logger = new Logger(
    AuthorizationStateLockService.name,
  );

  static async acquire(
    tx: Prisma.TransactionClient,
    context: { operation: string; requestId?: string },
  ): Promise<void> {
    const startedAt = Date.now();

    try {
      await tx.$queryRaw(
        Prisma.sql`SELECT set_config('lock_timeout', ${AuthorizationStateLockService.LOCK_TIMEOUT}, true)`,
      );
      // Shared lock key for every writer that can alter active admin capability.
      // Execute the SELECT without decoding its void result as a Prisma column.
      await tx.$executeRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(4543575, 1)`,
      );
    } catch (error) {
      const details = this.getSafeErrorDetails(error);
      const logEntry = {
        event: 'authorization_state_lock_acquire_failed',
        operation: context.operation,
        durationMs: Date.now() - startedAt,
        ...(context.requestId
          ? { requestId: this.safeRequestId(context.requestId) }
          : {}),
        ...details,
      };

      // Logging must never allow a protected mutation to proceed or replace its 503.
      try {
        this.logger.error(JSON.stringify(logEntry));
      } catch {
        try {
          console.error(JSON.stringify(logEntry));
        } catch {
          // Preserve fail-closed behavior even if the configured logger is broken.
        }
      }

      // Never let a protected mutation continue when coordination is unavailable.
      throw new ServiceUnavailableException(
        'Perubahan akses sedang diproses atau koordinasi database tidak tersedia. Silakan coba kembali.',
        { cause: error },
      );
    }
  }

  private static getSafeErrorDetails(error: unknown) {
    if (!(error instanceof Error)) {
      return {
        errorName: 'UnknownError',
        errorMessage: this.redact(String(error)),
      };
    }

    const code = (error as Error & { code?: unknown }).code;
    return {
      errorName: this.redact(error.name),
      errorMessage: this.redact(error.message),
      ...(typeof code === 'string' &&
      /^[0-9A-Z]{5}$/.test(code) &&
      !/^P\d{4}$/.test(code)
        ? { postgresCode: code }
        : {}),
    };
  }

  private static redact(value: string): string {
    return value
      .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
      .replace(/\b[a-z][\w+.-]*:\/\/[^\s"'`]+/gi, '[REDACTED_URL]')
      .replace(
        /\b(password|passwd|token|secret|authorization|database_url)\s*[:=]\s*[^\s,;]+/gi,
        '$1=[REDACTED]',
      )
      .replace(
        /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
        '[REDACTED_JWT]',
      )
      .slice(0, 1000);
  }

  private static safeRequestId(requestId: string): string {
    return /^[A-Za-z0-9._:-]{1,128}$/.test(requestId)
      ? requestId
      : '[REDACTED]';
  }
}
