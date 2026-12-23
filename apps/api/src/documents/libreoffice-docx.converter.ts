import { spawn, type ChildProcess } from 'node:child_process';
import { open, stat, unlink } from 'node:fs/promises';
import { basename, join, parse } from 'node:path';

import {
  GatewayTimeoutException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { pathToFileURL } from 'node:url';

export const DOCX_TO_PDF_CONVERTER = 'DOCX_TO_PDF_CONVERTER';

export interface DocxConversionRequest {
  inputDocxPath: string;
  outputDirectory: string;
  profileDirectory: string;
  timeoutMs: number;
}

export interface DocxConversionResult {
  pdfPath: string;
  converterName: string;
  converterVersion: string;
}

export interface DocxToPdfConverter {
  convert(request: DocxConversionRequest): Promise<DocxConversionResult>;
}

export type ConverterProcessFailureReason =
  'NOT_FOUND' | 'TIMEOUT' | 'FAILED' | 'OUTPUT_INVALID' | 'OUTPUT_LIMIT';

export interface ConverterProcessDiagnostics {
  durationMs: number;
  timeoutMs: number;
  exitCode: number | null;
  stderr: string;
}

export interface ConverterProcessResult extends ConverterProcessDiagnostics {
  stdout: string;
}

export class ConverterProcessError extends Error {
  constructor(
    readonly reason: ConverterProcessFailureReason,
    readonly diagnostics: ConverterProcessDiagnostics = {
      durationMs: 0,
      timeoutMs: 0,
      exitCode: null,
      stderr: '',
    },
  ) {
    super(`DOCX converter process failed: ${reason}`);
    this.name = 'ConverterProcessError';
  }
}

export async function executeConverterProcess(
  binary: string,
  args: string[],
  timeoutMs: number,
  maxBuffer: number,
): Promise<ConverterProcessResult> {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(binary, args, {
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      reject(makeProcessError('FAILED', startedAt, timeoutMs, null, ''));
      return;
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let outputLimitExceeded = false;
    let spawnError: NodeJS.ErrnoException | undefined;
    let termination: Promise<void> | undefined;

    const stop = (): Promise<void> => {
      termination ??= terminateProcessTree(child);
      return termination;
    };
    const collect = (current: string, chunk: Buffer): string => {
      const next = current + chunk.toString('utf8');
      if (Buffer.byteLength(next, 'utf8') > maxBuffer) {
        outputLimitExceeded = true;
        void stop();
        return next.slice(0, maxBuffer);
      }
      return next;
    };

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = collect(stdout, chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = collect(stderr, chunk);
    });
    child.once('error', (error: NodeJS.ErrnoException) => {
      spawnError = error;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      void stop();
    }, timeoutMs);

    child.once('close', async (exitCode) => {
      clearTimeout(timer);
      await termination?.catch(() => undefined);
      const diagnostics = {
        durationMs: Date.now() - startedAt,
        timeoutMs,
        exitCode,
        stderr: sanitizeConverterStderr(stderr),
      };

      if (spawnError?.code === 'ENOENT') {
        reject(new ConverterProcessError('NOT_FOUND', diagnostics));
      } else if (timedOut) {
        reject(new ConverterProcessError('TIMEOUT', diagnostics));
      } else if (outputLimitExceeded) {
        reject(new ConverterProcessError('OUTPUT_LIMIT', diagnostics));
      } else if (spawnError || exitCode !== 0) {
        reject(new ConverterProcessError('FAILED', diagnostics));
      } else {
        resolve({ ...diagnostics, stdout });
      }
    });
  });
}

function makeProcessError(
  reason: ConverterProcessFailureReason,
  startedAt: number,
  timeoutMs: number,
  exitCode: number | null,
  stderr: string,
): ConverterProcessError {
  return new ConverterProcessError(reason, {
    durationMs: Date.now() - startedAt,
    timeoutMs,
    exitCode,
    stderr: sanitizeConverterStderr(stderr),
  });
}

