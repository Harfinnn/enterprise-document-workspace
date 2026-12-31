import {
  Injectable,
  NotFoundException,
  BadRequestException,
  InternalServerErrorException,
  ForbiddenException,
  ConflictException,
  UnsupportedMediaTypeException,
  PayloadTooLargeException,
  UnprocessableEntityException,
} from '@nestjs/common';

import { join, resolve, sep, extname } from 'node:path';

import { PrismaService } from '../prisma/prisma.service.js';
import { UploadDocumentDto } from './dto/upload-document.dto.js';
import { UploadRevisionDto } from './dto/upload-revision.dto.js';

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  writeFile,
  unlink,
  copyFile,
  readFile,
  stat,
} from 'node:fs/promises';

import {
  DocumentWorkspaceType,
  DocumentStatus,
  DocumentClassification,
  ApprovalRequestStatus,
  SignatureRequestStatus,
  SignatureManagementReviewStatus,
  Prisma,
} from '../generated/prisma/client.js';
import { ShareDocumentDto } from './dto/share-document.dto.js';

import { AuditLogService } from '../audit/audit-log.service.js';

import { MarkObsoleteDto } from './dto/mark-obsolete.dto.js';
import { CompareDocumentVersionsDto } from './dto/compare-document-versions.dto.js';
import { normalizeRoleCode } from '../auth/role-code.js';

type ComparisonChange = {
  type: 'added' | 'removed' | 'modified' | 'unchanged';
  fromText: string | null;
  toText: string | null;
};

