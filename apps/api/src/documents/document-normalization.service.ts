import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, isAbsolute, join, resolve, sep } from 'node:path';
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PDFDocument } from 'pdf-lib';

import {
  DOCX_TO_PDF_CONVERTER,
  type DocxToPdfConverter,
} from './libreoffice-docx.converter.js';
import { validateDocxBuffer } from './docx-validation.js';

export type DocxSourceOrigin = 'EDITOR' | 'EXTERNAL_UPLOAD';

export interface NormalizeDocxInput {
  sourceStorageKey: string;
  sourceFileName: string;
  expectedSourceChecksum: string;
  sourceOrigin: DocxSourceOrigin;
}

export interface NormalizeDocxResult {
  normalizedPdfStorageKey: string;
  normalizedPdfChecksumSha256: string;
  pageCount: number;
  pages: NormalizedPdfPageGeometry[];
  converterName: string;
  converterVersion: string;
  sourceChecksumSha256: string;
  sourceOrigin: DocxSourceOrigin;
}

export interface NormalizedPdfPageGeometry {
  pageIndex: number;
  width: number;
  height: number;
  rotation: number;
  cropBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

const DEFAULT_MAX_SOURCE_SIZE = 20 * 1024 * 1024;
const DEFAULT_MAX_OUTPUT_SIZE = 100 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 120_000;
const PDF_MAGIC = Buffer.from('%PDF-');
const HEX_SHA256 = /^[a-f0-9]{64}$/;

@Injectable()
export class DocumentNormalizationService {
  private readonly logger = new Logger(DocumentNormalizationService.name);

  constructor(
    private readonly configService: ConfigService,
    @Inject(DOCX_TO_PDF_CONVERTER)
    private readonly converter: DocxToPdfConverter,
  ) {}

  async normalizeDocx(input: NormalizeDocxInput): Promise<NormalizeDocxResult> {
    validateInput(input);

    const sourceStorageRoot = resolve(process.cwd(), 'storage');
    const normalizedStorageRoot = resolve(
      this.configService.get<string>('SIGNATURE_PRIVATE_STORAGE_ROOT') ??
        sourceStorageRoot,
    );
    const sourcePath = await this.resolvePrivateFile(
      sourceStorageRoot,
      input.sourceStorageKey,
    );
    const sourceInfo = await stat(sourcePath).catch(() => null);
    const maxSourceSize = positiveInteger(
      this.configService.get<string>('DOCX_NORMALIZATION_MAX_SOURCE_BYTES'),
      DEFAULT_MAX_SOURCE_SIZE,
    );

    if (!sourceInfo?.isFile()) {
      throw new NotFoundException('DOCX source snapshot was not found.');
    }
    if (sourceInfo.size === 0) {
      throw new BadRequestException('DOCX source snapshot is empty.');
    }
    if (sourceInfo.size > maxSourceSize) {
      throw new BadRequestException(
        `DOCX source exceeds the configured ${maxSourceSize}-byte limit.`,
      );
    }

    const sourceBytes = await readFile(sourcePath);
    if (sourceBytes.length > maxSourceSize) {
      throw new BadRequestException(
        `DOCX source exceeds the configured ${maxSourceSize}-byte limit.`,
      );
    }
    const sourceChecksumSha256 = sha256(sourceBytes);
    if (sourceChecksumSha256 !== input.expectedSourceChecksum) {
      throw new ConflictException(
        'DOCX source checksum does not match the stored snapshot checksum.',
      );
    }
    validateDocxBuffer(sourceBytes);

    const tempDirectory = await this.createPrivateTempDirectory();
    const tempInputPath = join(tempDirectory, 'source.docx');
    const tempPdfPath = join(tempDirectory, 'source.pdf');
    let outputPath: string | undefined;
    let outputHandle: Awaited<ReturnType<typeof open>> | undefined;
    let outputCreated = false;

    try {
      await writeFile(tempInputPath, sourceBytes, {
        flag: 'wx',
        mode: 0o600,
      });

      const profileDirectory = join(tempDirectory, 'libreoffice-profile');
      await ensurePrivateDirectory(profileDirectory);

      const conversion = await this.converter.convert({
        inputDocxPath: tempInputPath,
        outputDirectory: tempDirectory,
        profileDirectory,
        timeoutMs: positiveInteger(
          this.configService.get<string>('DOCX_CONVERSION_TIMEOUT_MS'),
          DEFAULT_TIMEOUT_MS,
        ),
      });

      const converterPdfPath = await this.resolveTempPdf(
        tempDirectory,
        conversion.pdfPath || tempPdfPath,
      );
      const pdfInfo = await stat(converterPdfPath).catch(() => null);
      const maxOutputSize = positiveInteger(
        this.configService.get<string>('DOCX_NORMALIZATION_MAX_OUTPUT_BYTES'),
        DEFAULT_MAX_OUTPUT_SIZE,
      );

      if (!pdfInfo?.isFile() || pdfInfo.size === 0) {
        throw new BadGatewayException(
          'LibreOffice did not produce a non-empty PDF file.',
        );
      }
      if (pdfInfo.size > maxOutputSize) {
        throw new BadGatewayException(
          'Normalized PDF exceeds the configured output size limit.',
        );
      }

      const pdfBytes = await readFile(converterPdfPath);
      if (!pdfBytes.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
        throw new BadGatewayException(
          'LibreOffice output does not have a valid PDF signature.',
        );
      }

      let pageCount: number;
      let pages: NormalizedPdfPageGeometry[];

      try {
        const pdf = await PDFDocument.load(pdfBytes);
        const pdfPages = pdf.getPages();

        pageCount = pdfPages.length;

        pages = pdfPages.map((page, pageIndex) => {
          const size = page.getSize();
          const rotation = page.getRotation().angle;
          const cropBox = page.getCropBox();

          return {
            pageIndex,
            width: size.width,
            height: size.height,
            rotation: ((rotation % 360) + 360) % 360,
            cropBox: {
              x: cropBox.x,
              y: cropBox.y,
              width: cropBox.width,
              height: cropBox.height,
            },
          };
        });
      } catch {
        throw new BadGatewayException(
          'LibreOffice output could not be parsed as a PDF.',
        );
      }

      const now = new Date();
      const relativeDirectory = join(
        'normalized-documents',
        String(now.getFullYear()),
        String(now.getMonth() + 1).padStart(2, '0'),
      );
      const outputDirectory = resolve(normalizedStorageRoot, relativeDirectory);
      await ensurePrivateDirectory(outputDirectory);

      const fileName = `${randomUUID()}.pdf`;
      outputPath = resolve(outputDirectory, fileName);
      const normalizedPdfStorageKey = join(relativeDirectory, fileName).replace(
        /\\/g,
        '/',
      );

      try {
        outputHandle = await open(outputPath, 'wx', 0o600);
        outputCreated = true;
        await outputHandle.writeFile(pdfBytes);
        await outputHandle.sync();
        await outputHandle.close();
        outputHandle = undefined;
      } catch {
        await outputHandle?.close().catch(() => undefined);
        outputHandle = undefined;
        if (outputCreated && outputPath) {
          await unlink(outputPath).catch(() => undefined);
          outputCreated = false;
        }
        throw new BadGatewayException(
          'Normalized PDF could not be saved to private storage.',
        );
      }

      const savedBytes = await readFile(outputPath);
      const normalizedPdfChecksumSha256 = sha256(savedBytes);

      return {
        normalizedPdfStorageKey,
        normalizedPdfChecksumSha256,
        pageCount,
        pages,
        converterName: conversion.converterName,
        converterVersion: conversion.converterVersion,
        sourceChecksumSha256,
        sourceOrigin: input.sourceOrigin,
      };
    } catch (error) {
      // Only remove an output file when this invocation successfully opened it.
      // An EEXIST result must never cause deletion of another job's file.
      await outputHandle?.close().catch(() => undefined);
      if (outputCreated && outputPath) {
        await unlink(outputPath).catch(() => undefined);
        outputCreated = false;
      }
      throw error;
    } finally {
      await rm(tempDirectory, { recursive: true, force: true }).catch(() => {
        this.logger.warn(
          'DOCX normalization temporary files could not be cleaned.',
        );
      });
    }
  }