async function terminateProcessTree(child: ChildProcess): Promise<void> {
  if (!child.pid) return;

  if (process.platform === 'win32') {
    await new Promise<void>((resolve) => {
      const killer = spawn(
        'taskkill',
        ['/PID', String(child.pid), '/T', '/F'],
        {
          windowsHide: true,
          stdio: 'ignore',
        },
      );
      let settled = false;
      const finish = (fallbackKill: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(killTimer);
        if (fallbackKill) child.kill('SIGKILL');
        resolve();
      };
      const killTimer = setTimeout(() => finish(true), 3_000);
      killTimer.unref();
      killer.once('error', () => {
        finish(true);
      });
      killer.once('close', (exitCode) => {
        finish(exitCode !== 0);
      });
    });
    return;
  }

  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

export function sanitizeConverterStderr(value: string): string {
  return value
    .replace(/\b[A-Za-z]:\\[^\r\n]*/g, '[redacted path]')
    .replace(/(?:^|\s)\/(?:[^\s:]*)/gm, ' [redacted path]')
    .replace(
      /(password|token|secret|credential|authorization)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[redacted]',
    )
    .slice(0, 1_000);
}

@Injectable()
export class LibreOfficeDocxConverter implements DocxToPdfConverter {
  private readonly logger = new Logger(LibreOfficeDocxConverter.name);
  private cachedVersion?: string;
  private versionPromise?: Promise<string>;

  constructor(private readonly configService: ConfigService) {}

  async convert(request: DocxConversionRequest): Promise<DocxConversionResult> {
    const binary = this.configService.get<string>(
      'DOCX_CONVERTER_BINARY',
      'soffice',
    );

    const timeoutMs = positiveInteger(
      this.configService.get<string>('DOCX_CONVERSION_TIMEOUT_MS'),
      request.timeoutMs,
    );

    const inputName = basename(request.inputDocxPath);

    if (!/\.docx$/i.test(inputName)) {
      throw new ServiceUnavailableException(
        'DOCX conversion requires a .docx input file.',
      );
    }

    const outputFileName = `${parse(inputName).name}.pdf`;
    const pdfPath = join(request.outputDirectory, outputFileName);

    const version = await this.getVersion(binary, timeoutMs);

    // Prevent an earlier conversion result from being mistaken
    // for the output of the current conversion.
    await this.removePreviousOutput(pdfPath);

    const profileUrl = pathToFileURL(request.profileDirectory).href;

    const args = [
      '--headless',
      '--nologo',
      '--nodefault',
      '--nofirststartwizard',
      `-env:UserInstallation=${profileUrl}`,
      '--convert-to',
      'pdf:writer_pdf_Export',
      '--outdir',
      request.outputDirectory,
      request.inputDocxPath,
    ];

    try {
      await executeConverterProcess(binary, args, timeoutMs, 128 * 1024);
    } catch (error) {
      this.throwOperationalError(error, timeoutMs);
    }

    await this.validatePdfOutput(pdfPath);

    return {
      pdfPath,
      converterName: 'LibreOffice',
      converterVersion: version,
    };
  }

  private async removePreviousOutput(pdfPath: string): Promise<void> {
    try {
      await unlink(pdfPath);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'ENOENT'
      ) {
        throw new ServiceUnavailableException(
          'Unable to prepare DOCX conversion output.',
        );
      }
    }
  }

  private async validatePdfOutput(pdfPath: string): Promise<void> {
    try {
      const fileStats = await stat(pdfPath);

      if (!fileStats.isFile() || fileStats.size < 5) {
        throw new ConverterProcessError('OUTPUT_INVALID');
      }

      const fileHandle = await open(pdfPath, 'r');

      try {
        const header = Buffer.alloc(5);
        const { bytesRead } = await fileHandle.read(header, 0, 5, 0);

        if (bytesRead !== 5 || header.toString('ascii') !== '%PDF-') {
          throw new ConverterProcessError('OUTPUT_INVALID');
        }
      } finally {
        await fileHandle.close();
      }
    } catch (error) {
      if (error instanceof ConverterProcessError) {
        throw new ServiceUnavailableException(
          'LibreOffice did not produce a valid PDF document.',
        );
      }

      this.logger.error(
        `PDF output validation failed: ${
          error instanceof Error ? error.name : 'unknown error'
        }`,
      );

      throw new ServiceUnavailableException(
        'DOCX conversion output could not be validated.',
      );
    }
  }

  private async getVersion(binary: string, timeoutMs: number): Promise<string> {
    if (this.cachedVersion) {
      return this.cachedVersion;
    }

    if (this.versionPromise) return this.versionPromise;

    this.versionPromise = this.readVersion(binary, timeoutMs);
    try {
      return await this.versionPromise;
    } catch (error) {
      this.versionPromise = undefined;
      throw error;
    }
  }

  private async readVersion(
    binary: string,
    timeoutMs: number,
  ): Promise<string> {
    try {
      const output = await executeConverterProcess(
        binary,
        ['--version'],
        Math.min(timeoutMs, 10_000),
        16 * 1024,
      );

      const versionLine = output.stdout.trim().split(/\r?\n/, 1)[0];
      const version = versionLine?.match(/LibreOffice\s+([^\s]+)/i)?.[1];

      if (!version) {
        throw new ConverterProcessError('FAILED', {
          durationMs: output.durationMs,
          timeoutMs: output.timeoutMs,
          exitCode: output.exitCode,
          stderr: output.stderr,
        });
      }

      this.cachedVersion = version;
      return version;
    } catch (error) {
      this.throwOperationalError(error, Math.min(timeoutMs, 10_000));
    }
  }

  private throwOperationalError(error: unknown, timeoutMs: number): never {
    const processError = error instanceof ConverterProcessError ? error : null;
    const reason = processError?.reason ?? 'FAILED';
    const diagnostics = processError?.diagnostics ?? {
      durationMs: 0,
      timeoutMs,
      exitCode: null,
      stderr: '',
    };
    this.logger.error(
      JSON.stringify({
        event: 'docx_converter_process_failed',
        reason,
        durationMs: diagnostics.durationMs,
        timeoutMs: diagnostics.timeoutMs,
        exitCode: diagnostics.exitCode,
        stderr: diagnostics.stderr,
      }),
    );

    if (reason === 'NOT_FOUND') {
      this.logger.error('Configured DOCX converter binary is unavailable.');

      throw new ServiceUnavailableException(
        'DOCX conversion is unavailable. Install LibreOffice on the API host or set DOCX_CONVERTER_BINARY to its executable path.',
      );
    }

    if (reason === 'TIMEOUT') {
      throw new GatewayTimeoutException(
        `DOCX converter timed out after ${timeoutMs} ms.`,
      );
    }

    if (reason === 'OUTPUT_INVALID' || reason === 'OUTPUT_LIMIT') {
      throw new ServiceUnavailableException(
        'LibreOffice produced an invalid PDF output.',
      );
    }

    this.logger.error('DOCX converter process failed.');

    throw new ServiceUnavailableException(
      'DOCX conversion failed. Check the LibreOffice installation and document compatibility.',
    );
  }
}

function positiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;

  const parsed = Number(value);

  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