function diffDocumentParagraphs(fromText: string, toText: string) {
  const from = fromText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const to = toText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const summary = { added: 0, removed: 0, modified: 0, unchanged: 0 };

  // Bound memory and CPU for large files; the replacement block remains truthful
  // while avoiding quadratic work on adversarial paragraph counts.
  if (from.length * to.length > 1_500_000) {
    let prefix = 0;
    while (
      prefix < from.length &&
      prefix < to.length &&
      from[prefix] === to[prefix]
    )
      prefix++;
    let suffix = 0;
    while (
      suffix < from.length - prefix &&
      suffix < to.length - prefix &&
      from[from.length - 1 - suffix] === to[to.length - 1 - suffix]
    )
      suffix++;
    const changes: ComparisonChange[] = [];
    if (prefix) {
      summary.unchanged += prefix;
      changes.push({
        type: 'unchanged',
        fromText: from.slice(0, prefix).join('\n'),
        toText: to.slice(0, prefix).join('\n'),
      });
    }
    const removed = from.slice(prefix, from.length - suffix);
    const added = to.slice(prefix, to.length - suffix);
    if (removed.length && added.length) {
      summary.modified++;
      changes.push({
        type: 'modified',
        fromText: removed.join('\n'),
        toText: added.join('\n'),
      });
    } else if (removed.length) {
      summary.removed += removed.length;
      changes.push({
        type: 'removed',
        fromText: removed.join('\n'),
        toText: null,
      });
    } else if (added.length) {
      summary.added += added.length;
      changes.push({ type: 'added', fromText: null, toText: added.join('\n') });
    }
    if (suffix) {
      summary.unchanged += suffix;
      changes.push({
        type: 'unchanged',
        fromText: from.slice(from.length - suffix).join('\n'),
        toText: to.slice(to.length - suffix).join('\n'),
      });
    }
    return { summary, changes };
  }

  const columns = to.length + 1;
  const lcs = new Uint32Array((from.length + 1) * columns);
  for (let i = from.length - 1; i >= 0; i--) {
    for (let j = to.length - 1; j >= 0; j--) {
      const index = i * columns + j;
      lcs[index] =
        from[i] === to[j]
          ? lcs[(i + 1) * columns + j + 1] + 1
          : Math.max(lcs[(i + 1) * columns + j], lcs[i * columns + j + 1]);
    }
  }

  const operations: Array<{ type: 'equal' | 'remove' | 'add'; text: string }> =
    [];
  let i = 0;
  let j = 0;
  while (i < from.length || j < to.length) {
    if (i < from.length && j < to.length && from[i] === to[j]) {
      operations.push({ type: 'equal', text: from[i++] });
      j++;
    } else if (
      i < from.length &&
      (j >= to.length || lcs[(i + 1) * columns + j] >= lcs[i * columns + j + 1])
    ) {
      operations.push({ type: 'remove', text: from[i++] });
    } else {
      operations.push({ type: 'add', text: to[j++] });
    }
  }

  const changes: ComparisonChange[] = [];
  for (let cursor = 0; cursor < operations.length;) {
    if (operations[cursor].type === 'equal') {
      const lines: string[] = [];
      while (cursor < operations.length && operations[cursor].type === 'equal')
        lines.push(operations[cursor++].text);
      summary.unchanged += lines.length;
      changes.push({
        type: 'unchanged',
        fromText: lines.join('\n'),
        toText: lines.join('\n'),
      });
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (cursor < operations.length && operations[cursor].type !== 'equal') {
      const operation = operations[cursor++];
      if (operation.type === 'remove') removed.push(operation.text);
      else added.push(operation.text);
    }
    const paired = Math.min(removed.length, added.length);
    for (let index = 0; index < paired; index++) {
      summary.modified++;
      changes.push({
        type: 'modified',
        fromText: removed[index],
        toText: added[index],
      });
    }
    if (removed.length > paired) {
      const lines = removed.slice(paired);
      summary.removed += lines.length;
      changes.push({
        type: 'removed',
        fromText: lines.join('\n'),
        toText: null,
      });
    }
    if (added.length > paired) {
      const lines = added.slice(paired);
      summary.added += lines.length;
      changes.push({ type: 'added', fromText: null, toText: lines.join('\n') });
    }
  }
  return { summary, changes };
}

const DEPARTMENT_REPORT_MONTH_WINDOW = 12;

const PENDING_SIGNATURE_REQUEST_STATUSES: readonly SignatureRequestStatus[] = [
  SignatureRequestStatus.SUBMITTED,
  SignatureRequestStatus.UNDER_REVIEW,
  SignatureRequestStatus.NEEDS_CORRECTION,
  SignatureRequestStatus.PENDING_MANAGEMENT_REVIEW,
  SignatureRequestStatus.APPROVED_FOR_SIGNATURE,
  SignatureRequestStatus.IN_SIGNATURE,
  SignatureRequestStatus.FINALIZING,
];

type DepartmentReportMonthlyRow = {
  kind: string;
  month: string;
  total: number | bigint;
};

type DepartmentReportUploadTrendRow = {
  month: string;
  total: number | bigint;
};

type DepartmentReportApprovalMonthlyBucket = {
  month: string;
  submitted: number;
  approved: number;
  rejected: number;
  returned: number;
  cancelled: number;
};

type DepartmentReportSignatureMonthlyBucket = {
  month: string;
  submitted: number;
  completed: number;
  cancelled: number;
};

const DEPARTMENT_REPORT_TIME_ZONE = 'Asia/Jakarta';
const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000;

function formatUtcMonth(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatSqlUtcTimestamp(date: Date) {
  return date.toISOString().slice(0, 23).replace('T', ' ');
}

export function buildDepartmentReportMonthRange(
  referenceDate: Date = new Date(),
): { start: string; end: string; months: string[]; timeZone: string } {
  // Shift the UTC instant by UTC+7 so UTC getters represent Asia/Jakarta calendar fields.
  const jakartaWallDate = new Date(referenceDate.getTime() + JAKARTA_OFFSET_MS);
  const year = jakartaWallDate.getUTCFullYear();
  const month = jakartaWallDate.getUTCMonth();
  const months: string[] = [];

  for (
    let offset = DEPARTMENT_REPORT_MONTH_WINDOW - 1;
    offset >= 0;
    offset -= 1
  ) {
    months.push(formatUtcMonth(new Date(Date.UTC(year, month - offset, 1))));
  }

  // Convert WIB month boundaries (00:00:00.000 Asia/Jakarta) back to UTC timestamps.
  const start = new Date(
    Date.UTC(year, month - (DEPARTMENT_REPORT_MONTH_WINDOW - 1), 1) -
      JAKARTA_OFFSET_MS,
  );
  const end = new Date(Date.UTC(year, month + 1, 1) - JAKARTA_OFFSET_MS);

  return {
    start: formatSqlUtcTimestamp(start),
    end: formatSqlUtcTimestamp(end),
    months,
    timeZone: DEPARTMENT_REPORT_TIME_ZONE,
  };
}

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
  ) {}

  // =====================================================
  // VALIDATE UPLOAD FILE
  // =====================================================
  private validateUploadFile(file: Express.Multer.File) {
    const allowedMimeTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ];

    // Validasi signature / magic bytes
    const buffer = file.buffer;

    const isPdf = buffer.subarray(0, 5).toString() === '%PDF-';

    const isOle = buffer
      .subarray(0, 8)
      .equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));

    const isZip = buffer
      .subarray(0, 4)
      .equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));

    const validSignature =
      (file.mimetype === 'application/pdf' && isPdf) ||
      ([
        'application/msword',
        'application/vnd.ms-excel',
        'application/vnd.ms-powerpoint',
      ].includes(file.mimetype) &&
        isOle) ||
      ([
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      ].includes(file.mimetype) &&
        isZip);

    if (!validSignature) {
      throw new BadRequestException(
        'Isi file tidak sesuai dengan format dokumen yang diunggah.',
      );
    }

    const maxFileSize = 20 * 1024 * 1024; // 20 MB

    if (!file || !file.buffer || file.size === 0) {
      throw new BadRequestException(
        'File dokumen wajib diunggah dan tidak boleh kosong.',
      );
    }

    if (!allowedMimeTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        'Format file tidak didukung. Gunakan PDF, DOC, DOCX, XLS, XLSX, PPT, atau PPTX.',
      );
    }

    if (file.size > maxFileSize) {
      throw new BadRequestException('Ukuran file maksimal 20 MB.');
    }

    return true;
  }

  // =====================================================
  // SAVE FILE TO LOCAL STORAGE
  // =====================================================
  private async saveUploadFile(file: Express.Multer.File) {
    const now = new Date();

    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('documents', year, month);

    const storageDirectory = join(process.cwd(), 'storage', relativeDirectory);

    await mkdir(storageDirectory, { recursive: true });

    const mimeExtensions: Record<string, string> = {
      'application/pdf': '.pdf',
      'application/msword': '.doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        '.docx',
      'application/vnd.ms-excel': '.xls',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
        '.xlsx',
      'application/vnd.ms-powerpoint': '.ppt',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation':
        '.pptx',
    };

    const extension = mimeExtensions[file.mimetype];

    if (!extension) {
      throw new BadRequestException('Ekstensi file tidak didukung.');
    }

    const safeFileName = `${randomUUID()}${extension}`;

    const absolutePath = join(storageDirectory, safeFileName);

    const storageKey = join(relativeDirectory, safeFileName).replace(
      /\\/g,
      '/',
    );

    await writeFile(absolutePath, file.buffer);

    const checksumSha256 = createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    return {
      absolutePath,
      storageKey,
      checksumSha256,
    };
  }

  // =====================================================
  // SAVE WORKING COPY FILE
  // =====================================================

  private async saveWorkingCopyFile(file: Express.Multer.File) {
    const now = new Date();

    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('working-copies', year, month);

    const storageDirectory = join(process.cwd(), 'storage', relativeDirectory);

    const mimeExtensions: Record<string, string> = {
      'application/pdf': '.pdf',
      'application/msword': '.doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
        '.docx',
      'application/vnd.ms-excel': '.xls',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':
        '.xlsx',
      'application/vnd.ms-powerpoint': '.ppt',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation':
        '.pptx',
    };

    const extension = mimeExtensions[file.mimetype];

    if (!extension) {
      throw new BadRequestException('Format file tidak didukung.');
    }

    await mkdir(storageDirectory, { recursive: true });

    const safeFileName = `${randomUUID()}${extension}`;
    const absolutePath = join(storageDirectory, safeFileName);

    const storageKey = join(relativeDirectory, safeFileName).replace(
      /\\/g,
      '/',
    );

    await writeFile(absolutePath, file.buffer);

    const checksumSha256 = createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    return {
      absolutePath,
      storageKey,
      checksumSha256,
    };
  }

  // =====================================================
  // UPLOAD DOCUMENT
  // =====================================================

  async upload(
    file: Express.Multer.File,
    dto: UploadDocumentDto,
    userId: string,
  ) {
    this.validateUploadFile(file);

    // Ambil informasi user dan role

    // Ambil informasi user dan role
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User tidak ditemukan.');
    }

    const roleCodes = user.userRoles.map((userRole) =>
      normalizeRoleCode(userRole.role.code),
    );

    const isSuperAdmin = roleCodes.includes('SUPERADMIN');
    const isDocumentControl = roleCodes.includes('DOCUMENT_CONTROL');
    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');
    const isUser = roleCodes.includes('USER');

    const canUploadToAnyDepartment = isSuperAdmin || isDocumentControl;

    const workspaceType = dto.workspaceType ?? DocumentWorkspaceType.PERSONAL;

    let targetDepartmentId: string | null = null;

    if (workspaceType === DocumentWorkspaceType.PERSONAL) {
      // Semua role yang memiliki izin upload dapat menggunakan
      // My Repository miliknya sendiri.
      targetDepartmentId = null;
    } else if (workspaceType === DocumentWorkspaceType.DEPARTMENT) {
      // Hanya Super Admin, Document Control, dan Department Head
      // yang boleh menggunakan Departments Workspace.
      if (!canUploadToAnyDepartment && !isDepartmentHead) {
        throw new ForbiddenException(
          'Role Anda tidak memiliki akses upload ke Departments Workspace.',
        );
      }

      if (canUploadToAnyDepartment) {
        // Super Admin dan Document Control dapat memilih department.
        if (!dto.departmentId) {
          throw new BadRequestException('Department tujuan wajib dipilih.');
        }

        targetDepartmentId = dto.departmentId;
      } else {
        // Department Head hanya dapat upload ke department sendiri.
        if (!user.departmentId) {
          throw new BadRequestException('Anda belum memiliki department.');
        }

        if (dto.departmentId && dto.departmentId !== user.departmentId) {
          throw new ForbiddenException(
            'Anda hanya dapat mengunggah dokumen ke department sendiri.',
          );
        }

        targetDepartmentId = user.departmentId;
      }

      // Pastikan department tujuan tersedia dan aktif.
      const department = await this.prisma.department.findFirst({
        where: {
          id: targetDepartmentId,
          isActive: true,
        },
        select: {
          id: true,
        },
      });

      if (!department) {
        throw new BadRequestException(
          'Department tujuan tidak ditemukan atau tidak aktif.',
        );
      }
    } else {
      throw new BadRequestException('Workspace dokumen tidak valid.');
    }

    // Pastikan document type aktif
    const documentType = await this.prisma.documentType.findFirst({
      where: {
        id: dto.documentTypeId,
        isActive: true,
      },
    });

    if (!documentType) {
      throw new BadRequestException(
        'Document Type tidak ditemukan atau sudah tidak aktif.',
      );
    }

    // Simpan file fisik
    const savedFile = await this.saveUploadFile(file);

    try {
      // Generate nomor dokumen
      const now = new Date();
      const year = now.getFullYear();
      const month = String(now.getMonth() + 1).padStart(2, '0');

      const documentNumber = `EDW-${year}${month}-${randomUUID()
        .slice(0, 8)
        .toUpperCase()}`;

      // Simpan Document dan DocumentVersion dalam transaksi
      const document = await this.prisma.$transaction(async (tx) => {
        return tx.document.create({
          data: {
            documentNumber,
            title: dto.title,
            description: dto.description,
            classification: dto.classification,
            workspaceType,
            departmentId: targetDepartmentId,
            ownerId: userId,
            documentTypeId: dto.documentTypeId,
            currentMajorVersion: 1,
            currentMinorVersion: 0,

            versions: {
              create: {
                isOriginal: true,
                majorVersion: 1,
                minorVersion: 0,
                originalFileName: file.originalname,
                storageKey: savedFile.storageKey,
                mimeType: file.mimetype,
                fileSize: BigInt(file.size),
                checksumSha256: savedFile.checksumSha256,
                sourceOrigin: 'EXTERNAL_UPLOAD',
                documentDate: new Date(`${dto.documentDate}T00:00:00.000Z`),
                expiredAt: dto.expiredAt
                  ? new Date(`${dto.expiredAt}T00:00:00.000Z`)
                  : null,
                changeNotes: dto.changeNotes,
                uploadedById: userId,
              },
            },
          },
          include: {
            department: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
            owner: {
              select: {
                id: true,
                fullName: true,
                email: true,
              },
            },
            documentType: {
              select: {
                id: true,
                code: true,
                name: true,
              },
            },
            versions: true,
          },
        });
      });

      const safeDocument = JSON.parse(
        JSON.stringify(document, (_key, value) =>
          typeof value === 'bigint' ? value.toString() : value,
        ),
      );

      return {
        message: 'Dokumen berhasil diunggah.',
        data: safeDocument,
      };
    } catch (error) {
      console.error('DOCUMENT UPLOAD ERROR:', error);

      await unlink(savedFile.absolutePath).catch(() => undefined);

      throw new InternalServerErrorException(
        'Gagal menyimpan data dokumen. File upload dibatalkan.',
      );
    }
  }

  private async assertCanUploadRevision(documentId: string, userId: string) {
    const [user, document] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          isActive: true,
          departmentId: true,
          userRoles: {
            select: {
              role: { select: { code: true } },
            },
          },
        },
      }),
      this.prisma.document.findFirst({
        where: {
          id: documentId,
          deletedAt: null,
        },
        select: {
          id: true,
          ownerId: true,
          workspaceType: true,
          departmentId: true,
          status: true,
        },
      }),
    ]);

    if (!user || !user.isActive || !document) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    if (document.status === DocumentStatus.OBSOLETE) {
      throw new BadRequestException(
        'Dokumen Obsolete tidak dapat menerima revisi baru.',
      );
    }

    const roleCodes = user.userRoles.map((userRole) =>
      normalizeRoleCode(userRole.role.code),
    );

    const hasVersionManagementRole = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL', 'DEPARTMENT_HEAD'].includes(code),
    );
    if (roleCodes.includes('USER') && !hasVersionManagementRole) {
      throw new ForbiddenException(
        'Role USER hanya dapat membaca versi dokumen dan tidak dapat mengunggah revisi.',
      );
    }

    const isEnterpriseManager = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    let canUploadRevision = false;

    if (document.workspaceType === DocumentWorkspaceType.PERSONAL) {
      canUploadRevision = document.ownerId === userId;
    } else {
      canUploadRevision =
        isEnterpriseManager ||
        (!!user.departmentId && document.departmentId === user.departmentId);
    }

    if (!canUploadRevision) {
      throw new ForbiddenException(
        'Anda hanya memiliki akses baca dan tidak dapat mengunggah revisi dokumen ini.',
      );
    }
  }

  // =====================================================
  // UPLOAD DOCUMENT REVISION
  // =====================================================

  async uploadRevision(
    documentId: string,
    file: Express.Multer.File,
    dto: UploadRevisionDto,
    userId: string,
  ) {
    this.validateUploadFile(file);

    await this.assertCanUploadRevision(documentId, userId);

    const document = await this.prisma.document.findFirst({
      where: {
        id: documentId,
        deletedAt: null,
      },
      select: {
        id: true,
        currentMajorVersion: true,
        currentMinorVersion: true,
      },
    });

    if (!document) {
      throw new NotFoundException('Dokumen Master tidak ditemukan.');
    }

    const savedFile = await this.saveUploadFile(file);

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        // Lock dokumen agar sinkron dengan proses submitApproval.
        const lockedDocument = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Document"
    WHERE "id" = ${documentId}::uuid
      AND "deletedAt" IS NULL
    FOR UPDATE
  `;

        if (lockedDocument.length !== 1) {
          throw new NotFoundException('Dokumen Master tidak ditemukan.');
        }

        // Tolak upload revisi jika masih ada Approval aktif.
        const activeApproval = await tx.approvalRequest.findFirst({
          where: {
            documentId,
            status: 'IN_PROGRESS',
          },
          select: {
            id: true,
            workingCopyId: true,
            submittedAt: true,
          },
        });

        if (activeApproval) {
          throw new ConflictException(
            'Revisi dokumen tidak dapat diunggah karena dokumen sedang dalam proses Approval.',
          );
        }

        return this.createRevisionVersionInTransaction(tx, {
          documentId,
          revisionType: dto.revisionType,
          originalFileName: file.originalname,
          storageKey: savedFile.storageKey,
          mimeType: file.mimetype,
          fileSize: BigInt(file.size),
          checksumSha256: savedFile.checksumSha256,
          documentDate: new Date(`${dto.documentDate}T00:00:00.000Z`),
          expiredAt: dto.expiredAt
            ? new Date(`${dto.expiredAt}T00:00:00.000Z`)
            : null,
          changeNotes: dto.changeNotes ?? null,
          uploadedById: userId,
          sourceOrigin: 'EXTERNAL_UPLOAD',
        });
      });

      return {
        message: `Revisi dokumen berhasil diunggah. Versi ${result.version.majorVersion}.${result.version.minorVersion}.`,
        data: JSON.parse(
          JSON.stringify(result, (_key, value) =>
            typeof value === 'bigint' ? value.toString() : value,
          ),
        ),
      };
    } catch (error) {
      console.error('DOCUMENT REVISION ERROR:', error);

      await unlink(savedFile.absolutePath).catch(() => undefined);

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      throw new InternalServerErrorException('Gagal menyimpan revisi dokumen.');
    }
  }

  async publishWorkingCopyInTransaction(
    tx: Prisma.TransactionClient,
    workingCopy: {
      documentId: string;
      originalFileName: string;
      storageKey: string;
      mimeType: string;
      fileSize: bigint;
      checksumSha256: string;
      createdById: string;
    },
    revision: {
      revisionType: 'MAJOR' | 'MINOR';
      documentDate: Date | null;
      expiredAt: Date | null;
      changeNotes: string | null;
    },
    approverUserId: string,
  ) {
    const published = await this.createRevisionVersionInTransaction(tx, {
      documentId: workingCopy.documentId,
      revisionType: revision.revisionType,
      originalFileName: workingCopy.originalFileName,
      storageKey: workingCopy.storageKey,
      mimeType: workingCopy.mimeType,
      fileSize: workingCopy.fileSize,
      checksumSha256: workingCopy.checksumSha256,
      documentDate: revision.documentDate,
      expiredAt: revision.expiredAt,
      changeNotes: revision.changeNotes,
      uploadedById: approverUserId,
      sourceOrigin: 'EDITOR',
    });
    return published;
  }

  private async createRevisionVersionInTransaction(
    tx: Prisma.TransactionClient,
    input: {
      documentId: string;
      revisionType: 'MAJOR' | 'MINOR';
      originalFileName: string;
      storageKey: string;
      mimeType: string;
      fileSize: bigint;
      checksumSha256: string;
      documentDate: Date | null;
      expiredAt: Date | null;
      changeNotes: string | null;
      uploadedById: string;
      sourceOrigin: 'EDITOR' | 'EXTERNAL_UPLOAD';
    },
  ) {
    // Original File is the immutable source for the Master Document. A revision
    // must always point at a distinct file, even if a caller passes a bad key.
    const original = await tx.documentVersion.findFirst({
      where: { documentId: input.documentId, isOriginal: true },
      select: { storageKey: true },
    });
    if (!original) {
      throw new NotFoundException('Original File dokumen tidak ditemukan.');
    }
    if (original.storageKey === input.storageKey) {
      throw new ConflictException(
        'Original File dilindungi dan tidak dapat digunakan sebagai file revision.',
      );
    }

    await tx.$queryRaw`
      SELECT id FROM "Document"
      WHERE id = ${input.documentId}::uuid
      FOR UPDATE
    `;

    const document = await tx.document.findUnique({
      where: { id: input.documentId },
      select: { currentMajorVersion: true, currentMinorVersion: true },
    });
    if (!document)
      throw new NotFoundException('Dokumen Master tidak ditemukan.');

    const majorVersion =
      document.currentMajorVersion + (input.revisionType === 'MAJOR' ? 1 : 0);
    const minorVersion =
      input.revisionType === 'MINOR' ? document.currentMinorVersion + 1 : 0;

    const version = await tx.documentVersion.create({
      data: {
        documentId: input.documentId,
        majorVersion,
        minorVersion,
        originalFileName: input.originalFileName,
        storageKey: input.storageKey,
        mimeType: input.mimeType,
        fileSize: input.fileSize,
        checksumSha256: input.checksumSha256,
        sourceOrigin: input.sourceOrigin,
        documentDate: input.documentDate,
        expiredAt: input.expiredAt,
        changeNotes: input.changeNotes,
        uploadedById: input.uploadedById,
      },
    });

    const updatedDocument = await tx.document.update({
      where: { id: input.documentId },
      data: {
        currentMajorVersion: majorVersion,
        currentMinorVersion: minorVersion,
        status: DocumentStatus.PUBLISHED,
      },
      include: {
        versions: {
          orderBy: [{ majorVersion: 'desc' }, { minorVersion: 'desc' }],
        },
      },
    });
    await this.auditLogService.logInTransaction(tx, {
      actorUserId: input.uploadedById,
      action: 'DOCUMENT_VERSION_PUBLISHED',
      entityType: 'DOCUMENT_VERSION',
      entityId: version.id,
      metadata: {
        documentId: input.documentId,
        versionId: version.id,
        revisionType: input.revisionType,
        majorVersion,
        minorVersion,
        originalFileName: input.originalFileName,
        changeNotes: input.changeNotes,
      },
    });
    return { version, document: updatedDocument };
  }

  async getDocumentEditLockStatus(documentId: string) {
    const lock = await this.prisma.documentEditLock.findFirst({
      where: {
        documentId,
        expiresAt: {
          gt: new Date(),
        },
      },
      select: {
        userId: true,
        expiresAt: true,
        user: {
          select: {
            fullName: true,
          },
        },
      },
    });

    if (!lock) {
      return {
        data: {
          isLocked: false,
          editor: null,
          expiresAt: null,
        },
      };
    }

    return {
      data: {
        isLocked: true,
        editor: {
          id: lock.userId,
          name: lock.user.fullName,
        },
        expiresAt: lock.expiresAt,
      },
    };
  }

  // =====================================================
  // DOCUMENT EDIT LOCK
  // =====================================================

  async acquireDocumentEditLock(documentId: string, userId: string) {
    const [user, document] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          isActive: true,
          departmentId: true,
          fullName: true,
          userRoles: {
            select: {
              role: {
                select: { code: true },
              },
            },
          },
        },
      }),

      this.prisma.document.findFirst({
        where: {
          id: documentId,
          deletedAt: null,
        },
        select: {
          id: true,
          ownerId: true,
          workspaceType: true,
          departmentId: true,
          status: true,
        },
      }),
    ]);

    if (!user || !user.isActive || !document) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    if (document.status === DocumentStatus.OBSOLETE) {
      throw new BadRequestException('Dokumen Obsolete tidak dapat diedit.');
    }

    const roleCodes = user.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );

    const isEnterpriseManager = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');

    if (!isEnterpriseManager && !isDepartmentHead) {
      throw new ForbiddenException(
        'Anda tidak memiliki izin mengedit dokumen.',
      );
    }

    const canEdit =
      document.workspaceType === DocumentWorkspaceType.PERSONAL
        ? document.ownerId === userId
        : document.workspaceType === DocumentWorkspaceType.DEPARTMENT &&
          (isEnterpriseManager ||
            (!!user.departmentId &&
              document.departmentId === user.departmentId));

    if (!canEdit) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses edit pada dokumen ini.',
      );
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

    const lockToken = randomUUID();

    return this.prisma.$transaction(async (tx) => {
      // Lock row Master Document untuk mencegah dua user
      // memperoleh edit lock secara bersamaan.
      await tx.$queryRaw`
      SELECT id
      FROM "Document"
      WHERE id = ${documentId}::uuid
      FOR UPDATE
    `;

      const existingLock = await tx.documentEditLock.findUnique({
        where: { documentId },
      });

      if (existingLock && existingLock.expiresAt > now) {
        if (existingLock.userId !== userId) {
          throw new ConflictException({
            message: 'Dokumen sedang diedit oleh pengguna lain.',
            data: {
              isLocked: true,
              editorName: (
                await tx.user.findUnique({
                  where: { id: existingLock.userId },
                  select: { fullName: true },
                })
              )?.fullName,
              expiresAt: existingLock.expiresAt,
            },
          });
        }

        // User yang sama memperpanjang sesi edit.
        const renewedLock = await tx.documentEditLock.update({
          where: { documentId },
          data: {
            lastHeartbeatAt: now,
            expiresAt,
          },
        });

        return {
          message: 'Sesi edit berhasil dilanjutkan.',
          data: {
            isLocked: true,
            lockToken: renewedLock.lockToken,
            expiresAt: renewedLock.expiresAt,
          },
        };
      }

      // Buat lock baru atau ambil alih lock yang sudah kedaluwarsa.
      const lock = await tx.documentEditLock.upsert({
        where: { documentId },
        create: {
          documentId,
          userId,
          lockToken,
          lastHeartbeatAt: now,
          expiresAt,
        },
        update: {
          userId,
          lockToken,
          lastHeartbeatAt: now,
          expiresAt,
        },
      });

      return {
        message: 'Edit lock berhasil diperoleh.',
        data: {
          isLocked: true,
          lockToken: lock.lockToken,
          expiresAt: lock.expiresAt,
        },
      };
    });
  }

  async heartbeatDocumentEditLock(
    documentId: string,
    userId: string,
    lockToken: string,
  ) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

    const result = await this.prisma.documentEditLock.updateMany({
      where: {
        documentId,
        userId,
        lockToken,
        expiresAt: {
          gt: now,
        },
      },
      data: {
        lastHeartbeatAt: now,
        expiresAt,
      },
    });

    if (result.count === 0) {
      throw new ConflictException(
        'Sesi edit sudah berakhir atau tidak valid. Silakan ambil edit lock kembali.',
      );
    }

    return {
      message: 'Sesi edit berhasil diperpanjang.',
      data: {
        isLocked: true,
        expiresAt,
      },
    };
  }

  async releaseDocumentEditLock(
    documentId: string,
    userId: string,
    lockToken: string,
  ) {
    const result = await this.prisma.documentEditLock.deleteMany({
      where: {
        documentId,
        userId,
        lockToken,
      },
    });

    if (result.count === 0) {
      throw new ConflictException(
        'Edit lock tidak ditemukan atau sudah tidak dimiliki oleh Anda.',
      );
    }

    return {
      message: 'Edit lock berhasil dilepaskan.',
      data: {
        isLocked: false,
      },
    };
  }

  // =====================================================
  // CREATE TEMPORARY WORKING COPY
  // =====================================================

  async createTemporaryWorkingCopy(
    documentId: string,
    versionId: string,
    userId: string,
    lockToken: string,
  ) {
    await this.assertCanAccessDocumentVersion(documentId, versionId, userId);
    const now = new Date();

    // Pastikan Edit Lock masih aktif dan dimiliki pengguna.
    const editLock = await this.prisma.documentEditLock.findFirst({
      where: {
        documentId,
        userId,
        lockToken,
        expiresAt: {
          gt: now,
        },
      },
    });

    if (!editLock) {
      throw new ConflictException(
        'Edit Lock tidak ditemukan atau sudah kedaluwarsa. Silakan ambil Edit Lock kembali.',
      );
    }

    // Ambil Master Document dan versi sumber.
    const [document, sourceVersion] = await Promise.all([
      this.prisma.document.findFirst({
        where: {
          id: documentId,
          deletedAt: null,
          status: {
            not: DocumentStatus.OBSOLETE,
          },
        },
        select: {
          id: true,
          status: true,
        },
      }),

      this.prisma.documentVersion.findFirst({
        where: {
          id: versionId,
          documentId,
          isObsolete: false,
          document: {
            deletedAt: null,
            status: {
              not: DocumentStatus.OBSOLETE,
            },
          },
        },
        select: {
          id: true,
          originalFileName: true,
          storageKey: true,
          mimeType: true,
          fileSize: true,
          checksumSha256: true,
        },
      }),
    ]);

    if (!document || !sourceVersion) {
      throw new NotFoundException('Dokumen atau versi sumber tidak ditemukan.');
    }

    // Validasi lokasi file sumber.
    const storageRoot = resolve(process.cwd(), 'storage');
    const sourcePath = resolve(storageRoot, sourceVersion.storageKey);

    if (
      sourcePath === storageRoot ||
      !sourcePath.startsWith(storageRoot + sep)
    ) {
      throw new BadRequestException('Lokasi file sumber tidak valid.');
    }

    // Folder temporary berdasarkan tahun dan bulan.
    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('temporary-working-copies', year, month);

    const storageDirectory = resolve(storageRoot, relativeDirectory);

    await mkdir(storageDirectory, { recursive: true });

    // Pertahankan ekstensi file asli.
    const extension = extname(sourceVersion.originalFileName);
    const fileName = `${randomUUID()}${extension}`;

    const destinationPath = resolve(storageDirectory, fileName);

    const storageKey = join(relativeDirectory, fileName).replace(/\\/g, '/');

    // Temporary file berlaku 24 jam.
    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    try {
      // Salin file Master ke temporary storage.
      await copyFile(sourcePath, destinationPath);

      // Simpan metadata temporary file.
      const temporaryCopy = await this.prisma.temporaryWorkingCopy.create({
        data: {
          documentId,
          sourceVersionId: versionId,
          createdById: userId,
          originalFileName: sourceVersion.originalFileName,
          storageKey,
          mimeType: sourceVersion.mimeType,
          fileSize: sourceVersion.fileSize,
          checksumSha256: sourceVersion.checksumSha256,
          lastActivityAt: now,
          expiresAt,
        },
        select: {
          id: true,
          documentId: true,
          sourceVersionId: true,
          originalFileName: true,
          mimeType: true,
          fileSize: true,
          lastActivityAt: true,
          expiresAt: true,
          createdAt: true,
        },
      });

      return {
        message: 'Temporary Working Copy berhasil dibuat.',
        data: {
          ...temporaryCopy,
          fileSize: temporaryCopy.fileSize.toString(),
        },
      };
    } catch (error) {
      // Jika penyimpanan database gagal, hapus file hasil salinan.
      await unlink(destinationPath).catch(() => undefined);

      if (
        error instanceof ConflictException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }

      console.error('CREATE TEMPORARY WORKING COPY ERROR:', error);

      throw new InternalServerErrorException(
        'Gagal membuat Temporary Working Copy.',
      );
    }
  }

  async getTemporaryWorkingCopyFile(
    documentId: string,
    temporaryCopyId: string,
    userId: string,
  ) {
    const temporaryCopy = await this.prisma.temporaryWorkingCopy.findFirst({
      where: {
        id: temporaryCopyId,
        documentId,
        createdById: userId,
        expiresAt: {
          gt: new Date(),
        },
        document: {
          deletedAt: null,
          status: {
            not: DocumentStatus.OBSOLETE,
          },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        originalFileName: true,
        storageKey: true,
        mimeType: true,
        fileSize: true,
        expiresAt: true,
      },
    });

    if (!temporaryCopy) {
      throw new NotFoundException(
        'Temporary Working Copy tidak ditemukan atau sudah kedaluwarsa.',
      );
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const filePath = resolve(storageRoot, temporaryCopy.storageKey);

    if (filePath === storageRoot || !filePath.startsWith(storageRoot + sep)) {
      throw new BadRequestException(
        'Lokasi Temporary Working Copy tidak valid.',
      );
    }

    return {
      filePath,
      fileName: temporaryCopy.originalFileName,
      mimeType: temporaryCopy.mimeType,
      fileSize: temporaryCopy.fileSize.toString(),
      expiresAt: temporaryCopy.expiresAt,
    };
  }

  async uploadTemporaryWorkingCopy(
    documentId: string,
    temporaryCopyId: string,
    file: Express.Multer.File,
    userId: string,
    lockToken: string,
  ) {
    this.validateUploadFile(file);

    const now = new Date();

    const editLock = await this.prisma.documentEditLock.findFirst({
      where: {
        documentId,
        userId,
        lockToken,
        expiresAt: { gt: now },
      },
      select: { id: true },
    });

    if (!editLock) {
      throw new ConflictException(
        'Edit Lock tidak aktif atau sudah kedaluwarsa.',
      );
    }

    const temporaryCopy = await this.prisma.temporaryWorkingCopy.findFirst({
      where: {
        id: temporaryCopyId,
        documentId,
        createdById: userId,
        expiresAt: { gt: now },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
        storageKey: true,
        originalFileName: true,
        mimeType: true,
      },
    });

    if (!temporaryCopy) {
      throw new NotFoundException(
        'Temporary Working Copy tidak ditemukan atau sudah kedaluwarsa.',
      );
    }

    if (file.mimetype !== temporaryCopy.mimeType) {
      throw new BadRequestException(
        'Format file hasil edit harus sama dengan format dokumen sumber.',
      );
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const oldFilePath = resolve(storageRoot, temporaryCopy.storageKey);

    if (
      oldFilePath === storageRoot ||
      !oldFilePath.startsWith(storageRoot + sep)
    ) {
      throw new BadRequestException(
        'Lokasi Temporary Working Copy tidak valid.',
      );
    }

    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('temporary-working-copies', year, month);

    const storageDirectory = resolve(storageRoot, relativeDirectory);

    await mkdir(storageDirectory, { recursive: true });

    const extension = extname(temporaryCopy.originalFileName);
    const newFileName = `${randomUUID()}${extension}`;
    const newFilePath = resolve(storageDirectory, newFileName);

    const newStorageKey = join(relativeDirectory, newFileName).replace(
      /\\/g,
      '/',
    );

    const checksumSha256 = createHash('sha256')
      .update(file.buffer)
      .digest('hex');

    try {
      // Simpan hasil edit ke file temporary baru.
      await writeFile(newFilePath, file.buffer);

      // Perbarui referensi file di database.
      const updated = await this.prisma.temporaryWorkingCopy.updateMany({
        where: {
          id: temporaryCopyId,
          documentId,
          createdById: userId,
          expiresAt: { gt: new Date() },
        },
        data: {
          storageKey: newStorageKey,
          fileSize: BigInt(file.size),
          checksumSha256,
          lastActivityAt: new Date(),
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });

      if (updated.count === 0) {
        throw new ConflictException(
          'Temporary Working Copy sudah tidak dapat diperbarui.',
        );
      }

      // Hapus file temporary lama setelah database berhasil diperbarui.
      await unlink(oldFilePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') {
          console.error('Gagal menghapus temporary file lama:', error);
        }
      });

      return {
        message: 'Hasil edit berhasil disimpan ke Temporary Working Copy.',
        data: {
          temporaryCopyId,
          originalFileName: temporaryCopy.originalFileName,
          fileSize: file.size.toString(),
          checksumSha256,
        },
      };
    } catch (error) {
      // File baru dibersihkan jika proses penyimpanan gagal.
      await unlink(newFilePath).catch(() => undefined);
      throw error;
    }
  }

  async heartbeatTemporaryWorkingCopy(
    documentId: string,
    temporaryCopyId: string,
    userId: string,
    lockToken: string,
  ) {
    const now = new Date();

    // Pastikan Edit Lock masih aktif dan dimiliki pengguna
    const editLock = await this.prisma.documentEditLock.findFirst({
      where: {
        documentId,
        userId,
        lockToken,
        expiresAt: {
          gt: now,
        },
      },
      select: {
        id: true,
      },
    });

    if (!editLock) {
      throw new ConflictException(
        'Edit Lock tidak aktif. Silakan ambil kembali hak edit dokumen.',
      );
    }

    // Pastikan Temporary Working Copy masih tersedia
    const temporaryCopy = await this.prisma.temporaryWorkingCopy.findFirst({
      where: {
        id: temporaryCopyId,
        documentId,
        createdById: userId,
        expiresAt: {
          gt: now,
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
      },
    });

    if (!temporaryCopy) {
      throw new NotFoundException(
        'Temporary Working Copy tidak ditemukan atau sudah kedaluwarsa.',
      );
    }

    const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    const updated = await this.prisma.temporaryWorkingCopy.updateMany({
      where: {
        id: temporaryCopyId,
        documentId,
        createdById: userId,
        expiresAt: {
          gt: now,
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      data: {
        lastActivityAt: now,
        expiresAt,
      },
    });

    if (updated.count === 0) {
      throw new ConflictException(
        'Temporary Working Copy sudah tidak dapat diperbarui.',
      );
    }

    return {
      message: 'Temporary Working Copy berhasil diperbarui.',
      data: {
        temporaryCopyId,
        lastActivityAt: now,
        expiresAt,
      },
    };
  }

  async updateTemporaryWorkingCopyFile(
    documentId: string,
    temporaryCopyId: string,
    file: Express.Multer.File,
    userId: string,
    lockToken: string,
  ) {
    // 1. Validasi file hasil edit OpenDoc
    this.validateUploadFile(file);

    const now = new Date();

    // 2. Pastikan Edit Lock masih aktif dan dimiliki pengguna
    const editLock = await this.prisma.documentEditLock.findFirst({
      where: {
        documentId,
        userId,
        lockToken,
        expiresAt: { gt: now },
      },
      select: { id: true },
    });

    if (!editLock) {
      throw new ConflictException(
        'Edit Lock tidak aktif atau sudah kedaluwarsa.',
      );
    }

    // 3. Ambil Temporary Working Copy milik pengguna
    const temporaryCopy = await this.prisma.temporaryWorkingCopy.findFirst({
      where: {
        id: temporaryCopyId,
        documentId,
        createdById: userId,
        expiresAt: { gt: now },
        document: {
          deletedAt: null,
          status: { not: DocumentStatus.OBSOLETE },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
        sourceVersionId: true,
        originalFileName: true,
        storageKey: true,
        document: {
          select: {
            workspaceType: true,
            ownerId: true,
            departmentId: true,
          },
        },
      },
    });

    if (!temporaryCopy) {
      throw new NotFoundException(
        'Temporary Working Copy tidak ditemukan atau sudah kedaluwarsa.',
      );
    }

    // 4. Validasi akun dan hak akses workspace
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: { code: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif.');
    }

    const roleCodes = user.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );

    const isEnterpriseManager = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');

    if (!isEnterpriseManager && !isDepartmentHead) {
      throw new ForbiddenException(
        'Anda tidak memiliki izin mengedit Working Copy.',
      );
    }

    const document = temporaryCopy.document;

    const canEdit =
      document.workspaceType === DocumentWorkspaceType.PERSONAL
        ? document.ownerId === userId
        : document.workspaceType === DocumentWorkspaceType.DEPARTMENT &&
          (isEnterpriseManager ||
            (!!user.departmentId &&
              document.departmentId === user.departmentId));

    if (!canEdit) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses edit pada dokumen ini.',
      );
    }

    // 5. Validasi lokasi file temporary lama
    const storageRoot = resolve(process.cwd(), 'storage');
    const oldFilePath = resolve(storageRoot, temporaryCopy.storageKey);

    if (
      oldFilePath === storageRoot ||
      !oldFilePath.startsWith(storageRoot + sep)
    ) {
      throw new BadRequestException(
        'Lokasi Temporary Working Copy tidak valid.',
      );
    }

    // 6. Siapkan file temporary baru
    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('temporary-working-copies', year, month);

    const storageDirectory = resolve(storageRoot, relativeDirectory);

    await mkdir(storageDirectory, { recursive: true });

    // Pertahankan nama dan ekstensi file sumber.
    const extension = extname(temporaryCopy.originalFileName);
    const fileName = `${randomUUID()}${extension}`;
    const destinationPath = resolve(storageDirectory, fileName);

    const newStorageKey = join(relativeDirectory, fileName).replace(/\\/g, '/');

    try {
      // Tulis file baru tanpa menimpa file temporary sebelumnya.
      await writeFile(destinationPath, file.buffer, { flag: 'wx' });

      const checksumSha256 = createHash('sha256')
        .update(file.buffer)
        .digest('hex');

      const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      // 7. Periksa ulang lock dan temporary copy sebelum update database
      const updated = await this.prisma.$transaction(async (tx) => {
        const activeLock = await tx.documentEditLock.findFirst({
          where: {
            documentId,
            userId,
            lockToken,
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        });

        if (!activeLock) {
          throw new ConflictException(
            'Edit Lock tidak aktif atau sudah kedaluwarsa.',
          );
        }

        const currentCopy = await tx.temporaryWorkingCopy.findFirst({
          where: {
            id: temporaryCopyId,
            documentId,
            createdById: userId,
            expiresAt: { gt: new Date() },
            sourceVersion: { is: { isObsolete: false } },
          },
          select: { id: true },
        });

        if (!currentCopy) {
          throw new ConflictException(
            'Temporary Working Copy sudah tidak tersedia.',
          );
        }

        const updatedCopy = await tx.temporaryWorkingCopy.update({
          where: { id: temporaryCopyId },
          data: {
            storageKey: newStorageKey,
            mimeType: file.mimetype,
            fileSize: BigInt(file.size),
            checksumSha256,
            lastActivityAt: now,
            expiresAt,
          },
          select: {
            id: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            lastActivityAt: true,
            expiresAt: true,
          },
        });
        await this.auditLogService.logInTransaction(tx, {
          actorUserId: userId,
          action: 'DOCUMENT_EDITED',
          entityType: 'DOCUMENT_VERSION',
          entityId: temporaryCopy.sourceVersionId,
          metadata: {
            documentId,
            versionId: temporaryCopy.sourceVersionId,
            temporaryCopyId,
            fileName: temporaryCopy.originalFileName,
            fileSize: file.size,
          },
        });
        return updatedCopy;
      });

      // 8. Hapus file temporary lama setelah database berhasil diperbarui
      await unlink(oldFilePath).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') {
          console.error('GAGAL MENGHAPUS TEMPORARY WORKING COPY LAMA:', error);
        }
      });

      return {
        message: 'Temporary Working Copy berhasil diperbarui.',
        data: {
          ...updated,
          fileSize: updated.fileSize.toString(),
        },
      };
    } catch (error) {
      // Jika proses gagal, bersihkan file baru.
      await unlink(destinationPath).catch(() => undefined);

      if (
        error instanceof ConflictException ||
        error instanceof NotFoundException ||
        error instanceof ForbiddenException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }

      console.error('UPDATE TEMPORARY WORKING COPY ERROR:', error);

      throw new InternalServerErrorException(
        'Gagal memperbarui Temporary Working Copy.',
      );
    }
  }

  async saveTemporaryWorkingCopy(
    documentId: string,
    temporaryCopyId: string,
    userId: string,
    lockToken: string,
  ) {
    const now = new Date();

    // 1. Validasi Edit Lock
    const editLock = await this.prisma.documentEditLock.findFirst({
      where: {
        documentId,
        userId,
        lockToken,
        expiresAt: { gt: now },
      },
      select: { id: true },
    });

    if (!editLock) {
      throw new ConflictException(
        'Edit Lock tidak aktif atau sudah kedaluwarsa.',
      );
    }

    // 2. Ambil Temporary Working Copy
    const temporaryCopy = await this.prisma.temporaryWorkingCopy.findFirst({
      where: {
        id: temporaryCopyId,
        documentId,
        createdById: userId,
        expiresAt: { gt: now },
        document: {
          deletedAt: null,
          status: { not: DocumentStatus.OBSOLETE },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
        sourceVersionId: true,
        originalFileName: true,
        storageKey: true,
        mimeType: true,
        document: {
          select: {
            workspaceType: true,
            ownerId: true,
            departmentId: true,
          },
        },
      },
    });

    if (!temporaryCopy) {
      throw new NotFoundException(
        'Temporary Working Copy tidak ditemukan atau sudah kedaluwarsa.',
      );
    }

    // 3. Validasi user dan hak akses workspace
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: { code: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif.');
    }

    const roleCodes = user.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );

    const isEnterpriseManager = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');

    if (!isEnterpriseManager && !isDepartmentHead) {
      throw new ForbiddenException(
        'Anda tidak memiliki izin membuat Working Copy.',
      );
    }

    const document = temporaryCopy.document;

    const canEdit =
      document.workspaceType === DocumentWorkspaceType.PERSONAL
        ? document.ownerId === userId
        : document.workspaceType === DocumentWorkspaceType.DEPARTMENT &&
          (isEnterpriseManager ||
            (!!user.departmentId &&
              document.departmentId === user.departmentId));

    if (!canEdit) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses edit pada dokumen ini.',
      );
    }

    // 4. Validasi lokasi file temporary
    const storageRoot = resolve(process.cwd(), 'storage');
    const temporaryFilePath = resolve(storageRoot, temporaryCopy.storageKey);

    if (
      temporaryFilePath === storageRoot ||
      !temporaryFilePath.startsWith(storageRoot + sep)
    ) {
      throw new BadRequestException(
        'Lokasi Temporary Working Copy tidak valid.',
      );
    }

    // 5. Baca file temporary
    const fileBuffer = await readFile(temporaryFilePath);

    if (fileBuffer.length === 0) {
      throw new BadRequestException('File Temporary Working Copy kosong.');
    }

    // Gunakan helper penyimpanan permanen yang sudah ada
    const uploadedFile = {
      fieldname: 'file',
      originalname: temporaryCopy.originalFileName,
      encoding: '7bit',
      mimetype: temporaryCopy.mimeType,
      size: fileBuffer.length,
      buffer: fileBuffer,
      destination: '',
      filename: '',
      path: '',
      stream: undefined as never,
    } as Express.Multer.File;

    const savedFile = await this.saveWorkingCopyFile(uploadedFile);

    try {
      // 6. Buat Working Copy dan bersihkan record temporary
      // serta Edit Lock secara atomik.

      const result = await this.prisma.$transaction(async (tx) => {
        // Lock dokumen agar sinkron dengan submitApproval.
        const lockedDocument = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "Document"
          WHERE "id" = ${documentId}::uuid
            AND "deletedAt" IS NULL
          FOR UPDATE
        `;

        if (lockedDocument.length !== 1) {
          throw new NotFoundException('Dokumen Master tidak ditemukan.');
        }

        // Jangan izinkan Temporary Working Copy disimpan
        // jika dokumen sedang dalam proses Approval.
        const activeApproval = await tx.approvalRequest.findFirst({
          where: {
            documentId,
            status: 'IN_PROGRESS',
          },
          select: {
            id: true,
            workingCopyId: true,
            submittedAt: true,
          },
        });

        if (activeApproval) {
          throw new ConflictException(
            'Temporary Working Copy tidak dapat disimpan karena dokumen sedang dalam proses Approval.',
          );
        }

        const currentLock = await tx.documentEditLock.findFirst({
          where: {
            documentId,
            userId,
            lockToken,
            expiresAt: { gt: new Date() },
          },
          select: { id: true },
        });

        if (!currentLock) {
          throw new ConflictException(
            'Edit Lock sudah tidak aktif. Silakan ulangi proses.',
          );
        }

        const currentTemporary = await tx.temporaryWorkingCopy.findFirst({
          where: {
            id: temporaryCopyId,
            documentId,
            createdById: userId,
            expiresAt: { gt: new Date() },
            sourceVersion: { is: { isObsolete: false } },
          },
          select: { id: true },
        });

        if (!currentTemporary) {
          throw new ConflictException(
            'Temporary Working Copy sudah tidak tersedia.',
          );
        }

        const workingCopy = await tx.workingCopy.create({
          data: {
            documentId,
            sourceVersionId: temporaryCopy.sourceVersionId,
            createdById: userId,
            originalFileName: temporaryCopy.originalFileName,
            storageKey: savedFile.storageKey,
            mimeType: temporaryCopy.mimeType,
            fileSize: BigInt(fileBuffer.length),
            checksumSha256: savedFile.checksumSha256,
            status: 'DRAFT',
          },
          select: {
            id: true,
            documentId: true,
            sourceVersionId: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            status: true,
            createdAt: true,
          },
        });

        await tx.temporaryWorkingCopy.delete({
          where: { id: temporaryCopyId },
        });

        const releasedLock = await tx.documentEditLock.deleteMany({
          where: {
            documentId,
            userId,
            lockToken,
          },
        });

        if (releasedLock.count === 0) {
          throw new ConflictException(
            'Edit Lock gagal dilepaskan. Silakan ulangi proses.',
          );
        }

        return workingCopy;
      });

      // 7. Hapus file temporary setelah transaksi berhasil
      await unlink(temporaryFilePath).catch((error) => {
        console.error('TEMPORARY FILE CLEANUP ERROR:', error);
      });

      return {
        message:
          'Temporary Working Copy berhasil disimpan sebagai Working Copy Draft.',
        data: {
          ...result,
          fileSize: result.fileSize.toString(),
          editLockReleased: true,
        },
      };
    } catch (error) {
      // Hapus file permanen jika transaksi gagal
      await unlink(savedFile.absolutePath).catch(() => undefined);

      if (
        error instanceof ConflictException ||
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      console.error('SAVE TEMPORARY WORKING COPY ERROR:', error);

      throw new InternalServerErrorException(
        'Gagal menyimpan Temporary Working Copy.',
      );
    }
  }

  async cancelTemporaryWorkingCopy(
    documentId: string,
    temporaryCopyId: string,
    userId: string,
    lockToken: string,
  ) {
    const now = new Date();

    // 1. Pastikan Edit Lock masih aktif
    const editLock = await this.prisma.documentEditLock.findFirst({
      where: {
        documentId,
        userId,
        lockToken,
        expiresAt: { gt: now },
      },
      select: { id: true },
    });

    if (!editLock) {
      throw new ConflictException(
        'Edit Lock tidak aktif atau sudah kedaluwarsa.',
      );
    }

    // 2. Ambil Temporary Working Copy milik pengguna
    const temporaryCopy = await this.prisma.temporaryWorkingCopy.findFirst({
      where: {
        id: temporaryCopyId,
        documentId,
        createdById: userId,
        expiresAt: { gt: now },
      },
      select: {
        id: true,
        storageKey: true,
      },
    });

    if (!temporaryCopy) {
      throw new NotFoundException(
        'Temporary Working Copy tidak ditemukan atau sudah kedaluwarsa.',
      );
    }

    // 3. Validasi lokasi file
    const storageRoot = resolve(process.cwd(), 'storage');
    const temporaryFilePath = resolve(storageRoot, temporaryCopy.storageKey);

    if (
      temporaryFilePath === storageRoot ||
      !temporaryFilePath.startsWith(storageRoot + sep)
    ) {
      throw new BadRequestException(
        'Lokasi Temporary Working Copy tidak valid.',
      );
    }

    // 4. Hapus record temporary dan Edit Lock secara atomik
    await this.prisma.$transaction(async (tx) => {
      const currentLock = await tx.documentEditLock.findFirst({
        where: {
          documentId,
          userId,
          lockToken,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });

      if (!currentLock) {
        throw new ConflictException('Edit Lock sudah tidak aktif.');
      }

      const currentTemporary = await tx.temporaryWorkingCopy.findFirst({
        where: {
          id: temporaryCopyId,
          documentId,
          createdById: userId,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });

      if (!currentTemporary) {
        throw new ConflictException(
          'Temporary Working Copy sudah tidak tersedia.',
        );
      }

      await tx.temporaryWorkingCopy.delete({
        where: { id: temporaryCopyId },
      });

      const releasedLock = await tx.documentEditLock.deleteMany({
        where: {
          documentId,
          userId,
          lockToken,
        },
      });

      if (releasedLock.count === 0) {
        throw new ConflictException('Edit Lock gagal dilepaskan.');
      }
    });

    // 5. Hapus file fisik setelah transaksi berhasil
    await unlink(temporaryFilePath).catch((error) => {
      console.error('CANCEL TEMPORARY COPY CLEANUP ERROR:', error);
    });

    return {
      message: 'Temporary Working Copy berhasil dibatalkan.',
      data: {
        temporaryCopyId,
        cancelled: true,
        editLockReleased: true,
      },
    };
  }

  // =====================================================
  // CREATE WORKING COPY
  // =====================================================

  async createWorkingCopy(
    documentId: string,
    versionId: string,
    userId: string,
  ) {
    await this.assertCanAccessDocumentVersion(documentId, versionId, userId);
    const [user, document, sourceVersion] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          isActive: true,
          departmentId: true,
          userRoles: {
            select: {
              role: { select: { code: true } },
            },
          },
        },
      }),

      this.prisma.document.findFirst({
        where: {
          id: documentId,
          deletedAt: null,
        },
        select: {
          id: true,
          ownerId: true,
          workspaceType: true,
          departmentId: true,
          status: true,
        },
      }),

      this.prisma.documentVersion.findFirst({
        where: {
          id: versionId,
          documentId,
          isObsolete: false,
        },
        select: {
          id: true,
          originalFileName: true,
          storageKey: true,
          mimeType: true,
          fileSize: true,
          checksumSha256: true,
        },
      }),
    ]);

    if (!user || !user.isActive || !document || !sourceVersion) {
      throw new NotFoundException('Dokumen atau versi sumber tidak ditemukan.');
    }

    if (document.status === DocumentStatus.OBSOLETE) {
      throw new BadRequestException(
        'Dokumen Obsolete tidak dapat dibuatkan Working Copy.',
      );
    }

    const roleCodes = user.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );

    const isEnterpriseManager = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');

    if (!isEnterpriseManager && !isDepartmentHead) {
      throw new ForbiddenException(
        'Anda tidak memiliki izin membuat Working Copy.',
      );
    }

    let canCreateWorkingCopy = false;

    if (document.workspaceType === DocumentWorkspaceType.PERSONAL) {
      canCreateWorkingCopy = document.ownerId === userId;
    } else if (document.workspaceType === DocumentWorkspaceType.DEPARTMENT) {
      canCreateWorkingCopy =
        isEnterpriseManager ||
        (!!user.departmentId && document.departmentId === user.departmentId);
    }

    if (!canCreateWorkingCopy) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses edit pada dokumen ini.',
      );
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const sourcePath = resolve(storageRoot, sourceVersion.storageKey);

    if (
      sourcePath !== storageRoot &&
      !sourcePath.startsWith(storageRoot + sep)
    ) {
      throw new BadRequestException('Lokasi file sumber tidak valid.');
    }

    const now = new Date();
    const year = now.getFullYear().toString();
    const month = String(now.getMonth() + 1).padStart(2, '0');

    const relativeDirectory = join('working-copies', year, month);

    const storageDirectory = resolve(storageRoot, relativeDirectory);

    await mkdir(storageDirectory, { recursive: true });

    const fileName = `${randomUUID()}.copy`;
    const destinationPath = resolve(storageDirectory, fileName);

    const storageKey = join(relativeDirectory, fileName).replace(/\\/g, '/');

    try {
      await copyFile(sourcePath, destinationPath);

      const workingCopy = await this.prisma.$transaction(async (tx) => {
        // Lock dokumen agar tidak bersamaan dengan submit Approval.
        const lockedDocument = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Document"
    WHERE "id" = ${documentId}::uuid
      AND "deletedAt" IS NULL
    FOR UPDATE
  `;

        if (lockedDocument.length !== 1) {
          throw new NotFoundException('Dokumen Master tidak ditemukan.');
        }

        // Periksa Approval aktif.
        const activeApproval = await tx.approvalRequest.findFirst({
          where: {
            documentId,
            status: 'IN_PROGRESS',
          },
          select: {
            id: true,
            workingCopyId: true,
            submittedAt: true,
          },
        });

        if (activeApproval) {
          throw new ConflictException(
            'Working Copy tidak dapat dibuat karena dokumen sedang dalam proses Approval.',
          );
        }

        return tx.workingCopy.create({
          data: {
            documentId,
            sourceVersionId: versionId,
            createdById: userId,
            originalFileName: sourceVersion.originalFileName,
            storageKey,
            mimeType: sourceVersion.mimeType,
            fileSize: sourceVersion.fileSize,
            checksumSha256: sourceVersion.checksumSha256,
          },
          select: {
            id: true,
            documentId: true,
            sourceVersionId: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            status: true,
            createdAt: true,
          },
        });
      });

      return {
        message: 'Working Copy berhasil dibuat.',
        data: {
          ...workingCopy,
          fileSize: workingCopy.fileSize.toString(),
        },
      };
    } catch (error) {
      await unlink(destinationPath).catch(() => undefined);

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof ConflictException
      ) {
        throw error;
      }

      console.error('CREATE WORKING COPY ERROR:', error);

      throw new InternalServerErrorException('Gagal membuat Working Copy.');
    }
  }

  // =====================================================
  // GET WORKING COPY FILE
  // =====================================================

  async getWorkingCopyFile(
    documentId: string,
    workingCopyId: string,
    userId: string,
  ) {
    const workingCopy = await this.prisma.workingCopy.findFirst({
      where: {
        id: workingCopyId,
        documentId,
        createdById: userId,
        status: 'DRAFT',
        document: {
          deletedAt: null,
          status: {
            not: DocumentStatus.OBSOLETE,
          },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        originalFileName: true,
        storageKey: true,
        mimeType: true,
        fileSize: true,
        checksumSha256: true,
      },
    });

    if (!workingCopy) {
      throw new NotFoundException(
        'Working Copy tidak ditemukan atau Anda tidak memiliki akses.',
      );
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const filePath = resolve(storageRoot, workingCopy.storageKey);

    if (filePath === storageRoot || !filePath.startsWith(storageRoot + sep)) {
      throw new BadRequestException('Lokasi Working Copy tidak valid.');
    }

    // =====================================================
    // VERIFY WORKING COPY INTEGRITY (SHA-256)
    // =====================================================

    const fileStats = await stat(filePath).catch(() => null);

    if (!fileStats || !fileStats.isFile()) {
      throw new NotFoundException(
        'File Working Copy tidak ditemukan di penyimpanan.',
      );
    }

    const hash = createHash('sha256');

    try {
      for await (const chunk of createReadStream(filePath)) {
        hash.update(chunk);
      }
    } catch {
      throw new InternalServerErrorException(
        'File Working Copy gagal dibaca untuk verifikasi integritas.',
      );
    }

    const actualChecksum = hash.digest('hex');

    if (actualChecksum !== workingCopy.checksumSha256) {
      throw new InternalServerErrorException(
        'Verifikasi integritas gagal. File Working Copy terindikasi telah berubah atau rusak.',
      );
    }

    return {
      filePath,
      fileName: workingCopy.originalFileName,
      mimeType: workingCopy.mimeType,
      fileSize: workingCopy.fileSize.toString(),
    };
  }

  // =====================================================
  // SAVE WORKING COPY DRAFT
  // =====================================================

  async saveWorkingCopy(
    documentId: string,
    workingCopyId: string,
    file: Express.Multer.File,
    userId: string,
  ) {
    this.validateUploadFile(file);

    const workingCopy = await this.prisma.workingCopy.findFirst({
      where: {
        id: workingCopyId,
        documentId,
        createdById: userId,
        status: 'DRAFT',
        document: {
          deletedAt: null,
          status: {
            not: DocumentStatus.OBSOLETE,
          },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
        storageKey: true,
        document: {
          select: {
            workspaceType: true,
            ownerId: true,
            departmentId: true,
          },
        },
      },
    });

    if (!workingCopy) {
      throw new NotFoundException(
        'Working Copy tidak ditemukan atau tidak dapat diedit.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif.');
    }

    const roleCodes = user.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );

    const isEnterpriseManager = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');

    if (!isEnterpriseManager && !isDepartmentHead) {
      throw new ForbiddenException(
        'Anda tidak memiliki izin mengedit Working Copy.',
      );
    }

    const document = workingCopy.document;

    const canEdit =
      document.workspaceType === DocumentWorkspaceType.PERSONAL
        ? document.ownerId === userId
        : document.workspaceType === DocumentWorkspaceType.DEPARTMENT &&
          (isEnterpriseManager ||
            (!!user.departmentId &&
              document.departmentId === user.departmentId));

    if (!canEdit) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses edit pada dokumen ini.',
      );
    }

    const savedFile = await this.saveWorkingCopyFile(file);

    const storageRoot = resolve(process.cwd(), 'storage');
    const oldFilePath = resolve(storageRoot, workingCopy.storageKey);

    if (
      oldFilePath === storageRoot ||
      !oldFilePath.startsWith(storageRoot + sep)
    ) {
      await unlink(savedFile.absolutePath).catch(() => undefined);

      throw new BadRequestException('Lokasi Working Copy lama tidak valid.');
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.workingCopy.update({
          where: {
            id: workingCopy.id,
          },
          data: {
            originalFileName: file.originalname,
            storageKey: savedFile.storageKey,
            mimeType: file.mimetype,
            fileSize: BigInt(file.size),
            checksumSha256: savedFile.checksumSha256,
          },
          select: {
            id: true,
            documentId: true,
            sourceVersionId: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            status: true,
            updatedAt: true,
          },
        });
        await this.auditLogService.logInTransaction(tx, {
          actorUserId: userId,
          action: 'DOCUMENT_EDITED',
          entityType: 'DOCUMENT_VERSION',
          entityId: updated.sourceVersionId,
          metadata: {
            documentId,
            versionId: updated.sourceVersionId,
            workingCopyId: workingCopy.id,
            fileName: file.originalname,
            fileSize: file.size,
          },
        });
        return updated;
      });

      if (oldFilePath !== savedFile.absolutePath) {
        await unlink(oldFilePath).catch((error) => {
          console.error('OLD WORKING COPY CLEANUP ERROR:', error);
        });
      }

      return {
        message: 'Working Copy berhasil disimpan.',
        data: {
          ...result,
          fileSize: result.fileSize.toString(),
        },
      };
    } catch (error) {
      await unlink(savedFile.absolutePath).catch(() => undefined);

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      ) {
        throw error;
      }

      console.error('SAVE WORKING COPY ERROR:', error);

      throw new InternalServerErrorException('Gagal menyimpan Working Copy.');
    }
  }

  async publishWorkingCopyDirectly(
    documentId: string,
    workingCopyId: string,
    dto: UploadRevisionDto,
    userId: string,
  ) {
    // 1. Validasi akun dan role
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: { code: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif.');
    }

    const isDocumentControl = user.userRoles.some(
      ({ role }) => role.code === 'DOCUMENT_CONTROL',
    );

    if (!isDocumentControl) {
      throw new ForbiddenException(
        'Hanya Document Control yang dapat memublikasikan revisi secara langsung.',
      );
    }

    // 2. Validasi metadata revisi
    if (!['MAJOR', 'MINOR'].includes(dto.revisionType)) {
      throw new BadRequestException('Jenis revisi tidak valid.');
    }

    const changeNotes = dto.changeNotes?.trim();

    if (!changeNotes) {
      throw new BadRequestException('Catatan perubahan wajib diisi.');
    }

    const documentDate = new Date(dto.documentDate);

    if (Number.isNaN(documentDate.getTime())) {
      throw new BadRequestException('Tanggal dokumen tidak valid.');
    }

    let expiredAt: Date | null = null;

    if (dto.expiredAt) {
      expiredAt = new Date(dto.expiredAt);

      if (Number.isNaN(expiredAt.getTime())) {
        throw new BadRequestException('Tanggal kedaluwarsa tidak valid.');
      }

      if (expiredAt < documentDate) {
        throw new BadRequestException(
          'Tanggal kedaluwarsa tidak boleh sebelum tanggal dokumen.',
        );
      }
    }

    // 3. Ambil Working Copy
    const workingCopy = await this.prisma.workingCopy.findFirst({
      where: {
        id: workingCopyId,
        documentId,
        createdById: userId,
        status: 'DRAFT',
        document: {
          deletedAt: null,
          status: {
            not: DocumentStatus.OBSOLETE,
          },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
        documentId: true,
        originalFileName: true,
        storageKey: true,
        mimeType: true,
        fileSize: true,
        checksumSha256: true,
        createdById: true,
        document: {
          select: {
            documentNumber: true,
            title: true,
            workspaceType: true,
            ownerId: true,
            departmentId: true,
          },
        },
      },
    });

    if (!workingCopy) {
      throw new NotFoundException(
        'Working Copy tidak ditemukan atau tidak dapat dipublikasikan.',
      );
    }

    // 4. Validasi akses workspace
    const document = workingCopy.document;

    const canPublish =
      document.workspaceType === DocumentWorkspaceType.PERSONAL
        ? document.ownerId === userId
        : document.workspaceType === DocumentWorkspaceType.DEPARTMENT;

    if (!canPublish) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses untuk memublikasikan dokumen ini.',
      );
    }

    // 5. Buat versi resmi dan ubah status Working Copy
    // dalam satu transaksi
    const result = await this.prisma.$transaction(async (tx) => {
      const published = await this.publishWorkingCopyInTransaction(
        tx,
        {
          documentId: workingCopy.documentId,
          originalFileName: workingCopy.originalFileName,
          storageKey: workingCopy.storageKey,
          mimeType: workingCopy.mimeType,
          fileSize: workingCopy.fileSize,
          checksumSha256: workingCopy.checksumSha256,
          createdById: workingCopy.createdById,
        },
        {
          revisionType: dto.revisionType as 'MAJOR' | 'MINOR',
          documentDate,
          expiredAt,
          changeNotes,
        },
        userId,
      );

      const updatedWorkingCopy = await tx.workingCopy.update({
        where: { id: workingCopy.id },
        data: {
          status: 'PUBLISHED',
        },
        select: {
          id: true,
          status: true,
          updatedAt: true,
        },
      });

      return {
        ...published,
        workingCopy: updatedWorkingCopy,
      };
    });

    // 6. Response; the transactional publisher recorded the audit event.
    return {
      message: 'Revisi dokumen berhasil dipublikasikan.',
      data: {
        version: {
          ...result.version,
          fileSize: result.version.fileSize.toString(),
        },
        workingCopy: result.workingCopy,
        document: {
          id: result.document.id,
          documentNumber: document.documentNumber,
          title: document.title,
          currentMajorVersion: result.document.currentMajorVersion,
          currentMinorVersion: result.document.currentMinorVersion,
        },
      },
    };
  }

  // =====================================================
  // GET MY WORKING COPIES
  // =====================================================

  async getMyWorkingCopies(userId: string) {
    const workingCopies = await this.prisma.workingCopy.findMany({
      where: {
        createdById: userId,
        status: 'DRAFT',
        document: {
          deletedAt: null,
          status: {
            not: DocumentStatus.OBSOLETE,
          },
        },
        sourceVersion: { is: { isObsolete: false } },
      },
      select: {
        id: true,
        originalFileName: true,
        mimeType: true,
        fileSize: true,
        status: true,
        createdAt: true,
        updatedAt: true,

        document: {
          select: {
            id: true,
            documentNumber: true,
            title: true,
          },
        },

        sourceVersion: {
          select: {
            id: true,
            majorVersion: true,
            minorVersion: true,
            originalFileName: true,
          },
        },
      },
      orderBy: {
        updatedAt: 'desc',
      },
    });

    return workingCopies.map((item) => ({
      ...item,
      fileSize: item.fileSize.toString(),
      sourceVersion: {
        ...item.sourceVersion,
        version: `${item.sourceVersion.majorVersion}.${item.sourceVersion.minorVersion}`,
      },
    }));
  }

  // =====================================================
  // DOWNLOAD DOCUMENT VERSION
  // =====================================================

  async getVersionFile(documentId: string, versionId: string, userId: string) {
    await this.assertCanAccessDocumentVersion(documentId, versionId, userId);
    const version = await this.prisma.documentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
        document: {
          deletedAt: null,
        },
      },
      select: {
        originalFileName: true,
        storageKey: true,
        mimeType: true,
        fileSize: true,
        checksumSha256: true,
        document: {
          select: {
            status: true,
          },
        },
      },
    });

    if (!version) {
      throw new NotFoundException('Versi dokumen tidak ditemukan.');
    }

    if (version.document.status === DocumentStatus.OBSOLETE) {
      throw new BadRequestException('Dokumen Obsolete tidak dapat diunduh.');
    }

    const storageRoot = resolve(process.cwd(), 'storage');
    const filePath = resolve(storageRoot, version.storageKey);

    if (filePath !== storageRoot && !filePath.startsWith(storageRoot + sep)) {
      throw new BadRequestException('Lokasi file tidak valid.');
    }

    // =====================================================
    // VERIFY DOCUMENT INTEGRITY (SHA-256)
    // =====================================================

    const fileStats = await stat(filePath).catch(() => null);

    if (!fileStats || !fileStats.isFile()) {
      throw new NotFoundException(
        'File dokumen tidak ditemukan di penyimpanan.',
      );
    }

    const hash = createHash('sha256');

    try {
      for await (const chunk of createReadStream(filePath)) {
        hash.update(chunk);
      }
    } catch {
      throw new InternalServerErrorException(
        'File dokumen gagal dibaca untuk verifikasi integritas.',
      );
    }

    const actualChecksum = hash.digest('hex');

    if (actualChecksum !== version.checksumSha256) {
      throw new InternalServerErrorException(
        'Verifikasi integritas gagal. File dokumen terindikasi telah berubah atau rusak.',
      );
    }

    return {
      filePath,
      fileName: version.originalFileName,
      mimeType: version.mimeType,
      fileSize: version.fileSize.toString(),
    };
  }

  async recordSuccessfulDownload(
    documentId: string,
    versionId: string,
    userId: string,
  ) {
    await this.auditLogService.logOrThrow({
      actorUserId: userId,
      action: 'DOCUMENT_DOWNLOADED',
      entityType: 'DOCUMENT_VERSION',
      entityId: versionId,
      metadata: { documentId, versionId },
    });
  }

  // =====================================================
  // GET DOCUMENT LIST
  // =====================================================

  async findAll(
    page = 1,
    limit = 10,
    userId: string,
    workspaceType:
      DocumentWorkspaceType | 'ALL' = DocumentWorkspaceType.PERSONAL,
    departmentId?: string,
  ) {
    const skip = (page - 1) * limit;

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Pengguna tidak ditemukan.');
    }

    const roleCodes = user.userRoles.map((userRole) =>
      normalizeRoleCode(userRole.role.code),
    );

    const hasEnterpriseAccess = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');
    const isUserRole = roleCodes.includes('USER');

    const canAccessDepartmentWorkspace =
      hasEnterpriseAccess || isDepartmentHead || isUserRole;

    // Tolak akses langsung ke Departments Workspace
    // bagi role yang tidak memiliki hak akses.
    if (
      workspaceType === DocumentWorkspaceType.DEPARTMENT &&
      !canAccessDepartmentWorkspace
    ) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses ke Departments Workspace.',
      );
    }

    const departmentFilter = hasEnterpriseAccess
      ? {}
      : user.departmentId
        ? { departmentId: user.departmentId }
        : {
            id: '00000000-0000-0000-0000-000000000000',
          };

    // Filter berdasarkan workspace
    const where =
      workspaceType === 'ALL'
        ? {
            deletedAt: null,
            status: { not: DocumentStatus.OBSOLETE },
            ...(departmentId ? { departmentId } : {}),
            OR: [
              // Dokumen personal milik sendiri
              {
                workspaceType: DocumentWorkspaceType.PERSONAL,
                ownerId: userId,
              },

              // Dokumen department hanya untuk role yang berhak
              ...(canAccessDepartmentWorkspace
                ? [
                    {
                      workspaceType: DocumentWorkspaceType.DEPARTMENT,
                      ...departmentFilter,
                    },
                  ]
                : []),

              // Dokumen yang dipublikasikan melalui Share All
              {
                sharedToAllAt: {
                  not: null,
                },
              },
              {
                versions: { some: { sharedToAllAt: { not: null } } },
              },
              {
                versions: {
                  some: {
                    OR: this.audienceVersionAccessWhere(
                      roleCodes,
                      user.departmentId,
                    ),
                  },
                },
              },

              // Dokumen yang dibagikan langsung kepada pengguna
              {
                shares: {
                  some: {
                    sharedWithUserId: userId,
                    revokedAt: null,
                  },
                },
              },
            ],
          }
        : {
            deletedAt: null,
            status: { not: DocumentStatus.OBSOLETE },
            ...(departmentId ? { departmentId } : {}),
            workspaceType,
            ...(workspaceType === DocumentWorkspaceType.PERSONAL
              ? { ownerId: userId }
              : departmentFilter),
          };

    const [documents, total] = await Promise.all([
      this.prisma.document.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          updatedAt: 'desc',
        },
        include: {
          department: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
          owner: {
            select: {
              id: true,
              fullName: true,
              email: true,
            },
          },
          documentType: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
        },
      }),

      this.prisma.document.count({ where }),
    ]);

    return {
      data: documents,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  // =====================================================
  // GET DOCUMENT TYPES
  // =====================================================
  async findAllTypes() {
    return this.prisma.documentType.findMany({
      where: {
        isActive: true,
      },
      orderBy: {
        name: 'asc',
      },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
      },
    });
  }

  private async assertManagementMonitoringAccess(userId: string) {
    // The permission decorator is the capability gate. Keep this role check
    // because the endpoints expose organization-wide monitoring data, which
    // remains a Management-only business scope.
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: { code: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    const isManagement = user.userRoles.some(
      ({ role }) => role.code === 'MANAGEMENT',
    );

    if (!isManagement) {
      throw new ForbiddenException(
        'Hanya Management yang dapat mengakses Document Monitoring.',
      );
    }
  }

  private async getDepartmentHeadContext(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        departmentId: true,
        department: {
          select: {
            id: true,
            code: true,
            name: true,
            isActive: true,
          },
        },
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    const isDepartmentHead = user.userRoles.some(
      ({ role }) => normalizeRoleCode(role.code) === 'DEPARTMENT_HEAD',
    );

    if (!isDepartmentHead) {
      throw new ForbiddenException(
        'Hanya Kepala Bagian yang dapat mengakses laporan departemen.',
      );
    }

    if (!user.departmentId || !user.department || !user.department.isActive) {
      throw new ForbiddenException('Pengguna belum memiliki departemen aktif.');
    }

    return {
      departmentId: user.department.id,
      department: {
        id: user.department.id,
        code: user.department.code,
        name: user.department.name,
      },
    };
  }

  // =====================================================
  // DEPARTMENT REPORTS - DEPARTMENT HEAD
  // =====================================================
  async getDepartmentReports(userId: string) {
    const context = await this.getDepartmentHeadContext(userId);
    const monthRange = buildDepartmentReportMonthRange();

    const documentWhere = {
      departmentId: context.departmentId,
      workspaceType: DocumentWorkspaceType.DEPARTMENT,
      deletedAt: null,
    };

    const approvalWhere = {
      document: {
        departmentId: context.departmentId,
        workspaceType: DocumentWorkspaceType.DEPARTMENT,
        deletedAt: null,
      },
    };

    const signatureWhere = {
      document: {
        departmentId: context.departmentId,
        workspaceType: DocumentWorkspaceType.DEPARTMENT,
        deletedAt: null,
      },
    };

    const [
      totalDocuments,
      statusGroups,
      approvalGroups,
      recentDocuments,
      uploadTrendRows,
      approvalMonthlyRows,
      signatureMonthlyRows,
      signatureStatusGroups,
      approvalPendingGroups,
      pendingApprovalStepRows,
    ] = await Promise.all([
      this.prisma.document.count({
        where: documentWhere,
      }),

      this.prisma.document.groupBy({
        by: ['status'],
        where: documentWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.approvalRequest.groupBy({
        by: ['status'],
        where: approvalWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.document.findMany({
        where: documentWhere,
        orderBy: {
          updatedAt: 'desc',
        },
        take: 10,
        select: {
          id: true,
          documentNumber: true,
          title: true,
          status: true,
          updatedAt: true,
          documentType: {
            select: {
              name: true,
            },
          },
          owner: {
            select: {
              fullName: true,
            },
          },
        },
      }),

      this.prisma.$queryRaw<DepartmentReportUploadTrendRow[]>`
        SELECT to_char(date_trunc('month', ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "Document"
        WHERE "departmentId" = ${context.departmentId}::uuid
          AND "workspaceType" = 'DEPARTMENT'::"DocumentWorkspaceType"
          AND "deletedAt" IS NULL
          AND "createdAt" >= ${monthRange.start}::timestamp
          AND "createdAt" < ${monthRange.end}::timestamp
        GROUP BY 1
        ORDER BY 1
      `,

      this.prisma.$queryRaw<DepartmentReportMonthlyRow[]>`
        SELECT 'submitted' AS kind,
               to_char(date_trunc('month', (ar."submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "ApprovalRequest" ar
        INNER JOIN "Document" d ON d.id = ar."documentId"
        WHERE d."departmentId" = ${context.departmentId}::uuid
          AND d."workspaceType" = 'DEPARTMENT'::"DocumentWorkspaceType"
          AND d."deletedAt" IS NULL
          AND ar."submittedAt" >= ${monthRange.start}::timestamp
          AND ar."submittedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT ar."status"::text AS kind,
               to_char(date_trunc('month', (ar."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "ApprovalRequest" ar
        INNER JOIN "Document" d ON d.id = ar."documentId"
        WHERE d."departmentId" = ${context.departmentId}::uuid
          AND d."workspaceType" = 'DEPARTMENT'::"DocumentWorkspaceType"
          AND d."deletedAt" IS NULL
          AND ar."completedAt" IS NOT NULL
          AND ar."completedAt" >= ${monthRange.start}::timestamp
          AND ar."completedAt" < ${monthRange.end}::timestamp
          AND ar."status"::text IN ('APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED')
        GROUP BY 1, 2
      `,

      this.prisma.$queryRaw<DepartmentReportMonthlyRow[]>`
        SELECT 'submitted' AS kind,
               to_char(date_trunc('month', (sr."submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."departmentId" = ${context.departmentId}::uuid
          AND d."workspaceType" = 'DEPARTMENT'::"DocumentWorkspaceType"
          AND d."deletedAt" IS NULL
          AND sr."submittedAt" >= ${monthRange.start}::timestamp
          AND sr."submittedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT 'completed' AS kind,
               to_char(date_trunc('month', (sr."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."departmentId" = ${context.departmentId}::uuid
          AND d."workspaceType" = 'DEPARTMENT'::"DocumentWorkspaceType"
          AND d."deletedAt" IS NULL
          AND sr."completedAt" IS NOT NULL
          AND sr."completedAt" >= ${monthRange.start}::timestamp
          AND sr."completedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT 'cancelled' AS kind,
               to_char(date_trunc('month', (sr."cancelledAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."departmentId" = ${context.departmentId}::uuid
          AND d."workspaceType" = 'DEPARTMENT'::"DocumentWorkspaceType"
          AND d."deletedAt" IS NULL
          AND sr."cancelledAt" IS NOT NULL
          AND sr."cancelledAt" >= ${monthRange.start}::timestamp
          AND sr."cancelledAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
      `,

      this.prisma.signatureRequest.groupBy({
        by: ['status'],
        where: signatureWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.approvalRequest.groupBy({
        by: ['revisionType'],
        where: {
          ...approvalWhere,
          status: ApprovalRequestStatus.IN_PROGRESS,
        },
        _count: {
          _all: true,
        },
      }),

      this.prisma.$queryRaw<Array<{ total: number | bigint }>>`
        SELECT COUNT(*)::int AS total
        FROM "ApprovalStepInstance" s
        INNER JOIN "ApprovalRequest" ar ON ar.id = s."approvalRequestId"
        INNER JOIN "Document" d ON d.id = ar."documentId"
        WHERE s."status" = 'PENDING'::"ApprovalStepStatus"
          AND s."stepOrder" = ar."currentStepOrder"
          AND ar."status" = 'IN_PROGRESS'::"ApprovalRequestStatus"
          AND ar."revisionType" IS NULL
          AND d."departmentId" = ${context.departmentId}::uuid
          AND d."workspaceType" = 'DEPARTMENT'::"DocumentWorkspaceType"
          AND d."deletedAt" IS NULL
      `,
    ]);

    const documentStatusMap = new Map(
      statusGroups.map((item) => [item.status, item._count._all]),
    );

    const approvalStatusMap = new Map(
      approvalGroups.map((item) => [item.status, item._count._all]),
    );

    const uploadTrendByMonth = new Map(
      uploadTrendRows.map((row) => [row.month, Number(row.total)]),
    );

    const uploadTrend = monthRange.months.map((month) => ({
      month,
      total: uploadTrendByMonth.get(month) ?? 0,
    }));

    const approvalMonthlyByMonth = new Map<
      string,
      DepartmentReportApprovalMonthlyBucket
    >(
      monthRange.months.map((month) => [
        month,
        {
          month,
          submitted: 0,
          approved: 0,
          rejected: 0,
          returned: 0,
          cancelled: 0,
        },
      ]),
    );

    for (const row of approvalMonthlyRows) {
      const bucket = approvalMonthlyByMonth.get(row.month);
      if (!bucket) continue;

      const total = Number(row.total);

      if (row.kind === 'submitted') {
        bucket.submitted += total;
      } else if (row.kind === ApprovalRequestStatus.APPROVED) {
        bucket.approved += total;
      } else if (row.kind === ApprovalRequestStatus.REJECTED) {
        bucket.rejected += total;
      } else if (row.kind === ApprovalRequestStatus.RETURNED) {
        bucket.returned += total;
      } else if (row.kind === ApprovalRequestStatus.CANCELLED) {
        bucket.cancelled += total;
      }
    }

    const approvalMonthly = monthRange.months.map(
      (month) =>
        approvalMonthlyByMonth.get(month) ?? {
          month,
          submitted: 0,
          approved: 0,
          rejected: 0,
          returned: 0,
          cancelled: 0,
        },
    );

    const signatureMonthlyByMonth = new Map<
      string,
      DepartmentReportSignatureMonthlyBucket
    >(
      monthRange.months.map((month) => [
        month,
        { month, submitted: 0, completed: 0, cancelled: 0 },
      ]),
    );

    for (const row of signatureMonthlyRows) {
      const bucket = signatureMonthlyByMonth.get(row.month);
      if (!bucket) continue;

      const total = Number(row.total);

      if (row.kind === 'submitted') {
        bucket.submitted += total;
      } else if (row.kind === 'completed') {
        bucket.completed += total;
      } else if (row.kind === 'cancelled') {
        bucket.cancelled += total;
      }
    }

    const signatureMonthly = monthRange.months.map(
      (month) =>
        signatureMonthlyByMonth.get(month) ?? {
          month,
          submitted: 0,
          completed: 0,
          cancelled: 0,
        },
    );

    const signatureStatusMap = new Map(
      signatureStatusGroups.map((item) => [item.status, item._count._all]),
    );

    const signaturesByStatus = Object.values(SignatureRequestStatus).map(
      (status) => ({
        status,
        total: signatureStatusMap.get(status) ?? 0,
      }),
    );

    let pendingReviewRequests = 0;
    let pendingApprovals = 0;

    for (const group of approvalPendingGroups) {
      if (group.revisionType === null) {
        pendingApprovals += group._count._all;
      } else {
        pendingReviewRequests += group._count._all;
      }
    }

    const pendingApprovalSteps = Number(pendingApprovalStepRows[0]?.total ?? 0);

    const pendingSignatures = PENDING_SIGNATURE_REQUEST_STATUSES.reduce(
      (total, status) => total + (signatureStatusMap.get(status) ?? 0),
      0,
    );

    const activeDocuments =
      totalDocuments -
      (documentStatusMap.get(DocumentStatus.ARCHIVED) ?? 0) -
      (documentStatusMap.get(DocumentStatus.OBSOLETE) ?? 0);

    const obsoleteDocuments =
      documentStatusMap.get(DocumentStatus.OBSOLETE) ?? 0;

    const totalApprovalRequests = approvalGroups.reduce(
      (total, item) => total + item._count._all,
      0,
    );

    return {
      department: context.department,

      overview: {
        totalDocuments,
        activeDocuments,
        obsoleteDocuments,
        pendingReview: pendingReviewRequests,
        pendingApprovals,
        pendingSignatures,
      },

      documents: {
        byStatus: Object.values(DocumentStatus).map((status) => ({
          status,
          total: documentStatusMap.get(status) ?? 0,
        })),
        uploadTrend,
      },

      approvals: {
        total: totalApprovalRequests,
        inProgress:
          approvalStatusMap.get(ApprovalRequestStatus.IN_PROGRESS) ?? 0,
        approved: approvalStatusMap.get(ApprovalRequestStatus.APPROVED) ?? 0,
        rejected: approvalStatusMap.get(ApprovalRequestStatus.REJECTED) ?? 0,
        returned: approvalStatusMap.get(ApprovalRequestStatus.RETURNED) ?? 0,
        cancelled: approvalStatusMap.get(ApprovalRequestStatus.CANCELLED) ?? 0,
        monthly: approvalMonthly,
      },

      signatures: {
        byStatus: signaturesByStatus,
        monthly: signatureMonthly,
      },

      pendingTasks: {
        reviewRequests: pendingReviewRequests,
        approvalSteps: pendingApprovalSteps,
        signatureTasks: pendingSignatures,
        total:
          pendingReviewRequests + pendingApprovalSteps + pendingSignatures,
      },

      recentDocuments,
    };
  }

  // =====================================================
  // DOCUMENT CONTROL REPORTS - DOCUMENT CONTROL & SUPERADMIN
  // =====================================================

  private async getDocumentControlContext(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    const hasDocumentControlAccess = user.userRoles.some(({ role }) => {
      const code = normalizeRoleCode(role.code);
      return code === 'DOCUMENT_CONTROL' || code === 'SUPERADMIN';
    });

    if (!hasDocumentControlAccess) {
      throw new ForbiddenException(
        'Hanya Document Control atau Superadmin yang dapat mengakses laporan Document Control.',
      );
    }
  }

  async getDocumentControlReports(userId: string) {
    await this.getDocumentControlContext(userId);
    const monthRange = buildDepartmentReportMonthRange();
    const periodStart = new Date(`${monthRange.start.replace(' ', 'T')}Z`);
    const periodEnd = new Date(`${monthRange.end.replace(' ', 'T')}Z`);

    const documentWhere = {
      deletedAt: null,
    };

    const activeDocumentWhere = {
      deletedAt: null,
      status: {
        notIn: [DocumentStatus.ARCHIVED, DocumentStatus.OBSOLETE],
      },
      NOT: {
        versions: {
          some: {
            isOriginal: true,
            isObsolete: true,
          },
        },
      },
    };

    const obsoleteDocumentWhere = {
      deletedAt: null,
      OR: [
        { status: DocumentStatus.OBSOLETE },
        {
          versions: {
            some: {
              isOriginal: true,
              isObsolete: true,
            },
          },
        },
      ],
    };

    const approvalWhere = {
      document: {
        deletedAt: null,
      },
    };

    const signatureWhere = {
      document: {
        deletedAt: null,
      },
    };

    const auditWhere = {
      createdAt: {
        gte: periodStart,
        lt: periodEnd,
      },
    };

    const [
      totalDocuments,
      activeDocuments,
      obsoleteDocuments,
      documentStatusGroups,
      documentClassificationGroups,
      documentWorkspaceGroups,
      documentDepartmentGroups,
      departments,
      uploadTrendRows,
      approvalStatusGroups,
      approvalMonthlyRows,
      signatureStatusGroups,
      signatureManagementReviewGroups,
      signatureMonthlyRows,
      pendingApprovalStepRows,
      auditTotalEvents,
      auditCategoryGroups,
      auditRecentEvents,
      auditActivityTrendRows,
      recentDocuments,
    ] = await Promise.all([
      this.prisma.document.count({
        where: documentWhere,
      }),

      this.prisma.document.count({
        where: activeDocumentWhere,
      }),

      this.prisma.document.count({
        where: obsoleteDocumentWhere,
      }),

      this.prisma.document.groupBy({
        by: ['status'],
        where: documentWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.document.groupBy({
        by: ['classification'],
        where: documentWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.document.groupBy({
        by: ['workspaceType'],
        where: documentWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.document.groupBy({
        by: ['departmentId'],
        where: {
          deletedAt: null,
          departmentId: {
            not: null,
          },
        },
        _count: {
          _all: true,
        },
      }),

      this.prisma.department.findMany({
        where: { isActive: true },
        select: {
          id: true,
          code: true,
          name: true,
        },
        orderBy: {
          name: 'asc',
        },
      }),

      this.prisma.$queryRaw<DepartmentReportUploadTrendRow[]>`
        SELECT to_char(date_trunc('month', ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "Document"
        WHERE "deletedAt" IS NULL
          AND "createdAt" >= ${monthRange.start}::timestamp
          AND "createdAt" < ${monthRange.end}::timestamp
        GROUP BY 1
        ORDER BY 1
      `,

      this.prisma.approvalRequest.groupBy({
        by: ['status'],
        where: approvalWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.$queryRaw<DepartmentReportMonthlyRow[]>`
        SELECT 'submitted' AS kind,
               to_char(date_trunc('month', (ar."submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "ApprovalRequest" ar
        INNER JOIN "Document" d ON d.id = ar."documentId"
        WHERE d."deletedAt" IS NULL
          AND ar."submittedAt" >= ${monthRange.start}::timestamp
          AND ar."submittedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT ar."status"::text AS kind,
               to_char(date_trunc('month', (ar."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "ApprovalRequest" ar
        INNER JOIN "Document" d ON d.id = ar."documentId"
        WHERE d."deletedAt" IS NULL
          AND ar."completedAt" IS NOT NULL
          AND ar."completedAt" >= ${monthRange.start}::timestamp
          AND ar."completedAt" < ${monthRange.end}::timestamp
          AND ar."status"::text IN ('APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED')
        GROUP BY 1, 2
      `,

      this.prisma.signatureRequest.groupBy({
        by: ['status'],
        where: signatureWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.signatureRequest.groupBy({
        by: ['managementReviewStatus'],
        where: signatureWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.$queryRaw<DepartmentReportMonthlyRow[]>`
        SELECT 'submitted' AS kind,
               to_char(date_trunc('month', (sr."submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."deletedAt" IS NULL
          AND sr."submittedAt" >= ${monthRange.start}::timestamp
          AND sr."submittedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT 'completed' AS kind,
               to_char(date_trunc('month', (sr."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."deletedAt" IS NULL
          AND sr."completedAt" IS NOT NULL
          AND sr."completedAt" >= ${monthRange.start}::timestamp
          AND sr."completedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT 'cancelled' AS kind,
               to_char(date_trunc('month', (sr."cancelledAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."deletedAt" IS NULL
          AND sr."cancelledAt" IS NOT NULL
          AND sr."cancelledAt" >= ${monthRange.start}::timestamp
          AND sr."cancelledAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
      `,

      this.prisma.$queryRaw<Array<{ total: number | bigint }>>`
        SELECT COUNT(*)::int AS total
        FROM "ApprovalStepInstance" s
        INNER JOIN "ApprovalRequest" ar ON ar.id = s."approvalRequestId"
        INNER JOIN "Document" d ON d.id = ar."documentId"
        INNER JOIN "Role" r ON r.id = s."approverRoleId"
        WHERE s."status" = 'PENDING'::"ApprovalStepStatus"
          AND s."stepOrder" = ar."currentStepOrder"
          AND ar."status" = 'IN_PROGRESS'::"ApprovalRequestStatus"
          AND d."deletedAt" IS NULL
          AND r."code" = 'DOCUMENT_CONTROL'
      `,

      this.prisma.auditLog.count({
        where: auditWhere,
      }),

      this.prisma.auditLog.groupBy({
        by: ['entityType'],
        where: auditWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.auditLog.findMany({
        where: auditWhere,
        orderBy: {
          createdAt: 'desc',
        },
        take: 10,
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          actorUserId: true,
          createdAt: true,
          actor: {
            select: {
              id: true,
              fullName: true,
            },
          },
        },
      }),

      this.prisma.$queryRaw<DepartmentReportUploadTrendRow[]>`
        SELECT to_char(date_trunc('month', ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "AuditLog"
        WHERE "createdAt" >= ${monthRange.start}::timestamp
          AND "createdAt" < ${monthRange.end}::timestamp
        GROUP BY 1
        ORDER BY 1
      `,

      this.prisma.document.findMany({
        where: documentWhere,
        orderBy: {
          updatedAt: 'desc',
        },
        take: 10,
        select: {
          id: true,
          documentNumber: true,
          title: true,
          status: true,
          classification: true,
          workspaceType: true,
          updatedAt: true,
          documentType: {
            select: {
              name: true,
            },
          },
          owner: {
            select: {
              fullName: true,
            },
          },
          department: {
            select: {
              name: true,
            },
          },
        },
      }),
    ]);

    const documentStatusMap = new Map(
      documentStatusGroups.map((item) => [item.status, item._count._all]),
    );
    const documentClassificationMap = new Map(
      documentClassificationGroups.map((item) => [
        item.classification,
        item._count._all,
      ]),
    );
    const documentWorkspaceMap = new Map(
      documentWorkspaceGroups.map((item) => [
        item.workspaceType,
        item._count._all,
      ]),
    );
    const documentDepartmentMap = new Map(
      documentDepartmentGroups.map((item) => [
        item.departmentId,
        item._count._all,
      ]),
    );

    const uploadTrendByMonth = new Map(
      uploadTrendRows.map((row) => [row.month, Number(row.total)]),
    );
    const uploadTrend = monthRange.months.map((month) => ({
      month,
      total: uploadTrendByMonth.get(month) ?? 0,
    }));

    const approvalStatusMap = new Map(
      approvalStatusGroups.map((item) => [item.status, item._count._all]),
    );
    const totalApprovalRequests = approvalStatusGroups.reduce(
      (total, item) => total + item._count._all,
      0,
    );

    const approvalMonthlyByMonth = new Map<
      string,
      DepartmentReportApprovalMonthlyBucket
    >(
      monthRange.months.map((month) => [
        month,
        {
          month,
          submitted: 0,
          approved: 0,
          rejected: 0,
          returned: 0,
          cancelled: 0,
        },
      ]),
    );
    for (const row of approvalMonthlyRows) {
      const bucket = approvalMonthlyByMonth.get(row.month);
      if (!bucket) continue;

      const total = Number(row.total);

      if (row.kind === 'submitted') {
        bucket.submitted += total;
      } else if (row.kind === ApprovalRequestStatus.APPROVED) {
        bucket.approved += total;
      } else if (row.kind === ApprovalRequestStatus.REJECTED) {
        bucket.rejected += total;
      } else if (row.kind === ApprovalRequestStatus.RETURNED) {
        bucket.returned += total;
      } else if (row.kind === ApprovalRequestStatus.CANCELLED) {
        bucket.cancelled += total;
      }
    }
    const approvalMonthly = monthRange.months.map(
      (month) =>
        approvalMonthlyByMonth.get(month) ?? {
          month,
          submitted: 0,
          approved: 0,
          rejected: 0,
          returned: 0,
          cancelled: 0,
        },
    );

    const signatureStatusMap = new Map(
      signatureStatusGroups.map((item) => [item.status, item._count._all]),
    );
    const signaturesByStatus = Object.values(SignatureRequestStatus).map(
      (status) => ({
        status,
        total: signatureStatusMap.get(status) ?? 0,
      }),
    );

    const signatureManagementReviewMap = new Map(
      signatureManagementReviewGroups.map((item) => [
        item.managementReviewStatus,
        item._count._all,
      ]),
    );
    const managementReviewByStatus = Object.values(
      SignatureManagementReviewStatus,
    ).map((status) => ({
      status,
      total: signatureManagementReviewMap.get(status) ?? 0,
    }));

    const signatureMonthlyByMonth = new Map<
      string,
      DepartmentReportSignatureMonthlyBucket
    >(
      monthRange.months.map((month) => [
        month,
        { month, submitted: 0, completed: 0, cancelled: 0 },
      ]),
    );
    for (const row of signatureMonthlyRows) {
      const bucket = signatureMonthlyByMonth.get(row.month);
      if (!bucket) continue;

      const total = Number(row.total);

      if (row.kind === 'submitted') {
        bucket.submitted += total;
      } else if (row.kind === 'completed') {
        bucket.completed += total;
      } else if (row.kind === 'cancelled') {
        bucket.cancelled += total;
      }
    }
    const signatureMonthly = monthRange.months.map(
      (month) =>
        signatureMonthlyByMonth.get(month) ?? {
          month,
          submitted: 0,
          completed: 0,
          cancelled: 0,
        },
    );

    const pendingApprovalSteps = Number(
      pendingApprovalStepRows[0]?.total ?? 0,
    );
    const pendingSignatureReview =
      (signatureStatusMap.get(SignatureRequestStatus.SUBMITTED) ?? 0) +
      (signatureStatusMap.get(SignatureRequestStatus.UNDER_REVIEW) ?? 0);
    const pendingCorrection =
      signatureStatusMap.get(SignatureRequestStatus.NEEDS_CORRECTION) ?? 0;
    const pendingManagementReview =
      signatureStatusMap.get(SignatureRequestStatus.PENDING_MANAGEMENT_REVIEW) ??
      0;

    const auditActivityTrendByMonth = new Map(
      auditActivityTrendRows.map((row) => [row.month, Number(row.total)]),
    );
    const auditActivityTrend = monthRange.months.map((month) => ({
      month,
      total: auditActivityTrendByMonth.get(month) ?? 0,
    }));
    const auditByCategory = auditCategoryGroups
      .map((item) => ({
        category: item.entityType,
        total: item._count._all,
      }))
      .sort((left, right) => right.total - left.total);

    return {
      overview: {
        totalDocuments,
        activeDocuments,
        obsoleteDocuments,
        pendingApprovals: pendingApprovalSteps,
        pendingSignatureReview,
        pendingCorrection,
        pendingManagementReview,
      },

      documents: {
        byStatus: Object.values(DocumentStatus).map((status) => ({
          status,
          total: documentStatusMap.get(status) ?? 0,
        })),
        byClassification: Object.values(DocumentClassification).map(
          (classification) => ({
            classification,
            total: documentClassificationMap.get(classification) ?? 0,
          }),
        ),
        byWorkspace: Object.values(DocumentWorkspaceType).map(
          (workspaceType) => ({
            workspaceType,
            total: documentWorkspaceMap.get(workspaceType) ?? 0,
          }),
        ),
        byDepartment: departments.map((department) => ({
          departmentId: department.id,
          code: department.code,
          name: department.name,
          total: documentDepartmentMap.get(department.id) ?? 0,
        })),
        uploadTrend,
      },

      approvals: {
        total: totalApprovalRequests,
        byStatus: Object.values(ApprovalRequestStatus).map((status) => ({
          status,
          total: approvalStatusMap.get(status) ?? 0,
        })),
        monthly: approvalMonthly,
      },

      signatures: {
        byStatus: signaturesByStatus,
        monthly: signatureMonthly,
        managementReview: managementReviewByStatus,
      },

      pendingTasks: {
        approvalInbox: pendingApprovalSteps,
        signatureIncoming: pendingSignatureReview,
        pendingCorrection,
        obsoleteDocuments,
        total:
          pendingApprovalSteps +
          pendingSignatureReview +
          pendingCorrection +
          obsoleteDocuments,
      },

      audit: {
        totalEvents: auditTotalEvents,
        byCategory: auditByCategory,
        recentEvents: auditRecentEvents,
        activityTrend: auditActivityTrend,
      },

      recentDocuments,
    };
  }

  // =====================================================
  // MANAGEMENT REPORTS - MANAGEMENT
  // =====================================================

  private async getManagementReportContext(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        departmentId: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    const isManagement = user.userRoles.some(
      ({ role }) => normalizeRoleCode(role.code) === 'MANAGEMENT',
    );

    if (!isManagement) {
      throw new ForbiddenException(
        'Hanya Management yang dapat mengakses laporan Management.',
      );
    }

    return {
      userId,
      departmentId: user.departmentId,
    };
  }

  async getManagementReports(userId: string) {
    const context = await this.getManagementReportContext(userId);
    const visibleDocumentWhere = await this.getVisibleDocumentWhere(userId);
    const monthRange = buildDepartmentReportMonthRange();

    const documentWhere = {
      deletedAt: null,
    };

    const activeDocumentWhere = {
      deletedAt: null,
      status: {
        notIn: [DocumentStatus.ARCHIVED, DocumentStatus.OBSOLETE],
      },
      NOT: {
        versions: {
          some: {
            isOriginal: true,
            isObsolete: true,
          },
        },
      },
    };

    const obsoleteDocumentWhere = {
      deletedAt: null,
      OR: [
        { status: DocumentStatus.OBSOLETE },
        {
          versions: {
            some: {
              isOriginal: true,
              isObsolete: true,
            },
          },
        },
      ],
    };

    const approvalWhere = {
      document: {
        deletedAt: null,
      },
    };

    const signatureWhere = {
      document: {
        deletedAt: null,
      },
    };

    const [
      totalDocuments,
      activeDocuments,
      obsoleteDocuments,
      documentStatusGroups,
      documentClassificationGroups,
      documentWorkspaceGroups,
      documentDepartmentGroups,
      departments,
      uploadTrendRows,
      approvalStatusGroups,
      approvalMonthlyRows,
      signatureStatusGroups,
      signatureManagementReviewGroups,
      signatureMonthlyRows,
      enterprisePendingManagementRows,
      personalApprovalInboxRows,
      managementReviewTaskCount,
      mySignatureTaskCount,
      pendingManagementReviewCount,
      recentDocuments,
    ] = await Promise.all([
      this.prisma.document.count({
        where: documentWhere,
      }),

      this.prisma.document.count({
        where: activeDocumentWhere,
      }),

      this.prisma.document.count({
        where: obsoleteDocumentWhere,
      }),

      this.prisma.document.groupBy({
        by: ['status'],
        where: documentWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.document.groupBy({
        by: ['classification'],
        where: documentWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.document.groupBy({
        by: ['workspaceType'],
        where: documentWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.document.groupBy({
        by: ['departmentId'],
        where: {
          deletedAt: null,
          departmentId: {
            not: null,
          },
        },
        _count: {
          _all: true,
        },
      }),

      this.prisma.department.findMany({
        where: { isActive: true },
        select: {
          id: true,
          code: true,
          name: true,
        },
        orderBy: {
          name: 'asc',
        },
      }),

      this.prisma.$queryRaw<DepartmentReportUploadTrendRow[]>`
        SELECT to_char(date_trunc('month', ("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "Document"
        WHERE "deletedAt" IS NULL
          AND "createdAt" >= ${monthRange.start}::timestamp
          AND "createdAt" < ${monthRange.end}::timestamp
        GROUP BY 1
        ORDER BY 1
      `,

      this.prisma.approvalRequest.groupBy({
        by: ['status'],
        where: approvalWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.$queryRaw<DepartmentReportMonthlyRow[]>`
        SELECT 'submitted' AS kind,
               to_char(date_trunc('month', (ar."submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "ApprovalRequest" ar
        INNER JOIN "Document" d ON d.id = ar."documentId"
        WHERE d."deletedAt" IS NULL
          AND ar."submittedAt" >= ${monthRange.start}::timestamp
          AND ar."submittedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT ar."status"::text AS kind,
               to_char(date_trunc('month', (ar."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "ApprovalRequest" ar
        INNER JOIN "Document" d ON d.id = ar."documentId"
        WHERE d."deletedAt" IS NULL
          AND ar."completedAt" IS NOT NULL
          AND ar."completedAt" >= ${monthRange.start}::timestamp
          AND ar."completedAt" < ${monthRange.end}::timestamp
          AND ar."status"::text IN ('APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED')
        GROUP BY 1, 2
      `,

      this.prisma.signatureRequest.groupBy({
        by: ['status'],
        where: signatureWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.signatureRequest.groupBy({
        by: ['managementReviewStatus'],
        where: signatureWhere,
        _count: {
          _all: true,
        },
      }),

      this.prisma.$queryRaw<DepartmentReportMonthlyRow[]>`
        SELECT 'submitted' AS kind,
               to_char(date_trunc('month', (sr."submittedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."deletedAt" IS NULL
          AND sr."submittedAt" >= ${monthRange.start}::timestamp
          AND sr."submittedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT 'completed' AS kind,
               to_char(date_trunc('month', (sr."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."deletedAt" IS NULL
          AND sr."completedAt" IS NOT NULL
          AND sr."completedAt" >= ${monthRange.start}::timestamp
          AND sr."completedAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
        UNION ALL
        SELECT 'cancelled' AS kind,
               to_char(date_trunc('month', (sr."cancelledAt" AT TIME ZONE 'UTC') AT TIME ZONE ${monthRange.timeZone}), 'YYYY-MM') AS month,
               COUNT(*)::int AS total
        FROM "SignatureRequest" sr
        INNER JOIN "Document" d ON d.id = sr."documentId"
        WHERE d."deletedAt" IS NULL
          AND sr."cancelledAt" IS NOT NULL
          AND sr."cancelledAt" >= ${monthRange.start}::timestamp
          AND sr."cancelledAt" < ${monthRange.end}::timestamp
        GROUP BY 1, 2
      `,

      this.prisma.$queryRaw<Array<{ total: number | bigint }>>`
        SELECT COUNT(*)::int AS total
        FROM "ApprovalStepInstance" s
        INNER JOIN "ApprovalRequest" ar ON ar.id = s."approvalRequestId"
        INNER JOIN "Document" d ON d.id = ar."documentId"
        INNER JOIN "Role" r ON r.id = s."approverRoleId"
        WHERE s."status" = 'PENDING'::"ApprovalStepStatus"
          AND s."stepOrder" = ar."currentStepOrder"
          AND ar."status" = 'IN_PROGRESS'::"ApprovalRequestStatus"
          AND d."deletedAt" IS NULL
          AND r."code" = 'MANAGEMENT'
      `,

      this.prisma.$queryRaw<Array<{ total: number | bigint }>>`
        SELECT COUNT(*)::int AS total
        FROM "ApprovalStepInstance" s
        INNER JOIN "ApprovalRequest" ar ON ar.id = s."approvalRequestId"
        INNER JOIN "Document" d ON d.id = ar."documentId"
        INNER JOIN "Role" r ON r.id = s."approverRoleId"
        WHERE s."status" = 'PENDING'::"ApprovalStepStatus"
          AND s."stepOrder" = ar."currentStepOrder"
          AND ar."status" = 'IN_PROGRESS'::"ApprovalRequestStatus"
          AND d."deletedAt" IS NULL
          AND r."code" = 'MANAGEMENT'
          AND (
            (
              s."assignedUserId" IS NOT NULL
              AND s."assignedUserId" = ${context.userId}::uuid
            )
            OR (
              s."assignedUserId" IS NULL
              AND (
                s."departmentScope" = 'ANY_DEPARTMENT'::"WorkflowDepartmentScope"
                OR (
                  s."departmentScope" = 'DOCUMENT_DEPARTMENT'::"WorkflowDepartmentScope"
                  AND ${context.departmentId}::uuid IS NOT NULL
                  AND d."departmentId" = ${context.departmentId}::uuid
                )
                OR (
                  s."departmentScope" = 'SPECIFIC_DEPARTMENT'::"WorkflowDepartmentScope"
                  AND s."specificDepartmentId" = ${context.departmentId}::uuid
                )
              )
            )
          )
      `,

      this.prisma.signatureRequest.count({
        where: {
          managementReviewerId: context.userId,
          managementReviewStatus: SignatureManagementReviewStatus.PENDING,
          status: SignatureRequestStatus.PENDING_MANAGEMENT_REVIEW,
        },
      }),

      this.prisma.signatureSigner.count({
        where: {
          signerUserId: context.userId,
          status: 'PENDING',
          signatureRequest: {
            is: {
              status: SignatureRequestStatus.IN_SIGNATURE,
            },
          },
        },
      }),

      this.prisma.signatureRequest.count({
        where: {
          status: SignatureRequestStatus.PENDING_MANAGEMENT_REVIEW,
          managementReviewStatus: SignatureManagementReviewStatus.PENDING,
          document: {
            deletedAt: null,
          },
        },
      }),

      this.prisma.document.findMany({
        where: visibleDocumentWhere,
        orderBy: {
          updatedAt: 'desc',
        },
        take: 10,
        select: {
          id: true,
          documentNumber: true,
          title: true,
          status: true,
          classification: true,
          workspaceType: true,
          updatedAt: true,
          documentType: {
            select: {
              name: true,
            },
          },
          owner: {
            select: {
              fullName: true,
            },
          },
          department: {
            select: {
              name: true,
            },
          },
        },
      }),
    ]);

    const documentStatusMap = new Map(
      documentStatusGroups.map((item) => [item.status, item._count._all]),
    );
    const documentClassificationMap = new Map(
      documentClassificationGroups.map((item) => [
        item.classification,
        item._count._all,
      ]),
    );
    const documentWorkspaceMap = new Map(
      documentWorkspaceGroups.map((item) => [
        item.workspaceType,
        item._count._all,
      ]),
    );
    const documentDepartmentMap = new Map(
      documentDepartmentGroups.map((item) => [
        item.departmentId,
        item._count._all,
      ]),
    );

    const uploadTrendByMonth = new Map(
      uploadTrendRows.map((row) => [row.month, Number(row.total)]),
    );
    const uploadTrend = monthRange.months.map((month) => ({
      month,
      total: uploadTrendByMonth.get(month) ?? 0,
    }));

    const approvalStatusMap = new Map(
      approvalStatusGroups.map((item) => [item.status, item._count._all]),
    );
    const totalApprovalRequests = approvalStatusGroups.reduce(
      (total, item) => total + item._count._all,
      0,
    );

    const approvalMonthlyByMonth = new Map<
      string,
      DepartmentReportApprovalMonthlyBucket
    >(
      monthRange.months.map((month) => [
        month,
        {
          month,
          submitted: 0,
          approved: 0,
          rejected: 0,
          returned: 0,
          cancelled: 0,
        },
      ]),
    );
    for (const row of approvalMonthlyRows) {
      const bucket = approvalMonthlyByMonth.get(row.month);
      if (!bucket) continue;

      const total = Number(row.total);

      if (row.kind === 'submitted') {
        bucket.submitted += total;
      } else if (row.kind === ApprovalRequestStatus.APPROVED) {
        bucket.approved += total;
      } else if (row.kind === ApprovalRequestStatus.REJECTED) {
        bucket.rejected += total;
      } else if (row.kind === ApprovalRequestStatus.RETURNED) {
        bucket.returned += total;
      } else if (row.kind === ApprovalRequestStatus.CANCELLED) {
        bucket.cancelled += total;
      }
    }
    const approvalMonthly = monthRange.months.map(
      (month) =>
        approvalMonthlyByMonth.get(month) ?? {
          month,
          submitted: 0,
          approved: 0,
          rejected: 0,
          returned: 0,
          cancelled: 0,
        },
    );

    const signatureStatusMap = new Map(
      signatureStatusGroups.map((item) => [item.status, item._count._all]),
    );
    const totalSignatureRequests = signatureStatusGroups.reduce(
      (total, item) => total + item._count._all,
      0,
    );
    const signaturesByStatus = Object.values(SignatureRequestStatus).map(
      (status) => ({
        status,
        total: signatureStatusMap.get(status) ?? 0,
      }),
    );

    const signatureManagementReviewMap = new Map(
      signatureManagementReviewGroups.map((item) => [
        item.managementReviewStatus,
        item._count._all,
      ]),
    );
    const managementReviewByStatus = Object.values(
      SignatureManagementReviewStatus,
    ).map((status) => ({
      status,
      total: signatureManagementReviewMap.get(status) ?? 0,
    }));

    const signatureMonthlyByMonth = new Map<
      string,
      DepartmentReportSignatureMonthlyBucket
    >(
      monthRange.months.map((month) => [
        month,
        { month, submitted: 0, completed: 0, cancelled: 0 },
      ]),
    );
    for (const row of signatureMonthlyRows) {
      const bucket = signatureMonthlyByMonth.get(row.month);
      if (!bucket) continue;

      const total = Number(row.total);

      if (row.kind === 'submitted') {
        bucket.submitted += total;
      } else if (row.kind === 'completed') {
        bucket.completed += total;
      } else if (row.kind === 'cancelled') {
        bucket.cancelled += total;
      }
    }
    const signatureMonthly = monthRange.months.map(
      (month) =>
        signatureMonthlyByMonth.get(month) ?? {
          month,
          submitted: 0,
          completed: 0,
          cancelled: 0,
        },
    );

    const enterprisePendingManagement = Number(
      enterprisePendingManagementRows[0]?.total ?? 0,
    );
    const personalApprovalInbox = Number(
      personalApprovalInboxRows[0]?.total ?? 0,
    );
    const personalManagementReviewTasks = managementReviewTaskCount;
    const personalMySignatureTasks = mySignatureTaskCount;
    const enterprisePendingManagementReview = pendingManagementReviewCount;

    return {
      overview: {
        totalDocuments,
        activeDocuments,
        obsoleteDocuments,
        pendingApprovals: enterprisePendingManagement,
        pendingManagementReview: enterprisePendingManagementReview,
        mySignatureTasks: personalMySignatureTasks,
      },

      documents: {
        byStatus: Object.values(DocumentStatus).map((status) => ({
          status,
          total: documentStatusMap.get(status) ?? 0,
        })),
        byClassification: Object.values(DocumentClassification).map(
          (classification) => ({
            classification,
            total: documentClassificationMap.get(classification) ?? 0,
          }),
        ),
        byWorkspace: Object.values(DocumentWorkspaceType).map(
          (workspaceType) => ({
            workspaceType,
            total: documentWorkspaceMap.get(workspaceType) ?? 0,
          }),
        ),
        byDepartment: departments.map((department) => ({
          departmentId: department.id,
          code: department.code,
          name: department.name,
          total: documentDepartmentMap.get(department.id) ?? 0,
        })),
        uploadTrend,
        recentDocuments,
      },

      approvals: {
        total: totalApprovalRequests,
        byStatus: Object.values(ApprovalRequestStatus).map((status) => ({
          status,
          total: approvalStatusMap.get(status) ?? 0,
        })),
        monthly: approvalMonthly,
        pendingManagement: enterprisePendingManagement,
      },

      signatures: {
        total: totalSignatureRequests,
        byStatus: signaturesByStatus,
        monthly: signatureMonthly,
        managementReview: managementReviewByStatus,
        pendingManagementReview: enterprisePendingManagementReview,
      },

      pendingTasks: {
        approvalInbox: personalApprovalInbox,
        managementReview: personalManagementReviewTasks,
        signatureTasks: personalMySignatureTasks,
        total:
          personalApprovalInbox +
          personalManagementReviewTasks +
          personalMySignatureTasks,
      },
    };
  }

  // =====================================================
  // DOCUMENT MONITORING STATISTICS
  // =====================================================
  async getMonitoringStatistics(userId: string) {
    await this.assertManagementMonitoringAccess(userId);

    const where = { deletedAt: null };

    const [
      totalDocuments,
      obsoleteDocuments,
      statusGroups,
      classificationGroups,
      workspaceGroups,
    ] = await Promise.all([
      this.prisma.document.count({ where }),

      this.prisma.document.count({
        where: {
          deletedAt: null,
          OR: [
            { status: DocumentStatus.OBSOLETE },
            {
              versions: {
                some: {
                  isOriginal: true,
                  isObsolete: true,
                },
              },
            },
          ],
        },
      }),

      this.prisma.document.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),

      this.prisma.document.groupBy({
        by: ['classification'],
        where,
        _count: { _all: true },
      }),

      this.prisma.document.groupBy({
        by: ['workspaceType'],
        where,
        _count: { _all: true },
      }),
    ]);

    return {
      totalDocuments,
      activeDocuments: totalDocuments - obsoleteDocuments,
      obsoleteDocuments,
      byStatus: statusGroups.map((item) => ({
        status: item.status,
        total: item._count._all,
      })),
      byClassification: classificationGroups.map((item) => ({
        classification: item.classification,
        total: item._count._all,
      })),
      byWorkspace: workspaceGroups.map((item) => ({
        workspaceType: item.workspaceType,
        total: item._count._all,
      })),
    };
  }

  // =====================================================
  // DOCUMENT MONITORING BY DEPARTMENT
  // =====================================================
  async getMonitoringDepartments(userId: string) {
    await this.assertManagementMonitoringAccess(userId);

    const [departments, documentGroups, personalDocuments] = await Promise.all([
      this.prisma.department.findMany({
        where: { isActive: true },
        select: {
          id: true,
          code: true,
          name: true,
        },
        orderBy: { name: 'asc' },
      }),

      this.prisma.document.groupBy({
        by: ['departmentId'],
        where: {
          deletedAt: null,
          departmentId: { not: null },
        },
        _count: { _all: true },
      }),

      this.prisma.document.count({
        where: {
          deletedAt: null,
          workspaceType: DocumentWorkspaceType.PERSONAL,
        },
      }),
    ]);

    const countMap = new Map(
      documentGroups.map((item) => [item.departmentId, item._count._all]),
    );

    return {
      data: departments.map((department) => ({
        ...department,
        totalDocuments: countMap.get(department.id) ?? 0,
      })),
      personalDocuments,
    };
  }

  // =====================================================
  // DOCUMENT MONITORING LIST
  // =====================================================
  async findMonitoringDocuments(
    userId: string,
    query: {
      page?: number;
      limit?: number;
      search?: string;
      status?: string;
      classification?: string;
      departmentId?: string;
      workspaceType?: string;
    },
  ) {
    await this.assertManagementMonitoringAccess(userId);

    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 10));
    const skip = (page - 1) * limit;

    const search = query.search?.trim();

    if (
      query.status &&
      !Object.values(DocumentStatus).includes(query.status as DocumentStatus)
    ) {
      throw new BadRequestException('Filter status tidak valid.');
    }

    if (
      query.classification &&
      !Object.values(DocumentClassification).includes(
        query.classification as DocumentClassification,
      )
    ) {
      throw new BadRequestException('Filter klasifikasi tidak valid.');
    }

    if (
      query.workspaceType &&
      !Object.values(DocumentWorkspaceType).includes(
        query.workspaceType as DocumentWorkspaceType,
      )
    ) {
      throw new BadRequestException('Filter workspace tidak valid.');
    }

    const where = {
      deletedAt: null,
      ...(query.status ? { status: query.status as DocumentStatus } : {}),
      ...(query.classification
        ? {
            classification: query.classification as DocumentClassification,
          }
        : {}),
      ...(query.workspaceType
        ? {
            workspaceType: query.workspaceType as DocumentWorkspaceType,
          }
        : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(search
        ? {
            OR: [
              {
                documentNumber: {
                  contains: search,
                  mode: 'insensitive' as const,
                },
              },
              {
                title: {
                  contains: search,
                  mode: 'insensitive' as const,
                },
              },
              {
                department: {
                  is: {
                    name: {
                      contains: search,
                      mode: 'insensitive' as const,
                    },
                  },
                },
              },
              {
                owner: {
                  is: {
                    fullName: {
                      contains: search,
                      mode: 'insensitive' as const,
                    },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [documents, total] = await Promise.all([
      this.prisma.document.findMany({
        where,
        skip,
        take: limit,
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          documentNumber: true,
          title: true,
          status: true,
          classification: true,
          workspaceType: true,
          currentMajorVersion: true,
          currentMinorVersion: true,
          createdAt: true,
          updatedAt: true,
          department: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
          owner: {
            select: {
              id: true,
              fullName: true,
            },
          },
          documentType: {
            select: {
              id: true,
              code: true,
              name: true,
            },
          },
        },
      }),

      this.prisma.document.count({ where }),
    ]);

    return {
      data: documents,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async findUploadDepartments(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: {
                code: true,
              },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    const roleCodes = user.userRoles.map((userRole) =>
      normalizeRoleCode(userRole.role.code),
    );

    const canSelectDepartment = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    if (!canSelectDepartment) {
      throw new ForbiddenException(
        'Anda tidak memiliki akses untuk memilih department tujuan.',
      );
    }

    const departments = await this.prisma.department.findMany({
      where: {
        isActive: true,
      },
      orderBy: {
        name: 'asc',
      },
      select: {
        id: true,
        code: true,
        name: true,
      },
    });

    return {
      data: departments,
    };
  }

  private async assertCanManageDocumentShares(
    documentId: string,
    userId: string,
    allowAudienceGrantOwner = false,
  ) {
    const [actor, document] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          isActive: true,
          departmentId: true,
          userRoles: {
            select: {
              role: { select: { code: true } },
            },
          },
        },
      }),
      this.prisma.document.findFirst({
        where: {
          id: documentId,
          deletedAt: null,
        },
        select: {
          id: true,
          ownerId: true,
          workspaceType: true,
          departmentId: true,
          status: true,
        },
      }),
    ]);

    if (!actor || !actor.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    if (!document) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    const roleCodes = actor.userRoles.map((userRole) =>
      normalizeRoleCode(userRole.role.code),
    );

    const sharingRole = roleCodes.includes('SUPERADMIN')
      ? 'SUPERADMIN'
      : roleCodes.includes('DOCUMENT_CONTROL')
        ? 'DOCUMENT_CONTROL'
        : roleCodes.includes('MANAGEMENT')
          ? 'MANAGEMENT'
          : roleCodes.includes('DEPARTMENT_HEAD')
            ? 'DEPARTMENT_HEAD'
            : roleCodes.includes('USER')
              ? 'USER'
              : null;
    const isEnterpriseManager =
      sharingRole === 'SUPERADMIN' || sharingRole === 'DOCUMENT_CONTROL';

    const isOwnerUser =
      roleCodes.includes('USER') &&
      document.workspaceType === DocumentWorkspaceType.PERSONAL &&
      document.ownerId === userId;

    const isManagement = sharingRole === 'MANAGEMENT';
    const isDepartmentHead = sharingRole === 'DEPARTMENT_HEAD';

    if (
      !isEnterpriseManager &&
      !isManagement &&
      !isDepartmentHead &&
      !isOwnerUser &&
      !allowAudienceGrantOwner
    ) {
      throw new ForbiddenException(
        'Anda tidak memiliki hak untuk membagikan dokumen ini.',
      );
    }

    if (
      isDepartmentHead &&
      !isOwnerUser &&
      (document.workspaceType !== DocumentWorkspaceType.DEPARTMENT ||
        !actor.departmentId ||
        document.departmentId !== actor.departmentId)
    ) {
      throw new ForbiddenException(
        'Department Head hanya dapat membagikan dokumen departemennya sendiri.',
      );
    }

    if (isManagement) await this.assertCanAccessDocument(documentId, userId);

    if (isOwnerUser && !actor.departmentId) {
      throw new ForbiddenException(
        'Pemilik dokumen harus memiliki department untuk membagikan dokumen personal.',
      );
    }

    return {
      ...document,
      isEnterpriseManager,
      sharingRole,
      isOwnerUser,
      ownerDepartmentId: actor.departmentId,
    };
  }

  private isAllowedShareRecipient(
    sharingRole: string | null,
    actorDepartmentId: string | null,
    recipient: {
      departmentId: string | null;
      userRoles: { role: { code: string } }[];
    },
  ) {
    const recipientRoles = recipient.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );
    if (sharingRole === 'SUPERADMIN' || sharingRole === 'DOCUMENT_CONTROL') {
      return recipientRoles.length > 0;
    }
    if (sharingRole === 'MANAGEMENT') {
      return (
        recipientRoles.length > 0 &&
        recipientRoles.every((code) => code === 'DEPARTMENT_HEAD')
      );
    }
    if (sharingRole === 'DEPARTMENT_HEAD') {
      return (
        recipientRoles.length > 0 &&
        recipientRoles.every((code) => code === 'USER') &&
        !!actorDepartmentId &&
        recipient.departmentId === actorDepartmentId
      );
    }
    if (sharingRole === 'USER') {
      return (
        recipientRoles.length > 0 &&
        recipientRoles.every((code) => code === 'USER') &&
        !!actorDepartmentId &&
        recipient.departmentId === actorDepartmentId
      );
    }
    return false;
  }

  async shareWithUsers(
    documentId: string,
    versionId: string,
    dto: ShareDocumentDto,
    userId: string,
  ) {
    const shareAccess = await this.assertCanManageDocumentShares(
      documentId,
      userId,
    );

    const version = await this.prisma.documentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
      },
      select: {
        id: true,
        isObsolete: true,
      },
    });

    if (!version) {
      throw new NotFoundException('File atau revisi tidak ditemukan.');
    }

    if (version.isObsolete) {
      throw new BadRequestException(
        'File atau revisi yang sudah Obsolete tidak dapat dibagikan.',
      );
    }

    if (dto.userIds.includes(userId)) {
      throw new BadRequestException(
        'Anda tidak dapat membagikan dokumen kepada diri sendiri.',
      );
    }

    if (shareAccess.sharingRole === 'MANAGEMENT') {
      await this.assertCanAccessDocumentVersion(documentId, versionId, userId);
    }

    const recipients = await this.prisma.user.findMany({
      where: {
        id: { in: dto.userIds },
        isActive: true,
      },
      select: {
        id: true,
        departmentId: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });

    const allowedRecipients = recipients.filter((recipient) =>
      this.isAllowedShareRecipient(
        shareAccess.sharingRole,
        shareAccess.ownerDepartmentId,
        recipient,
      ),
    );

    if (allowedRecipients.length !== dto.userIds.length) {
      throw new BadRequestException(
        'Satu atau lebih penerima tidak aktif atau tidak memenuhi role dan department yang diizinkan.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      // Mengunci dokumen agar proses share bersamaan tidak
      // menghasilkan penerima aktif yang duplikat.
      await tx.$queryRaw`
      SELECT id
      FROM "Document"
      WHERE id = ${documentId}::uuid
      FOR UPDATE
    `;

      const existingShares = await tx.documentShare.findMany({
        where: {
          documentId,
          documentVersionId: versionId,
          sharedWithUserId: { in: dto.userIds },
          revokedAt: null,
        },
        select: {
          sharedWithUserId: true,
        },
      });

      const existingUserIds = new Set(
        existingShares.map((share) => share.sharedWithUserId),
      );

      const newUserIds = dto.userIds.filter((id) => !existingUserIds.has(id));

      if (newUserIds.length > 0) {
        await tx.documentShare.createMany({
          data: newUserIds.map((recipientId) => ({
            documentId,
            documentVersionId: versionId,
            sharedWithUserId: recipientId,
            sharedByUserId: userId,
          })),
        });
        await this.auditLogService.logInTransaction(tx, {
          actorUserId: userId,
          action: 'DOCUMENT_SHARED',
          entityType: 'DOCUMENT_VERSION',
          entityId: versionId,
          metadata: { documentId, versionId, recipientUserIds: newUserIds },
        });
      }

      const shares = await tx.documentShare.findMany({
        where: {
          documentId,
          documentVersionId: versionId,
          revokedAt: null,
        },
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          sharedWith: {
            select: {
              id: true,
              employeeNo: true,
              fullName: true,
              email: true,
            },
          },
          sharedBy: {
            select: {
              id: true,
              fullName: true,
            },
          },
        },
      });

      return {
        message:
          newUserIds.length > 0
            ? 'Dokumen berhasil dibagikan.'
            : 'Semua penerima sudah memiliki akses.',
        data: shares,
      };
    });
  }

  async searchShareRecipients(
    documentId: string,
    userId: string,
    search: string,
  ) {
    const shareAccess = await this.assertCanManageDocumentShares(
      documentId,
      userId,
    );

    const keyword = search.trim();

    if (keyword.length < 2) {
      throw new BadRequestException(
        'Masukkan minimal 2 karakter untuk mencari pengguna.',
      );
    }

    const recipientWhere: Prisma.UserWhereInput = {
      id: { not: userId },
      isActive: true,
      OR: [
        {
          fullName: {
            contains: keyword,
            mode: 'insensitive',
          },
        },
        {
          email: {
            contains: keyword,
            mode: 'insensitive',
          },
        },
        {
          employeeNo: {
            contains: keyword,
            mode: 'insensitive',
          },
        },
      ],
    };
    if (shareAccess.sharingRole === 'MANAGEMENT') {
      recipientWhere.userRoles = {
        some: { role: { code: 'DEPARTMENT_HEAD' } },
        none: { role: { code: { not: 'DEPARTMENT_HEAD' } } },
      };
    } else if (shareAccess.sharingRole === 'DEPARTMENT_HEAD') {
      recipientWhere.departmentId = shareAccess.ownerDepartmentId!;
      recipientWhere.userRoles = {
        some: { role: { code: 'USER' } },
        none: { role: { code: { not: 'USER' } } },
      };
    } else if (shareAccess.sharingRole === 'USER') {
      recipientWhere.departmentId = shareAccess.ownerDepartmentId!;
      recipientWhere.userRoles = {
        some: { role: { code: 'USER' } },
        none: { role: { code: { not: 'USER' } } },
      };
    }

    const users = await this.prisma.user.findMany({
      where: recipientWhere,
      take: 10,
      orderBy: {
        fullName: 'asc',
      },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        email: true,
        department: {
          select: {
            id: true,
            name: true,
          },
        },
        departmentId: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });

    return {
      data: users
        .filter((recipient) =>
          this.isAllowedShareRecipient(
            shareAccess.sharingRole,
            shareAccess.ownerDepartmentId,
            recipient,
          ),
        )
        .slice(0, 10)
        .map(
          ({ departmentId: _departmentId, userRoles: _userRoles, ...user }) =>
            user,
        ),
    };
  }

  async getDocumentShares(
    documentId: string,
    versionId: string,
    userId: string,
  ) {
    const shareAccess = await this.assertCanManageDocumentShares(
      documentId,
      userId,
    );

    const version = await this.prisma.documentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
      },
      select: {
        id: true,
      },
    });

    if (!version) {
      throw new NotFoundException('File atau revisi tidak ditemukan.');
    }

    if (shareAccess.sharingRole === 'MANAGEMENT') {
      await this.assertCanAccessDocumentVersion(documentId, versionId, userId);
    }

    const shares = await this.prisma.documentShare.findMany({
      where: {
        documentId,
        documentVersionId: versionId,
        revokedAt: null,
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        sharedWith: {
          select: {
            id: true,
            employeeNo: true,
            fullName: true,
            email: true,
          },
        },
        sharedBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
      },
    });

    return {
      data: shares,
    };
  }

  async getSharedWithMe(userId: string, page = 1, limit = 10) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 10));
    const skip = (safePage - 1) * safeLimit;

    const where = {
      sharedWithUserId: userId,
      revokedAt: null,
      document: {
        deletedAt: null,
      },
    };

    const [shares, total] = await Promise.all([
      this.prisma.documentShare.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              classification: true,
              status: true,
              workspaceType: true,
            },
          },
          documentVersion: {
            select: {
              id: true,
              majorVersion: true,
              minorVersion: true,
              createdAt: true,
            },
          },
          sharedBy: {
            select: {
              id: true,
              fullName: true,
            },
          },
        },
      }),
      this.prisma.documentShare.count({ where }),
    ]);

    return {
      data: shares,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async revokeUserShare(
    documentId: string,
    versionId: string,
    recipientId: string,
    userId: string,
  ) {
    const shareAccess = await this.assertCanManageDocumentShares(
      documentId,
      userId,
    );

    const version = await this.prisma.documentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
      },
      select: {
        id: true,
      },
    });

    if (!version) {
      throw new NotFoundException('File atau revisi tidak ditemukan.');
    }

    if (shareAccess.sharingRole === 'MANAGEMENT') {
      await this.assertCanAccessDocumentVersion(documentId, versionId, userId);
    }

    const recipient = await this.prisma.user.findUnique({
      where: { id: recipientId },
      select: {
        departmentId: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (
      recipient &&
      !this.isAllowedShareRecipient(
        shareAccess.sharingRole,
        shareAccess.ownerDepartmentId,
        recipient,
      )
    ) {
      throw new ForbiddenException(
        'Anda tidak berwenang mencabut share untuk penerima tersebut.',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const result = await tx.documentShare.updateMany({
        where: {
          documentId,
          documentVersionId: versionId,
          sharedWithUserId: recipientId,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      if (!result.count)
        throw new NotFoundException(
          'Akses berbagi untuk pengguna tersebut tidak ditemukan.',
        );
      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'DOCUMENT_SHARE_REVOKED',
        entityType: 'DOCUMENT_VERSION',
        entityId: versionId,
        metadata: { documentId, versionId, recipientUserId: recipientId },
      });
      return { message: 'Akses file atau revisi berhasil dicabut.' };
    });
  }

  private audienceVersionAccessWhere(
    roleCodes: string[],
    departmentId: string | null,
  ): Prisma.DocumentVersionWhereInput[] {
    const where: Prisma.DocumentVersionWhereInput[] = [
      {
        isObsolete: false,
        audienceGrants: {
          some: { scope: 'ALL_USERS', revokedAt: null },
        },
      },
    ];
    if (
      roleCodes.length > 0 &&
      roleCodes.every((code) => code === 'DEPARTMENT_HEAD')
    ) {
      where.push({
        isObsolete: false,
        audienceGrants: {
          some: {
            scope: 'ROLE_SET',
            revokedAt: null,
            roles: { some: { role: { code: 'DEPARTMENT_HEAD' } } },
          },
        },
      });
    }
    if (
      departmentId &&
      roleCodes.length > 0 &&
      roleCodes.every((code) => code === 'USER')
    ) {
      where.push({
        isObsolete: false,
        audienceGrants: {
          some: {
            scope: 'DEPARTMENT_ROLE_SET',
            departmentId,
            revokedAt: null,
            roles: { some: { role: { code: 'USER' } } },
          },
        },
      });
    }
    return where;
  }

  async getVisibleDocumentWhere(
    userId: string,
  ): Promise<Prisma.DocumentWhereInput> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        departmentId: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user?.isActive)
      throw new NotFoundException('Dokumen tidak ditemukan.');

    const roleCodes = user.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );
    const hasEnterpriseAccess = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );
    return {
      deletedAt: null,
      OR: [
        { workspaceType: DocumentWorkspaceType.PERSONAL, ownerId: userId },
        {
          workspaceType: DocumentWorkspaceType.DEPARTMENT,
          ...(hasEnterpriseAccess
            ? {}
            : {
                departmentId:
                  user.departmentId ?? '00000000-0000-0000-0000-000000000000',
              }),
        },
        { sharedToAllAt: { not: null } },
        { versions: { some: { sharedToAllAt: { not: null } } } },
        {
          versions: {
            some: {
              OR: this.audienceVersionAccessWhere(roleCodes, user.departmentId),
            },
          },
        },
        { shares: { some: { sharedWithUserId: userId, revokedAt: null } } },
      ],
    };
  }

  private async assertCanAccessDocument(documentId: string, userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        departmentId: true,
        userRoles: {
          select: {
            role: { select: { code: true } },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    const roleCodes = user.userRoles.map((userRole) =>
      normalizeRoleCode(userRole.role.code),
    );

    const hasEnterpriseAccess = roleCodes.some((code) =>
      ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(code),
    );

    const document = await this.prisma.document.findFirst({
      where: {
        id: documentId,
        deletedAt: null,
        OR: [
          // Dokumen personal milik sendiri
          {
            workspaceType: DocumentWorkspaceType.PERSONAL,
            ownerId: userId,
          },

          // Dokumen departemen sesuai cakupan akses
          {
            workspaceType: DocumentWorkspaceType.DEPARTMENT,
            ...(hasEnterpriseAccess
              ? {}
              : {
                  departmentId:
                    user.departmentId ?? '00000000-0000-0000-0000-000000000000',
                }),
          },

          // Dokumen yang dipublikasikan secara global
          {
            sharedToAllAt: { not: null },
          },
          // Share All pada versi memberikan akses ke shell dokumen,
          // sedangkan isi tiap versi tetap diperiksa secara terpisah.
          {
            versions: { some: { sharedToAllAt: { not: null } } },
          },
          {
            versions: {
              some: {
                OR: this.audienceVersionAccessWhere(
                  roleCodes,
                  user.departmentId,
                ),
              },
            },
          },

          // Dokumen yang dibagikan langsung kepada pengguna
          {
            shares: {
              some: {
                sharedWithUserId: userId,
                revokedAt: null,
              },
            },
          },
        ],
      },
      select: {
        id: true,
        ownerId: true,
        workspaceType: true,
        departmentId: true,
        sharedToAllAt: true,
        shares: {
          where: {
            sharedWithUserId: userId,
            documentVersionId: null,
            revokedAt: null,
          },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (!document) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    const hasFullDocumentAccess =
      hasEnterpriseAccess ||
      document.sharedToAllAt !== null ||
      document.shares.length > 0 ||
      (document.workspaceType === DocumentWorkspaceType.PERSONAL &&
        document.ownerId === userId) ||
      (document.workspaceType === DocumentWorkspaceType.DEPARTMENT &&
        document.departmentId === user.departmentId);

    return { document, hasFullDocumentAccess, user };
  }

  private async assertCanAccessDocumentVersion(
    documentId: string,
    versionId: string,
    userId: string,
  ) {
    const access = await this.assertCanAccessDocument(documentId, userId);

    const version = await this.prisma.documentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
        isObsolete: false,
        document: { deletedAt: null },
        ...(access.hasFullDocumentAccess
          ? {}
          : {
              OR: [
                { sharedToAllAt: { not: null } },
                ...this.audienceVersionAccessWhere(
                  access.user.userRoles.map(({ role }) =>
                    normalizeRoleCode(role.code),
                  ),
                  access.user.departmentId,
                ),
                {
                  shares: {
                    some: { sharedWithUserId: userId, revokedAt: null },
                  },
                },
              ],
            }),
      },
      select: { id: true },
    });

    if (!version) {
      throw new NotFoundException('Versi dokumen tidak ditemukan.');
    }

    return version;
  }

  async listVersionAudienceGrants(
    documentId: string,
    versionId: string,
    userId: string,
  ) {
    const access = await this.assertCanManageDocumentShares(
      documentId,
      userId,
      true,
    );
    const version = await this.prisma.documentVersion.findFirst({
      where: { id: versionId, documentId },
      select: { id: true },
    });
    if (!version)
      throw new NotFoundException('File atau revisi tidak ditemukan.');
    const canListAllGrants =
      access.isEnterpriseManager ||
      access.sharingRole === 'MANAGEMENT' ||
      access.sharingRole === 'DEPARTMENT_HEAD' ||
      access.isOwnerUser;
    const data = await this.prisma.documentVersionAudienceGrant.findMany({
      where: {
        documentVersionId: versionId,
        revokedAt: null,
        ...(!canListAllGrants ? { sharedByUserId: userId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: {
        sharedBy: { select: { id: true, fullName: true } },
        department: { select: { id: true, name: true } },
        roles: {
          include: { role: { select: { id: true, code: true, name: true } } },
        },
      },
    });
    return { data };
  }

  async shareAll(documentId: string, versionId: string, userId: string) {
    const access = await this.assertCanManageDocumentShares(documentId, userId);
    const roleCode = access.sharingRole;
    let scope: 'ALL_USERS' | 'ROLE_SET' | 'DEPARTMENT_ROLE_SET';
    let audienceRoleCodes: string[];
    let departmentId: string | null = null;
    if (roleCode === 'SUPERADMIN' || roleCode === 'DOCUMENT_CONTROL') {
      scope = 'ALL_USERS';
      audienceRoleCodes = [];
    } else if (roleCode === 'MANAGEMENT') {
      scope = 'ROLE_SET';
      audienceRoleCodes = ['DEPARTMENT_HEAD'];
    } else if (roleCode === 'DEPARTMENT_HEAD' && access.ownerDepartmentId) {
      scope = 'DEPARTMENT_ROLE_SET';
      audienceRoleCodes = ['USER'];
      departmentId = access.ownerDepartmentId;
    } else {
      throw new ForbiddenException(
        'Role Anda tidak dapat menggunakan Share to All.',
      );
    }

    const version = await this.prisma.documentVersion.findFirst({
      where: { id: versionId, documentId, document: { deletedAt: null } },
      select: {
        id: true,
        isObsolete: true,
        document: { select: { status: true } },
      },
    });
    if (!version)
      throw new NotFoundException('File atau revisi tidak ditemukan.');
    if (
      version.isObsolete ||
      version.document.status === DocumentStatus.OBSOLETE
    ) {
      throw new BadRequestException(
        'Versi Obsolete tidak dapat menerima Share to All baru.',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Document" WHERE id = ${documentId}::uuid FOR UPDATE`;
      const existing = await tx.documentVersionAudienceGrant.findFirst({
        where: {
          documentVersionId: versionId,
          sharedByUserId: userId,
          scope,
          departmentId,
          revokedAt: null,
        },
        include: { roles: { include: { role: { select: { code: true } } } } },
      });
      if (existing) return { grant: existing, created: false };
      const grant = await tx.documentVersionAudienceGrant.create({
        data: {
          documentVersionId: versionId,
          sharedByUserId: userId,
          scope,
          departmentId,
          roles: audienceRoleCodes.length
            ? {
                create: audienceRoleCodes.map((code) => ({
                  role: { connect: { code } },
                })),
              }
            : undefined,
        },
        include: {
          sharedBy: { select: { id: true, fullName: true } },
          department: { select: { id: true, name: true } },
          roles: {
            include: { role: { select: { id: true, code: true, name: true } } },
          },
        },
      });
      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'DOCUMENT_SHARED_TO_ALL',
        entityType: 'DOCUMENT_VERSION',
        entityId: versionId,
        metadata: {
          documentId,
          versionId,
          grantId: grant.id,
          scope,
          audienceRoleCodes,
          departmentId,
        },
      });
      return { grant, created: true };
    });
    return {
      message: result.created
        ? 'Versi berhasil dibagikan sesuai cakupan role.'
        : 'Cakupan tersebut sudah aktif.',
      data: result.grant,
    };
  }

  async revokeVersionAudienceGrant(
    documentId: string,
    versionId: string,
    grantId: string,
    userId: string,
  ) {
    const access = await this.assertCanManageDocumentShares(
      documentId,
      userId,
      true,
    );
    const elevated = ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(
      access.sharingRole ?? '',
    );
    return this.prisma.$transaction(async (tx) => {
      const grant = await tx.documentVersionAudienceGrant.findFirst({
        where: {
          id: grantId,
          documentVersionId: versionId,
          version: { documentId },
        },
        select: {
          id: true,
          sharedByUserId: true,
          scope: true,
          departmentId: true,
          revokedAt: true,
          roles: { select: { role: { select: { code: true } } } },
        },
      });
      if (!grant || grant.revokedAt)
        throw new NotFoundException('Audience grant aktif tidak ditemukan.');
      if (!elevated && grant.sharedByUserId !== userId) {
        throw new ForbiddenException(
          'Hanya pembuat grant atau IT Super Admin/Document Control yang dapat mencabut grant.',
        );
      }
      const revokedAt = new Date();
      await tx.documentVersionAudienceGrant.update({
        where: { id: grantId },
        data: { revokedAt },
      });
      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'DOCUMENT_SHARE_TO_ALL_REVOKED',
        entityType: 'DOCUMENT_VERSION',
        entityId: versionId,
        metadata: {
          documentId,
          versionId,
          grantId,
          scope: grant.scope,
          audienceRoleCodes: grant.roles.map(({ role }) =>
            normalizeRoleCode(role.code),
          ),
          departmentId: grant.departmentId,
        },
      });
      return { message: 'Audience grant berhasil dicabut.' };
    });
  }

  // Compatibility endpoint for pre-audience version-level global flags.
  async unshareAll(documentId: string, versionId: string, userId: string) {
    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!actor?.isActive)
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    if (
      !actor.userRoles.some(({ role }) =>
        ['SUPERADMIN', 'DOCUMENT_CONTROL'].includes(
          normalizeRoleCode(role.code),
        ),
      )
    ) {
      throw new ForbiddenException(
        'Hanya IT Super Admin dan Document Control yang dapat mencabut sharing legacy.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      const legacyVersion = await tx.documentVersion.findFirst({
        where: { id: versionId, documentId, sharedToAllAt: { not: null } },
        select: { sharedToAllAt: true, sharedToAllById: true },
      });
      if (!legacyVersion)
        throw new NotFoundException('Sharing legacy aktif tidak ditemukan.');
      const result = await tx.documentVersion.updateMany({
        where: { id: versionId, documentId, sharedToAllAt: { not: null } },
        data: { sharedToAllAt: null, sharedToAllById: null },
      });
      if (!result.count)
        throw new NotFoundException('Sharing legacy aktif tidak ditemukan.');
      const legacyGrantWhere = {
        documentVersionId: versionId,
        isLegacy: true,
        revokedAt: null,
        createdAt: legacyVersion.sharedToAllAt!,
        sharedByUserId: legacyVersion.sharedToAllById,
      };
      const migratedGrants = await tx.documentVersionAudienceGrant.findMany({
        where: legacyGrantWhere,
        select: { id: true },
      });
      const migrated = await tx.documentVersionAudienceGrant.updateMany({
        where: legacyGrantWhere,
        data: { revokedAt: new Date() },
      });
      await this.auditLogService.logInTransaction(tx, {
        actorUserId: userId,
        action: 'DOCUMENT_SHARE_TO_ALL_REVOKED',
        entityType: 'DOCUMENT_VERSION',
        entityId: versionId,
        metadata: {
          documentId,
          versionId,
          legacyGlobalGrant: true,
          migratedGrantIds: migratedGrants.map(({ id }) => id),
          migratedGrantCount: migrated.count,
        },
      });
      return { message: 'Sharing legacy versi berhasil dicabut.' };
    });
  }

  // =====================================================
  // GET DOCUMENT DETAIL
  // =====================================================
  async findOne(id: string, userId: string) {
    const access = await this.assertCanAccessDocument(id, userId);
    const document = await this.prisma.document.findFirst({
      where: {
        id,
        deletedAt: null,
      },
      include: {
        department: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        owner: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
        documentType: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        versions: {
          where: {
            isObsolete: false,
            ...(access.hasFullDocumentAccess
              ? {}
              : {
                  OR: [
                    { sharedToAllAt: { not: null } },
                    ...this.audienceVersionAccessWhere(
                      access.user.userRoles.map(({ role }) =>
                        normalizeRoleCode(role.code),
                      ),
                      access.user.departmentId,
                    ),
                    {
                      shares: {
                        some: {
                          sharedWithUserId: userId,
                          revokedAt: null,
                        },
                      },
                    },
                  ],
                }),
          },
          orderBy: [{ majorVersion: 'desc' }, { minorVersion: 'desc' }],
          select: {
            id: true,
            sharedToAllAt: true,
            majorVersion: true,
            minorVersion: true,
            isOriginal: true,
            isObsolete: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            documentDate: true,
            expiredAt: true,
            checksumSha256: true,
            changeNotes: true,
            storageKey: true,
            createdAt: true,
            uploadedBy: {
              select: {
                id: true,
                fullName: true,
              },
            },
          },
        },
      },
    });

    if (!document) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    const activeApproval = await this.prisma.approvalRequest.findFirst({
      where: {
        documentId: id,
        status: 'IN_PROGRESS',
      },
      orderBy: {
        submittedAt: 'desc',
      },
      select: {
        id: true,
        status: true,
        workingCopyId: true,
        submittedAt: true,
      },
    });

    return JSON.parse(
      JSON.stringify(
        {
          ...document,
          activeApproval,
        },
        (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
      ),
    );
  }

  private async assertCanCompareDocuments(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        departmentId: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif atau tidak ditemukan.');
    }
    const roleCodes = user.userRoles.map(({ role }) =>
      normalizeRoleCode(role.code),
    );
    const isITSuperAdmin = roleCodes.includes('SUPERADMIN');
    const isDocumentControl = roleCodes.includes('DOCUMENT_CONTROL');
    const isDepartmentHead = roleCodes.includes('DEPARTMENT_HEAD');
    if (!isITSuperAdmin && !isDocumentControl && !isDepartmentHead) {
      throw new ForbiddenException(
        'Role Anda tidak dapat membandingkan dokumen.',
      );
    }
    return { user, isITSuperAdmin, isDocumentControl, isDepartmentHead };
  }

  private async assertCanReadVersionManagement(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });

    if (!user || !user.isActive) {
      throw new ForbiddenException('Akun tidak aktif atau tidak ditemukan.');
    }

    const canReadVersionManagement = user.userRoles.some(({ role }) =>
      [
        'USER',
        'SUPERADMIN',
        'DOCUMENT_CONTROL',
        'DEPARTMENT_HEAD',
        'MANAGEMENT',
      ].includes(normalizeRoleCode(role.code)),
    );
    if (!canReadVersionManagement) {
      throw new ForbiddenException(
        'Role Anda tidak dapat membaca Version Management.',
      );
    }
  }

  async findComparisonDocuments(
    userId: string,
    search = '',
    requestedPage = 1,
    requestedLimit = 50,
  ) {
    const { user, isITSuperAdmin, isDocumentControl } =
      await this.assertCanCompareDocuments(userId);
    const page = Math.max(1, Math.floor(requestedPage) || 1);
    const limit = Math.min(100, Math.max(1, Math.floor(requestedLimit) || 50));
    const skip = (page - 1) * limit;
    const accessWhere = [
      { workspaceType: DocumentWorkspaceType.PERSONAL, ownerId: userId },
      {
        workspaceType: DocumentWorkspaceType.DEPARTMENT,
        ...(isITSuperAdmin || isDocumentControl
          ? {}
          : {
              departmentId:
                user.departmentId ?? '00000000-0000-0000-0000-000000000000',
            }),
      },
      { sharedToAllAt: { not: null } },
      {
        versions: {
          some: { sharedToAllAt: { not: null }, isObsolete: false },
        },
      },
      {
        versions: {
          some: {
            OR: this.audienceVersionAccessWhere(
              user.userRoles.map(({ role }) => normalizeRoleCode(role.code)),
              user.departmentId,
            ),
          },
        },
      },
      {
        shares: {
          some: {
            sharedWithUserId: userId,
            revokedAt: null,
            OR: [
              { documentVersionId: null },
              { documentVersion: { is: { isObsolete: false } } },
            ],
          },
        },
      },
    ];
    const term = search.trim();
    const where = {
      deletedAt: null,
      AND: [
        { OR: accessWhere },
        ...(term
          ? [
              {
                OR: [
                  {
                    documentNumber: {
                      contains: term,
                      mode: 'insensitive' as const,
                    },
                  },
                  { title: { contains: term, mode: 'insensitive' as const } },
                ],
              },
            ]
          : []),
      ],
    };
    const [documents, total] = await Promise.all([
      this.prisma.document.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ updatedAt: 'desc' }, { title: 'asc' }],
        select: {
          id: true,
          documentNumber: true,
          title: true,
          updatedAt: true,
          currentMajorVersion: true,
          currentMinorVersion: true,
          documentType: { select: { id: true, name: true, code: true } },
          department: { select: { id: true, name: true, code: true } },
          _count: {
            select: { versions: { where: { isObsolete: false } } },
          },
        },
      }),
      this.prisma.document.count({ where }),
    ]);
    return {
      data: documents,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async getVersionManagement(documentId: string, userId: string) {
    await this.assertCanReadVersionManagement(userId);
    const access = await this.assertCanAccessDocument(documentId, userId);

    const document = await this.prisma.document.findFirst({
      where: { id: documentId, deletedAt: null },
      select: {
        id: true,
        ownerId: true,
        workspaceType: true,
        departmentId: true,
        documentNumber: true,
        title: true,
        description: true,
        status: true,
        updatedAt: true,
        currentMajorVersion: true,
        currentMinorVersion: true,
        documentType: { select: { id: true, name: true, code: true } },
        department: { select: { id: true, name: true, code: true } },
        versions: {
          where: {
            isObsolete: false,
            ...(access.hasFullDocumentAccess
              ? {}
              : {
                  OR: [
                    { sharedToAllAt: { not: null } },
                    ...this.audienceVersionAccessWhere(
                      access.user.userRoles.map(({ role }) =>
                        normalizeRoleCode(role.code),
                      ),
                      access.user.departmentId,
                    ),
                    {
                      shares: {
                        some: {
                          sharedWithUserId: userId,
                          revokedAt: null,
                        },
                      },
                    },
                  ],
                }),
          },
          select: {
            id: true,
            majorVersion: true,
            minorVersion: true,
            isOriginal: true,
            isObsolete: true,
            sharedToAllAt: true,
            obsoleteAt: true,
            obsoleteReason: true,
            originalFileName: true,
            mimeType: true,
            fileSize: true,
            documentDate: true,
            expiredAt: true,
            changeNotes: true,
            createdAt: true,
            uploadedBy: { select: { id: true, fullName: true } },
          },
        },
      },
    });

    if (!document) throw new NotFoundException('Dokumen tidak ditemukan.');
    const versions = [...document.versions].sort((left, right) => {
      const leftCurrent =
        !left.isOriginal &&
        left.majorVersion === document.currentMajorVersion &&
        left.minorVersion === document.currentMinorVersion;
      const rightCurrent =
        !right.isOriginal &&
        right.majorVersion === document.currentMajorVersion &&
        right.minorVersion === document.currentMinorVersion;
      if (leftCurrent !== rightCurrent) return leftCurrent ? -1 : 1;
      if (left.isOriginal !== right.isOriginal) return left.isOriginal ? 1 : -1;
      return (
        right.majorVersion - left.majorVersion ||
        right.minorVersion - left.minorVersion
      );
    });

    return {
      ...document,
      versions: versions.map((version) => ({
        ...version,
        fileSize: version.fileSize.toString(),
      })),
    };
  }

  async getComparisonVersions(documentId: string, userId: string) {
    await this.assertCanCompareDocuments(userId);
    const access = await this.assertCanAccessDocument(documentId, userId);
    const versions = await this.prisma.documentVersion.findMany({
      where: {
        documentId,
        isObsolete: false,
        ...(access.hasFullDocumentAccess
          ? {}
          : {
              OR: [
                { sharedToAllAt: { not: null } },
                ...this.audienceVersionAccessWhere(
                  access.user.userRoles.map(({ role }) =>
                    normalizeRoleCode(role.code),
                  ),
                  access.user.departmentId,
                ),
                {
                  shares: {
                    some: {
                      sharedWithUserId: userId,
                      revokedAt: null,
                    },
                  },
                },
              ],
            }),
      },
      orderBy: [
        { isOriginal: 'desc' },
        { majorVersion: 'asc' },
        { minorVersion: 'asc' },
      ],
      select: {
        id: true,
        majorVersion: true,
        minorVersion: true,
        isOriginal: true,
        originalFileName: true,
        mimeType: true,
        fileSize: true,
        createdAt: true,
        uploadedBy: { select: { id: true, fullName: true } },
      },
    });
    return {
      data: versions.map((version) => ({
        ...version,
        fileSize: version.fileSize.toString(),
        label: version.isOriginal
          ? 'Original File'
          : `Revision ${version.majorVersion}.${version.minorVersion}`,
        comparisonSupported:
          version.mimeType ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          extname(version.originalFileName).toLowerCase() === '.docx',
      })),
    };
  }

  async compareDocumentVersions(
    documentId: string,
    dto: CompareDocumentVersionsDto,
    userId: string,
  ) {
    await this.assertCanCompareDocuments(userId);
    await this.assertCanAccessDocument(documentId, userId);
    if (dto.fromVersionId === dto.toVersionId) {
      throw new BadRequestException('Pilih dua versi dokumen yang berbeda.');
    }

    const versions = await this.prisma.documentVersion.findMany({
      where: {
        documentId,
        id: { in: [dto.fromVersionId, dto.toVersionId] },
      },
      select: {
        id: true,
        documentId: true,
        majorVersion: true,
        minorVersion: true,
        isOriginal: true,
        originalFileName: true,
        storageKey: true,
        mimeType: true,
        fileSize: true,
        checksumSha256: true,
        createdAt: true,
        documentDate: true,
        uploadedBy: { select: { id: true, fullName: true } },
      },
    });
    if (versions.length !== 2) {
      throw new BadRequestException(
        'Kedua versi harus berasal dari Master Document yang sama.',
      );
    }
    await Promise.all(
      versions.map((version) =>
        this.assertCanAccessDocumentVersion(documentId, version.id, userId),
      ),
    );
    const fromVersion = versions.find(
      (version) => version.id === dto.fromVersionId,
    )!;
    const toVersion = versions.find(
      (version) => version.id === dto.toVersionId,
    )!;
    const isDocx = (version: typeof fromVersion) =>
      version.mimeType ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      extname(version.originalFileName).toLowerCase() === '.docx';
    if (!isDocx(fromVersion) || !isDocx(toVersion)) {
      throw new UnsupportedMediaTypeException(
        'Content comparison saat ini mendukung dokumen DOCX. Format yang dipilih belum didukung.',
      );
    }

    const maxFileSize = 20 * 1024 * 1024;
    const storageRoot = resolve(process.cwd(), 'storage');
    const readVersionText = async (version: typeof fromVersion) => {
      if (version.fileSize > BigInt(maxFileSize)) {
        throw new PayloadTooLargeException(
          'Ukuran file melebihi batas comparison 20 MB.',
        );
      }
      const filePath = resolve(storageRoot, version.storageKey);
      if (
        filePath === storageRoot ||
        !filePath.startsWith(`${storageRoot}${sep}`)
      ) {
        throw new BadRequestException('Lokasi file dokumen tidak valid.');
      }
      let bytes: ArrayBuffer;
      try {
        const fileInfo = await stat(filePath);
        if (fileInfo.size > maxFileSize) {
          throw new PayloadTooLargeException(
            'Ukuran file melebihi batas comparison 20 MB.',
          );
        }
        bytes = Uint8Array.from(await readFile(filePath)).buffer as ArrayBuffer;
      } catch (error) {
        if (error instanceof PayloadTooLargeException) throw error;
        throw new NotFoundException('File versi dokumen tidak tersedia.');
      }
      const { openDocument } =
        await import('@casualoffice/opendoc-viewer/node');
      let parsed: Awaited<ReturnType<typeof openDocument>> | undefined;
      try {
        parsed = await openDocument(bytes, { fontProvider: null });
        return parsed.text();
      } catch {
        throw new UnprocessableEntityException(
          `Konten file ${version.originalFileName} tidak dapat diekstrak untuk comparison.`,
        );
      } finally {
        parsed?.free();
      }
    };

    const [fromText, toText] = await Promise.all([
      readVersionText(fromVersion),
      readVersionText(toVersion),
    ]);
    const { summary, changes } = diffDocumentParagraphs(fromText, toText);
    const versionInfo = (version: typeof fromVersion) => ({
      id: version.id,
      label: version.isOriginal
        ? 'Original File'
        : `Revision ${version.majorVersion}.${version.minorVersion}`,
      fileName: version.originalFileName,
      mimeType: version.mimeType,
      createdAt: version.createdAt,
      documentDate: version.documentDate,
      uploadedBy: version.uploadedBy,
    });
    return {
      data: {
        documentId,
        fromVersion: versionInfo(fromVersion),
        toVersion: versionInfo(toVersion),
        summary,
        changes,
      },
    };
  }

  async findObsoleteDocuments(
    page = 1,
    limit = 10,
    search = '',
    userId: string,
  ) {
    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: { code: true },
            },
          },
        },
      },
    });

    if (!actor || !actor.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    const isDocumentControl = actor.userRoles.some(
      ({ role }) => role.code === 'DOCUMENT_CONTROL',
    );

    if (!isDocumentControl) {
      throw new ForbiddenException(
        'Hanya Document Control yang dapat mengakses daftar dokumen Obsolete.',
      );
    }

    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (safePage - 1) * safeLimit;
    const keyword = search.trim();

    const where = {
      isObsolete: true,
      document: {
        is: {
          deletedAt: null,
          ...(keyword
            ? {
                OR: [
                  {
                    documentNumber: {
                      contains: keyword,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    title: {
                      contains: keyword,
                      mode: 'insensitive' as const,
                    },
                  },
                  {
                    versions: {
                      some: {
                        originalFileName: {
                          contains: keyword,
                          mode: 'insensitive' as const,
                        },
                      },
                    },
                  },
                ],
              }
            : {}),
        },
      },
    };

    const [versions, total] = await Promise.all([
      this.prisma.documentVersion.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: {
          obsoleteAt: 'desc',
        },
        select: {
          id: true,
          majorVersion: true,
          minorVersion: true,
          originalFileName: true,
          isOriginal: true,
          isObsolete: true,
          obsoleteAt: true,
          obsoleteReason: true,
          obsoletedBy: {
            select: {
              id: true,
              fullName: true,
            },
          },
          document: {
            select: {
              id: true,
              documentNumber: true,
              title: true,
              department: true,
              owner: {
                select: {
                  id: true,
                  fullName: true,
                },
              },
              documentType: true,
            },
          },
        },
      }),
      this.prisma.documentVersion.count({ where }),
    ]);

    return {
      data: versions,
      meta: {
        page: safePage,
        limit: safeLimit,
        total,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  async markObsolete(
    documentId: string,
    versionId: string,
    dto: MarkObsoleteDto,
    userId: string,
  ) {
    // Validasi pengguna dan role
    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        isActive: true,
        userRoles: {
          select: {
            role: {
              select: { code: true },
            },
          },
        },
      },
    });

    if (!actor || !actor.isActive) {
      throw new NotFoundException('Pengguna tidak ditemukan atau tidak aktif.');
    }

    const isDocumentControl = actor.userRoles.some(
      ({ role }) => role.code === 'DOCUMENT_CONTROL',
    );

    if (!isDocumentControl) {
      throw new ForbiddenException(
        'Hanya Document Control yang dapat menetapkan dokumen menjadi Obsolete.',
      );
    }

    const document = await this.prisma.document.findFirst({
      where: {
        id: documentId,
        deletedAt: null,
      },
      select: {
        id: true,
        documentNumber: true,
        title: true,
        status: true,
      },
    });

    if (!document) {
      throw new NotFoundException('Dokumen tidak ditemukan.');
    }

    const version = await this.prisma.documentVersion.findFirst({
      where: {
        id: versionId,
        documentId,
      },
      select: {
        id: true,
        isOriginal: true,
        isObsolete: true,
        majorVersion: true,
        minorVersion: true,
        originalFileName: true,
      },
    });

    if (!version) {
      throw new NotFoundException('File dokumen tidak ditemukan.');
    }

    if (version.isOriginal) {
      throw new ForbiddenException(
        'Original File adalah sumber resmi yang dilindungi dan tidak dapat ditetapkan sebagai Obsolete.',
      );
    }

    if (version.isObsolete) {
      throw new BadRequestException('File ini sudah berstatus Obsolete.');
    }

    const reason = dto.reason.trim();

    if (!reason) {
      throw new BadRequestException('Alasan Obsolete wajib diisi.');
    }

    const obsoleteAt = new Date();

    const updatedVersions = await this.prisma.$transaction(async (tx) => {
      if (version.isOriginal) {
        // Original File Obsolete:
        // seluruh revision dalam Master Document ikut Obsolete.
        await tx.documentVersion.updateMany({
          where: {
            documentId,
          },
          data: {
            isObsolete: true,
            obsoleteAt,
            obsoleteReason: reason,
            obsoletedById: userId,
          },
        });
      } else {
        // Revision Obsolete:
        // hanya revision yang dipilih yang berubah.
        await tx.documentVersion.update({
          where: {
            id: versionId,
          },
          data: {
            isObsolete: true,
            obsoleteAt,
            obsoleteReason: reason,
            obsoletedById: userId,
          },
        });
      }

      return tx.documentVersion.findMany({
        where: {
          documentId,
          ...(version.isOriginal ? {} : { id: versionId }),
        },
        select: {
          id: true,
          isOriginal: true,
          isObsolete: true,
          obsoleteAt: true,
          obsoleteReason: true,
          majorVersion: true,
          minorVersion: true,
          originalFileName: true,
        },
      });
    });

    await this.auditLogService.log({
      actorUserId: userId,
      action: 'DOCUMENT_VERSION_MARKED_OBSOLETE',
      entityType: 'DOCUMENT_VERSION',
      entityId: versionId,
      metadata: {
        documentNumber: document.documentNumber,
        title: document.title,
        fileName: version.originalFileName,
        isOriginal: version.isOriginal,
        affectedVersions: updatedVersions.length,
        reason,
        obsoleteAt: obsoleteAt.toISOString(),
      },
    });

    return {
      message: version.isOriginal
        ? 'Original File dan seluruh revision berhasil ditetapkan sebagai Obsolete.'
        : 'Revision berhasil ditetapkan sebagai Obsolete.',
      data: updatedVersions,
    };
  }
}