  private async resolvePrivateFile(
    root: string,
    storageKey: string,
  ): Promise<string> {
    if (
      !storageKey ||
      isAbsolute(storageKey) ||
      storageKey.includes('\\') ||
      storageKey
        .split('/')
        .some((segment) => !segment || segment === '.' || segment === '..')
    ) {
      throw new BadRequestException('DOCX storage key is invalid.');
    }

    const targetPath = resolve(root, ...storageKey.split('/'));
    if (!targetPath.startsWith(`${root}${sep}`)) {
      throw new BadRequestException('DOCX storage key is invalid.');
    }

    const [realRoot, realTarget] = await Promise.all([
      realpath(root).catch(() => null),
      realpath(targetPath).catch(() => null),
    ]);
    if (
      !realRoot ||
      !realTarget ||
      !realTarget.startsWith(`${realRoot}${sep}`)
    ) {
      throw new NotFoundException('DOCX source snapshot was not found.');
    }
    return realTarget;
  }

  private async resolveTempPdf(
    tempDirectory: string,
    converterOutputPath: string,
  ): Promise<string> {
    const expectedPath = resolve(tempDirectory, 'source.pdf');
    const candidatePath = resolve(converterOutputPath);
    if (
      candidatePath !== expectedPath ||
      !candidatePath.startsWith(`${resolve(tempDirectory)}${sep}`)
    ) {
      throw new BadGatewayException(
        'DOCX converter returned an unexpected output location.',
      );
    }

    const [realTempDirectory, realPdfPath] = await Promise.all([
      realpath(tempDirectory).catch(() => null),
      realpath(candidatePath).catch(() => null),
    ]);
    if (
      !realTempDirectory ||
      !realPdfPath ||
      !realPdfPath.startsWith(`${realTempDirectory}${sep}`)
    ) {
      throw new BadGatewayException('LibreOffice did not produce a PDF file.');
    }
    return realPdfPath;
  }

  private async createPrivateTempDirectory(): Promise<string> {
    const configuredRoot = this.configService.get<string>(
      'DOCX_NORMALIZATION_TEMP_ROOT',
    );
    const root = configuredRoot ? resolve(configuredRoot) : tmpdir();
    await ensurePrivateDirectory(root);
    const directory = await mkdtemp(join(root, 'edw-docx-normalization-'));
    await chmod(directory, 0o700);
    return directory;
  }
}

function validateInput(input: NormalizeDocxInput): void {
  if (
    !input ||
    !['EDITOR', 'EXTERNAL_UPLOAD'].includes(input.sourceOrigin) ||
    !input.sourceFileName ||
    input.sourceFileName.includes('/') ||
    input.sourceFileName.includes('\\') ||
    extname(input.sourceFileName).toLowerCase() !== '.docx'
  ) {
    throw new BadRequestException('Only DOCX source files are supported.');
  }
  if (!HEX_SHA256.test(input.expectedSourceChecksum)) {
    throw new BadRequestException('Expected source checksum is invalid.');
  }
}

function positiveInteger(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function ensurePrivateDirectory(directory: string): Promise<void> {
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    const directoryInfo = await stat(directory).catch(() => null);
    if (!directoryInfo?.isDirectory()) throw error;
  }
  await chmod(directory, 0o700);
}
