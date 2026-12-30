import { Worker } from 'node:worker_threads';

import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export const OPENDOC_DOCX_TO_PDF_CONVERTER = Symbol(
  'OPENDOC_DOCX_TO_PDF_CONVERTER',
);

export interface OpenDocDocxConversionRequest {
  docxBytes: Buffer;
  timeoutMs: number;
}

export interface OpenDocDocxConversionResult {
  pdfBytes: Buffer;
  converterName: 'OpenDoc';
  converterVersion: string;
}

export interface OpenDocDocxConverter {
  convert(
    request: OpenDocDocxConversionRequest,
  ): Promise<OpenDocDocxConversionResult>;
}

interface WorkerSuccess {
  ok: true;
  pdfBytes: Uint8Array;
  converterVersion?: string;
}

interface WorkerFailure {
  ok: false;
  name?: string;
  code?: string;
  message?: string;
}

type WorkerMessage = WorkerSuccess | WorkerFailure;

const PDF_MAGIC = Buffer.from('%PDF-');
const WORKER_SOURCE = `
import { parentPort, workerData } from 'node:worker_threads';

let doc;
let response;

try {
  const module = await import(workerData.moduleUrl);
  const rawBytes = workerData.docxBytes;
  const bytes = rawBytes instanceof Uint8Array
    ? rawBytes
    : rawBytes instanceof ArrayBuffer
      ? new Uint8Array(rawBytes)
      : ArrayBuffer.isView(rawBytes)
        ? new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
        : rawBytes;
  doc = module.Document.open(bytes);
  const pdfBytes = doc.toPdf();
  const converterVersion =
    typeof module.version === 'function' ? module.version() : 'unknown';
  response = { ok: true, pdfBytes, converterVersion };
} catch (error) {
  response = {
    ok: false,
    name: error?.name ?? 'Error',
    code: error?.code,
    message: error?.message ?? String(error),
  };
} finally {
  if (doc) {
    try {
      doc.free();
    } catch {}
  }
}

parentPort.postMessage(response);
`;

function sanitizeErrorMessage(message: string | undefined): string {
  return (message ?? '')
    .replace(/\b[A-Za-z]:\\[^\r\n]*/g, '[redacted path]')
    .replace(/(?:^|\s)\/(?:[^\s:]*)/gm, ' [redacted path]')
    .replace(
      /(password|token|secret|credential|authorization|database_url)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[redacted]',
    )
    .slice(0, 500);
}

function resolveOpenDocNodeModuleUrl(): string {
  const meta = import.meta as ImportMeta & {
    resolve?: (specifier: string) => string;
  };
  try {
    if (typeof meta.resolve === 'function') {
      return meta.resolve('@casualoffice/opendoc/node');
    }
  } catch {
    // Fall through to the repository-local package path.
  }
  return new URL(
    '../../../../opendoc/packages/opendoc/src/node.js',
    import.meta.url,
  ).href;
}

@Injectable()
export class OpenDocDocxToPdfConverter implements OpenDocDocxConverter {
  private readonly logger = new Logger(OpenDocDocxToPdfConverter.name);

  async convert(
    request: OpenDocDocxConversionRequest,
  ): Promise<OpenDocDocxConversionResult> {
    if (!Buffer.isBuffer(request?.docxBytes) || request.docxBytes.length === 0) {
      throw new BadRequestException('DOCX input for PDF flattening is empty.');
    }

    const timeoutMs = request.timeoutMs;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
      throw new BadRequestException('OpenDoc DOCX conversion timeout is invalid.');
    }

    let worker: Worker;
    try {
      worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: {
          moduleUrl: resolveOpenDocNodeModuleUrl(),
          docxBytes: request.docxBytes,
        },
      });
    } catch (error) {
      this.logger.error(
        `Unable to start OpenDoc DOCX conversion worker: ${sanitizeErrorMessage(
          error instanceof Error ? error.message : undefined,
        )}`,
      );
      throw new ServiceUnavailableException(
        'OpenDoc DOCX to PDF conversion engine is not available on this server.',
      );
    }

    const result = await this.runWorker(worker, timeoutMs);
    const pdfBytes = Buffer.from(result.pdfBytes);
    if (
      pdfBytes.length === 0 ||
      !pdfBytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
    ) {
      this.logger.error('OpenDoc DOCX converter produced invalid PDF output.');
      throw new BadGatewayException('OpenDoc converter produced invalid PDF output.');
    }

    return {
      pdfBytes,
      converterName: 'OpenDoc',
      converterVersion: result.converterVersion ?? 'unknown',
    };
  }

  private runWorker(
    worker: Worker,
    timeoutMs: number,
  ): Promise<WorkerSuccess> {
    return new Promise<WorkerSuccess>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const finish = (): boolean => {
        if (settled) return false;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        worker.removeAllListeners();
        void worker.terminate().catch(() => undefined);
        return true;
      };

      timer = setTimeout(() => {
        if (!finish()) return;
        this.logger.error(
          `OpenDoc DOCX conversion timed out after ${timeoutMs} ms.`,
        );
        reject(
          new BadGatewayException('OpenDoc DOCX to PDF conversion timed out.'),
        );
      }, timeoutMs);
      timer.unref?.();

      worker.once('message', (message: WorkerMessage) => {
        if (!finish()) return;
        if (message.ok) {
          resolve(message);
          return;
        }
        reject(this.mapWorkerFailure(message));
      });

      worker.once('error', (error: NodeJS.ErrnoException) => {
        if (!finish()) return;
        const code = typeof error.code === 'string' ? error.code : undefined;
        this.logger.error(
          `OpenDoc DOCX conversion worker failed${
            code ? ` (${code})` : ''
          }: ${sanitizeErrorMessage(error.message)}`,
        );
        reject(
          this.isUnavailableCode(code)
            ? new ServiceUnavailableException(
                'OpenDoc DOCX to PDF conversion engine is not available on this server.',
              )
            : new BadGatewayException('OpenDoc DOCX to PDF conversion failed.'),
        );
      });

      worker.once('exit', (code) => {
        if (!finish()) return;
        this.logger.error(
          `OpenDoc DOCX conversion worker exited unexpectedly with code ${code}.`,
        );
        reject(new BadGatewayException('OpenDoc DOCX to PDF conversion failed.'));
      });
    });
  }

  private mapWorkerFailure(failure: WorkerFailure): Error {
    const code = typeof failure.code === 'string' ? failure.code : undefined;
    this.logger.error(
      `OpenDoc DOCX conversion failed (${failure.name ?? 'Error'}${
        code ? `/${code}` : ''
      }): ${sanitizeErrorMessage(failure.message)}`,
    );
    if (code === 'not-initialised' || this.isUnavailableCode(code)) {
      return new ServiceUnavailableException(
        'OpenDoc DOCX to PDF conversion engine is not available on this server.',
      );
    }
    return new BadGatewayException('OpenDoc DOCX to PDF conversion failed.');
  }

  private isUnavailableCode(code: string | undefined): boolean {
    return (
      code === 'ENOENT' ||
      code === 'ERR_MODULE_NOT_FOUND' ||
      code === 'MODULE_NOT_FOUND'
    );
  }
}
