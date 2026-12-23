
import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  stat,
  unlink,
} from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const PDF_MAGIC = Buffer.from('%PDF-');
const DEFAULT_MAX_FINAL_PDF_BYTES = 200 * 1024 * 1024;
const ORPHAN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface StoredFinalPdf {
  storageKey: string;
  fileName: string;
  mimeType: 'application/pdf';
  fileSize: bigint;
  checksumSha256: string;
}

@Injectable()
export class ArtifactStorageService {
  private readonly logger = new Logger(ArtifactStorageService.name);

  constructor(private readonly config: ConfigService) {}

  async storeFinalPdf(
    bytes: Buffer,
    expectedChecksumSha256: string,
  ): Promise<StoredFinalPdf> {
    if (
      !bytes.length ||
      bytes.length > this.maxFinalPdfBytes() ||
      !bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC) ||
      sha256(bytes) !== expectedChecksumSha256
    ) {
      throw new BadRequestException(
        'Final PDF failed private storage validation.',
      );
    }

    const now = new Date();
    const relativeDirectory = join(
      'signature-document-artifacts',
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, '0'),
    );

    const fileName = `signature-${randomUUID()}.pdf`;
    const storageKey = join(relativeDirectory, fileName).replace(/\\/g, '/');

    const root = this.storageRoot();
    const destinationDirectory = resolve(
      root,
      ...relativeDirectory.split('/'),
    );

    await mkdir(destinationDirectory, {
      recursive: true,
      mode: 0o700,
    });
    await chmod(destinationDirectory, 0o700);

    const [realRoot, realDirectory] = await Promise.all([
      realpath(root).catch(() => null),
      realpath(destinationDirectory).catch(() => null),
    ]);

    if (
      !realRoot ||
      !realDirectory ||
      !realDirectory.startsWith(`${realRoot}${sep}`)
    ) {
      throw new BadRequestException(
        'Artifact storage directory is invalid.',
      );
    }

    const destinationPath = resolve(root, ...storageKey.split('/'));

    let created = false;
    let handle: Awaited<ReturnType<typeof open>> | undefined;

    try {
      handle = await open(destinationPath, 'wx', 0o600);
      created = true;

      await handle.writeFile(bytes);
      await handle.sync();
      await handle.close();
      handle = undefined;

      const persistedBytes = await readFile(destinationPath);
      const checksumSha256 = sha256(persistedBytes);

      if (
        persistedBytes.length !== bytes.length ||
        checksumSha256 !== expectedChecksumSha256 ||
        !persistedBytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
      ) {
        throw new Error('Persisted final PDF integrity verification failed.');
      }

      return {
        storageKey,
        fileName,
        mimeType: 'application/pdf',
        fileSize: BigInt(persistedBytes.length),
        checksumSha256,
      };
    } catch (error) {
      this.logger.error(
        'Failed to store final PDF.',
        error instanceof Error ? error.stack : String(error),
      );

      await handle?.close().catch(() => undefined);

      if (created) {
        await unlink(destinationPath).catch(() => undefined);
      }

      throw new BadGatewayException(
        'Final PDF could not be written to private storage.',
      );
    }
  }

  async readPrivateFile(
    storageKey: string,
    maxSize = this.maxFinalPdfBytes(),
  ): Promise<Buffer> {
    const path = await this.resolvePrivatePath(storageKey);

    const fileStat = await stat(path).catch(() => null);

    if (
      !fileStat?.isFile() ||
      fileStat.size <= 0 ||
      fileStat.size > maxSize
    ) {
      throw new BadRequestException(
        'Private artifact file has an invalid size.',
      );
    }

    const bytes = await readFile(path);

    if (
      bytes.length <= 0 ||
      bytes.length > maxSize ||
      !bytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)
    ) {
      throw new BadRequestException(
        'Private artifact file is not a valid PDF.',
      );
    }

    return bytes;
  }

  async removePrivateFile(storageKey: string): Promise<void> {
    const path = await this.resolvePrivatePath(storageKey).catch(
      (error: unknown) => {
        if (error instanceof NotFoundException) return null;
        throw error;
      },
    );

    if (path) {
      await unlink(path).catch((error: unknown) => {
        this.logger.warn(
          `Could not remove private artifact file: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    }
  }

  async removeOldOrphans(
    referencedKeys: ReadonlySet<string>,
  ): Promise<number> {
    const cutoff = Date.now() - ORPHAN_RETENTION_MS;
    let removed = 0;

    for (const directory of [
      'normalized-documents',
      'signature-document-artifacts',
    ]) {
      removed += await this.removeOrphansInDirectory(
        directory,
        referencedKeys,
        cutoff,
      );
    }

    return removed;
  }

  private async removeOrphansInDirectory(
    directoryKey: string,
    referencedKeys: ReadonlySet<string>,
    cutoff: number,
  ): Promise<number> {
    const root = this.storageRoot();
    const directoryPath = resolve(root, directoryKey);

    const realRoot = await realpath(root).catch(() => null);
    const realDirectory = await realpath(directoryPath).catch(() => null);

    if (
      !realRoot ||
      !realDirectory ||
      !realDirectory.startsWith(`${realRoot}${sep}`)
    ) {
      return 0;
    }

    const walk = async (currentPath: string): Promise<number> => {
      let removed = 0;

      const entries = await readdir(currentPath, {
        withFileTypes: true,
      }).catch(() => []);

      for (const entry of entries) {
        const entryPath = join(currentPath, entry.name);
        const info = await lstat(entryPath).catch(() => null);

        if (!info || info.isSymbolicLink()) continue;

        if (info.isDirectory()) {
          removed += await walk(entryPath);
          continue;
        }

        if (
          !info.isFile() ||
          info.mtimeMs >= cutoff ||
          !entry.name.toLowerCase().endsWith('.pdf')
        ) {
          continue;
        }

        const storageKey = entryPath
          .slice(realRoot.length + 1)
          .split(sep)
          .join('/');

        if (referencedKeys.has(storageKey)) continue;

        try {
          await unlink(entryPath);
          removed += 1;
        } catch (error) {
          this.logger.warn(
            `Could not remove orphan PDF: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }

      return removed;
    };

    return walk(realDirectory);
  }

  private async resolvePrivatePath(storageKey: string): Promise<string> {
    if (
      typeof storageKey !== 'string' ||
      !storageKey ||
      isAbsolute(storageKey) ||
      storageKey.includes('\\') ||
      storageKey
        .split('/')
        .some(
          (segment) =>
            !segment || segment === '.' || segment === '..',
        )
    ) {
      throw new BadRequestException('Private storage key is invalid.');
    }

    const root = this.storageRoot();
    const target = resolve(root, ...storageKey.split('/'));

    if (!target.startsWith(`${root}${sep}`)) {
      throw new BadRequestException('Private storage key is invalid.');
    }

    const [realRoot, realTarget] = await Promise.all([
      realpath(root).catch(() => null),
      realpath(target).catch(() => null),
    ]);

    if (
      !realRoot ||
      !realTarget ||
      !realTarget.startsWith(`${realRoot}${sep}`)
    ) {
      throw new NotFoundException(
        'Private artifact file was not found.',
      );
    }

    return realTarget;
  }

  private storageRoot(): string {
    return resolve(
      this.config.get<string>('SIGNATURE_PRIVATE_STORAGE_ROOT') ??
        resolve(process.cwd(), 'storage'),
    );
  }

  private maxFinalPdfBytes(): number {
    const configured = Number(
      this.config.get<string>('PDF_FINALIZER_MAX_OUTPUT_BYTES') ??
        DEFAULT_MAX_FINAL_PDF_BYTES,
    );

    return Number.isSafeInteger(configured) && configured > 0
      ? configured
      : DEFAULT_MAX_FINAL_PDF_BYTES;
  }
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
