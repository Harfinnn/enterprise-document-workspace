import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';

import { CreateDocumentTypeDto } from './dto/create-document-type.dto.js';
import { UpdateDocumentTypeDto } from './dto/update-document-type.dto.js';
import { UpdateDocumentTypeStatusDto } from './dto/update-document-type-status.dto.js';

interface DocumentTypeMetadata {
  actorUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class DocumentTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  async findAll(page = 1, limit = 10, search?: string, status?: string) {
    if (
      !Number.isInteger(page) ||
      !Number.isInteger(limit) ||
      page < 1 ||
      limit < 1 ||
      limit > 100
    ) {
      throw new BadRequestException('Parameter pagination tidak valid.');
    }

    const keyword = search?.trim();

    const where: Prisma.DocumentTypeWhereInput = {
      ...(keyword
        ? {
            OR: [
              {
                code: {
                  contains: keyword,
                  mode: 'insensitive',
                },
              },
              {
                name: {
                  contains: keyword,
                  mode: 'insensitive',
                },
              },
              {
                description: {
                  contains: keyword,
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
      ...(status === 'ACTIVE'
        ? { isActive: true }
        : status === 'INACTIVE'
          ? { isActive: false }
          : {}),
    };

    const [documentTypes, total, active, inactive] = await Promise.all([
      this.prisma.documentType.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { name: 'asc' },
        include: {
          _count: {
            select: {
              documents: true,
              workflowMappings: true,
            },
          },
        },
      }),
      this.prisma.documentType.count({ where }),
      this.prisma.documentType.count({
        where: { isActive: true },
      }),
      this.prisma.documentType.count({
        where: { isActive: false },
      }),
    ]);

    return {
      data: documentTypes.map((item) => ({
        ...item,
        _count: {
          documents: item._count.documents,
          workflows: item._count.workflowMappings,
        },
      })),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      summary: {
        total: await this.prisma.documentType.count(),
        active,
        inactive,
      },
    };
  }

  async getWorkflowOptions() {
    const documentTypes = await this.prisma.documentType.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
      },
    });

    return { data: documentTypes };
  }

  async findOne(id: string) {
    const documentType = await this.prisma.documentType.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            documents: true,
            workflowMappings: true,
          },
        },
      },
    });

    if (!documentType) {
      throw new NotFoundException('Tipe dokumen tidak ditemukan.');
    }

    return {
      data: {
        ...documentType,
        _count: {
          documents: documentType._count.documents,
          workflows: documentType._count.workflowMappings,
        },
      },
    };
  }

  async create(dto: CreateDocumentTypeDto, metadata: DocumentTypeMetadata) {
    const code = dto.code.trim().toUpperCase();
    const name = dto.name.trim();
    const description = dto.description?.trim() || null;

    if (!code || !name) {
      throw new BadRequestException('Kode dan nama tipe dokumen wajib diisi.');
    }

    const existing = await this.prisma.documentType.findUnique({
      where: { code },
    });

    if (existing) {
      throw new ConflictException('Kode tipe dokumen sudah digunakan.');
    }

    const documentType = await this.prisma.documentType.create({
      data: {
        code,
        name,
        description,
      },
    });

    await this.auditLog.log({
      actorUserId: metadata.actorUserId,
      action: 'DOCUMENT_TYPE_CREATED',
      entityType: 'DOCUMENT_TYPE',
      entityId: documentType.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: {
        code: documentType.code,
        name: documentType.name,
        description: documentType.description,
      },
    });

    return {
      message: 'Tipe dokumen berhasil ditambahkan.',
      data: documentType,
    };
  }

  async update(
    id: string,
    dto: UpdateDocumentTypeDto,
    metadata: DocumentTypeMetadata,
  ) {
    const before = await this.prisma.documentType.findUnique({
      where: { id },
    });

    if (!before) {
      throw new NotFoundException('Tipe dokumen tidak ditemukan.');
    }

    const data: Prisma.DocumentTypeUpdateInput = {};

    if (dto.code !== undefined) {
      const code = dto.code.trim().toUpperCase();

      if (!code) {
        throw new BadRequestException('Kode tipe dokumen tidak boleh kosong.');
      }

      const existing = await this.prisma.documentType.findFirst({
        where: {
          code,
          NOT: { id },
        },
      });

      if (existing) {
        throw new ConflictException('Kode tipe dokumen sudah digunakan.');
      }

      data.code = code;
    }

    if (dto.name !== undefined) {
      const name = dto.name.trim();

      if (!name) {
        throw new BadRequestException('Nama tipe dokumen tidak boleh kosong.');
      }

      data.name = name;
    }

    if (dto.description !== undefined) {
      data.description = dto.description.trim() || null;
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Tidak ada perubahan data tipe dokumen.');
    }

    const documentType = await this.prisma.documentType.update({
      where: { id },
      data,
    });

    await this.auditLog.log({
      actorUserId: metadata.actorUserId,
      action: 'DOCUMENT_TYPE_UPDATED',
      entityType: 'DOCUMENT_TYPE',
      entityId: documentType.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: {
        before: {
          code: before.code,
          name: before.name,
          description: before.description,
        },
        after: {
          code: documentType.code,
          name: documentType.name,
          description: documentType.description,
        },
      },
    });

    return {
      message: 'Tipe dokumen berhasil diperbarui.',
      data: documentType,
    };
  }

  async updateStatus(
    id: string,
    dto: UpdateDocumentTypeStatusDto,
    metadata: DocumentTypeMetadata,
  ) {
    const before = await this.prisma.documentType.findUnique({
      where: { id },
    });

    if (!before) {
      throw new NotFoundException('Tipe dokumen tidak ditemukan.');
    }

    if (before.isActive === dto.isActive) {
      throw new BadRequestException('Status tipe dokumen sudah sesuai.');
    }

    const documentType = await this.prisma.documentType.update({
      where: { id },
      data: {
        isActive: dto.isActive,
      },
    });

    await this.auditLog.log({
      actorUserId: metadata.actorUserId,
      action: dto.isActive
        ? 'DOCUMENT_TYPE_ACTIVATED'
        : 'DOCUMENT_TYPE_DEACTIVATED',
      entityType: 'DOCUMENT_TYPE',
      entityId: documentType.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: {
        code: documentType.code,
        name: documentType.name,
        before: before.isActive,
        after: documentType.isActive,
      },
    });

    return {
      message: dto.isActive
        ? 'Tipe dokumen berhasil diaktifkan.'
        : 'Tipe dokumen berhasil dinonaktifkan.',
      data: documentType,
    };
  }
}
