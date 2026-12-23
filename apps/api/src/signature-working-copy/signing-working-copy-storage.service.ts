import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  stat,
  unlink,
} from 'node:fs/promises';
import { basename, isAbsolute, join, resolve, sep } from 'node:path';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const DEFAULT_MAX_DOCX_BYTES = 100 * 1024 * 1024;

export interface StoredSigningDocx {
  storageKey: string;
  checksumSha256: string;
  fileName: string;
  mimeType: string;
  fileSize: bigint;
}

export interface StoreSigningDocxInput {
  bytes: Buffer;
  fileName: string;
}

@Injectable()
export class SigningWorkingCopyStorageService {
  private readonly logger = new Logger(SigningWorkingCopyStorageService.name);

  constructor(private readonly config: ConfigService) {}

  async storeSigningDocx(
    input: StoreSigningDocxInput,
  ): Promise<StoredSigningDocx> {
    this.validateDocx(input.bytes);
    const fileName = this.normalizeFileName(input.fileName);

    const now = new Date();

    const relativeDirectory = join(
      'signing-working-copies',
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, '0'),
    );

    const storedFileName = `${randomUUID()}.docx`;
    const storageKey = `${relativeDirectory}/${storedFileName}`.replace(
      /\\/g,
      '/',
    );

    const root = this.storageRoot();

    const destinationDirectory = resolve(root, ...relativeDirectory.split('/'));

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
        'Signing working copy storage directory is invalid.',
      );
    }

    const destinationPath = resolve(root, ...storageKey.split('/'));

    let created = false;
    let handle: Awaited<ReturnType<typeof open>> | undefined;

    try {
      handle = await open(destinationPath, 'wx', 0o600);
      created = true;

      await handle.writeFile(input.bytes);
      await handle.sync();
      await handle.close();
      handle = undefined;

      const persistedBytes = await readFile(destinationPath);

      this.validateDocx(persistedBytes);

      const checksumSha256 = sha256(persistedBytes);

      if (
        persistedBytes.length !== input.bytes.length ||
        checksumSha256 !== sha256(input.bytes)
      ) {
        throw new Error(
          'Persisted signing DOCX integrity verification failed.',
        );
      }

      return {
        storageKey,
        checksumSha256,
        fileName,
        mimeType: DOCX_MIME_TYPE,
        fileSize: BigInt(persistedBytes.length),
      };
    } catch (error) {
      this.logger.error(
        'Failed to store signing DOCX.',
        error instanceof Error ? error.stack : String(error),
      );

      await handle?.close().catch(() => undefined);

      if (created) {
        await unlink(destinationPath).catch(() => undefined);
      }

      throw new BadGatewayException(
        'Signing working copy could not be written to private storage.',
      );
    }
  }

  async readSigningDocx(storageKey: string): Promise<Buffer> {
    const path = await this.resolvePrivatePath(storageKey);

    const fileStat = await stat(path).catch(() => null);

    if (
      !fileStat?.isFile() ||
      fileStat.size <= 0 ||
      fileStat.size > this.maxDocxBytes()
    ) {
      throw new BadRequestException(
        'Signing working copy has an invalid file size.',
      );
    }

    const bytes = await readFile(path);

    this.validateDocx(bytes);

    return bytes;
  }

  async removeSigningDocx(storageKey: string): Promise<void> {
    const path = await this.resolvePrivatePath(storageKey).catch(
      (error: unknown) => {
        if (error instanceof NotFoundException) return null;
        throw error;
      },
    );

    if (path) {
      await unlink(path).catch((error: unknown) => {
        this.logger.warn(
          `Could not remove signing DOCX: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    }
  }

  validateDocx(bytes: Buffer): void {
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length < ZIP_MAGIC.length ||
      bytes.length > this.maxDocxBytes() ||
      !bytes.subarray(0, ZIP_MAGIC.length).equals(ZIP_MAGIC)
    ) {
      throw new BadRequestException(
        'Signing working copy is not a valid DOCX ZIP file.',
      );
    }
  }

  private normalizeFileName(fileName: string): string {
    if (
      typeof fileName !== 'string' ||
      !fileName.trim() ||
      fileName.includes('/') ||
      fileName.includes('\\') ||
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u001f]/.test(fileName)
    ) {
      throw new BadRequestException('DOCX file name is invalid.');
    }

    const normalized = basename(fileName.trim());

    if (!normalized.toLowerCase().endsWith('.docx')) {
      throw new BadRequestException(
        'Signing working copy must use the DOCX extension.',
      );
    }

    return normalized.slice(0, 180);
  }

  private async resolvePrivatePath(storageKey: string): Promise<string> {
    if (
      typeof storageKey !== 'string' ||
      !storageKey ||
      isAbsolute(storageKey) ||
      storageKey.includes('\\') ||
      !storageKey.startsWith('signing-working-copies/') ||
      storageKey
        .split('/')
        .some((segment) => !segment || segment === '.' || segment === '..')
    ) {
      throw new BadRequestException(
        'Signing working copy storage key is invalid.',
      );
    }

    const root = this.storageRoot();
    const target = resolve(root, ...storageKey.split('/'));

    if (!target.startsWith(`${root}${sep}`)) {
      throw new BadRequestException(
        'Signing working copy storage key is invalid.',
      );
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
      throw new NotFoundException('Signing working copy was not found.');
    }

    const info = await lstat(realTarget);

    if (!info.isFile() || info.isSymbolicLink()) {
      throw new BadRequestException(
        'Signing working copy storage target is invalid.',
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

  private maxDocxBytes(): number {
    const configured = Number(
      this.config.get<string>('SIGNING_WORKING_COPY_MAX_BYTES') ??
        DEFAULT_MAX_DOCX_BYTES,
    );

    return Number.isSafeInteger(configured) && configured > 0
      ? configured
      : DEFAULT_MAX_DOCX_BYTES;
  }
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
