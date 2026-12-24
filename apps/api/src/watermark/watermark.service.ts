import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';

import { CreateWatermarkTemplateDto } from './dto/create-watermark-template.dto.js';
import { UpdateWatermarkTemplateDto } from './dto/update-watermark-template.dto.js';

interface WatermarkMetadata {
  actorUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class WatermarkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  private validateConfig(
    config: Record<string, unknown>,
  ): Prisma.InputJsonValue {
    const content = config.content;
    const position = config.position;
    const style = config.style;
    const pages = config.pages;

    if (!content || typeof content !== 'object' || Array.isArray(content)) {
      throw new BadRequestException('Konfigurasi content tidak valid.');
    }

    if (!position || typeof position !== 'object' || Array.isArray(position)) {
      throw new BadRequestException('Konfigurasi position tidak valid.');
    }

    if (!style || typeof style !== 'object' || Array.isArray(style)) {
      throw new BadRequestException('Konfigurasi style tidak valid.');
    }

    if (!pages || typeof pages !== 'object' || Array.isArray(pages)) {
      throw new BadRequestException('Konfigurasi pages tidak valid.');
    }

    const contentConfig = content as Record<string, unknown>;
    const positionConfig = position as Record<string, unknown>;
    const styleConfig = style as Record<string, unknown>;
    const pagesConfig = pages as Record<string, unknown>;

    if (
      typeof contentConfig.text !== 'string' ||
      !contentConfig.text.trim() ||
      contentConfig.text.length > 500
    ) {
      throw new BadRequestException(
        'Teks watermark wajib diisi dan maksimal 500 karakter.',
      );
    }

    if (
      !['left', 'center', 'right'].includes(
        String(positionConfig.horizontal),
      ) ||
      !['top', 'middle', 'bottom'].includes(String(positionConfig.vertical))
    ) {
      throw new BadRequestException('Posisi watermark tidak valid.');
    }

    for (const key of ['offsetX', 'offsetY']) {
      const value = positionConfig[key];

      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        Math.abs(value) > 1000
      ) {
        throw new BadRequestException(
          `Nilai ${key} harus berupa angka antara -1000 dan 1000.`,
        );
      }
    }

    if (
      typeof styleConfig.fontFamily !== 'string' ||
      !styleConfig.fontFamily.trim() ||
      styleConfig.fontFamily.length > 100
    ) {
      throw new BadRequestException('Font watermark tidak valid.');
    }

    if (
      typeof styleConfig.fontSize !== 'number' ||
      !Number.isFinite(styleConfig.fontSize) ||
      styleConfig.fontSize < 6 ||
      styleConfig.fontSize > 144
    ) {
      throw new BadRequestException('Ukuran font harus antara 6 dan 144.');
    }

    if (
      typeof styleConfig.color !== 'string' ||
      !/^#[0-9A-Fa-f]{6}$/.test(styleConfig.color)
    ) {
      throw new BadRequestException(
        'Warna watermark harus menggunakan format HEX.',
      );
    }

    if (
      typeof styleConfig.opacity !== 'number' ||
      !Number.isFinite(styleConfig.opacity) ||
      styleConfig.opacity < 0 ||
      styleConfig.opacity > 1
    ) {
      throw new BadRequestException('Opacity harus berada antara 0 dan 1.');
    }

    if (
      typeof styleConfig.rotation !== 'number' ||
      !Number.isFinite(styleConfig.rotation) ||
      styleConfig.rotation < -180 ||
      styleConfig.rotation > 180
    ) {
      throw new BadRequestException(
        'Rotasi harus berada antara -180 dan 180 derajat.',
      );
    }

    if (!['all', 'last', 'selected'].includes(String(pagesConfig.mode))) {
      throw new BadRequestException('Mode penerapan halaman tidak valid.');
    }

    if (pagesConfig.mode === 'selected') {
      if (
        !Array.isArray(pagesConfig.selectedPages) ||
        pagesConfig.selectedPages.length === 0 ||
        !pagesConfig.selectedPages.every(
          (page) =>
            Number.isInteger(page) && typeof page === 'number' && page > 0,
        )
      ) {
        throw new BadRequestException(
          'Selected pages harus berisi nomor halaman positif.',
        );
      }
    }

    if (typeof config.locked !== 'boolean') {
      throw new BadRequestException('Pengaturan locked harus berupa boolean.');
    }

    if (contentConfig.placeholders !== undefined) {
      if (
        !Array.isArray(contentConfig.placeholders) ||
        !contentConfig.placeholders.every((item) => typeof item === 'string')
      ) {
        throw new BadRequestException('Daftar placeholder tidak valid.');
      }
    }

    return config as Prisma.InputJsonValue;
  }

  async findAll() {
    const data = await this.prisma.watermarkTemplate.findMany({
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
      include: {
        createdBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
        updatedBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
        _count: {
          select: {
            snapshots: true,
          },
        },
      },
    });

    return { data };
  }

  async findOne(id: string) {
    const template = await this.prisma.watermarkTemplate.findUnique({
      where: { id },
      include: {
        createdBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
        updatedBy: {
          select: {
            id: true,
            fullName: true,
          },
        },
        _count: {
          select: {
            snapshots: true,
          },
        },
      },
    });

    if (!template) {
      throw new NotFoundException('Template watermark tidak ditemukan.');
    }

    return template;
  }

  async findDefault() {
    return this.prisma.watermarkTemplate.findFirst({
      where: {
        isDefault: true,
        isActive: true,
      },
    });
  }

  async create(dto: CreateWatermarkTemplateDto, metadata: WatermarkMetadata) {
    const config = this.validateConfig(dto.config);

    return this.prisma.$transaction(async (tx) => {
      const existingDefault = await tx.watermarkTemplate.findFirst({
        where: { isDefault: true },
        select: { id: true },
      });

      const shouldBeDefault = dto.isDefault === true || !existingDefault;

      if (shouldBeDefault) {
        await tx.watermarkTemplate.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }

      const template = await tx.watermarkTemplate.create({
        data: {
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          config,
          isDefault: shouldBeDefault,
          isActive: dto.isActive ?? true,
          createdById: metadata.actorUserId,
        },
      });

      await this.auditLog.logInTransaction(tx, {
        actorUserId: metadata.actorUserId,
        action: 'WATERMARK_TEMPLATE_CREATED',
        entityType: 'WATERMARK_TEMPLATE',
        entityId: template.id,
        metadata: {
          name: template.name,
          isDefault: template.isDefault,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });

      return template;
    });
  }

  async update(
    id: string,
    dto: UpdateWatermarkTemplateDto,
    metadata: WatermarkMetadata,
  ) {
    const config =
      dto.config !== undefined ? this.validateConfig(dto.config) : undefined;

    return this.prisma.$transaction(async (tx) => {
      const current = await tx.watermarkTemplate.findUnique({
        where: { id },
      });

      if (!current) {
        throw new NotFoundException('Template watermark tidak ditemukan.');
      }

      if (current.isDefault && dto.isActive === false) {
        throw new ConflictException(
          'Template default tidak dapat dinonaktifkan sebelum default dipindahkan.',
        );
      }

      const template = await tx.watermarkTemplate.update({
        where: { id },
        data: {
          ...(dto.name !== undefined && {
            name: dto.name.trim(),
          }),
          ...(dto.description !== undefined && {
            description: dto.description.trim() || null,
          }),
          ...(config !== undefined && {
            config,
            version: { increment: 1 },
          }),
          ...(dto.isActive !== undefined && {
            isActive: dto.isActive,
          }),
          updatedById: metadata.actorUserId,
        },
      });

      await this.auditLog.logInTransaction(tx, {
        actorUserId: metadata.actorUserId,
        action: 'WATERMARK_TEMPLATE_UPDATED',
        entityType: 'WATERMARK_TEMPLATE',
        entityId: template.id,
        metadata: {
          previousVersion: current.version,
          newVersion: template.version,
          changedFields: Object.keys(dto),
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });

      return template;
    });
  }

  async setDefault(id: string, metadata: WatermarkMetadata) {
    return this.prisma.$transaction(async (tx) => {
      const template = await tx.watermarkTemplate.findUnique({
        where: { id },
      });

      if (!template) {
        throw new NotFoundException('Template watermark tidak ditemukan.');
      }

      if (!template.isActive) {
        throw new ConflictException(
          'Template nonaktif tidak dapat dijadikan default.',
        );
      }

      await tx.watermarkTemplate.updateMany({
        where: { isDefault: true },
        data: { isDefault: false },
      });

      const updated = await tx.watermarkTemplate.update({
        where: { id },
        data: {
          isDefault: true,
          updatedById: metadata.actorUserId,
        },
      });

      const previousDefault = await tx.watermarkTemplate.findFirst({
        where: { isDefault: true },
        select: { id: true },
      });

      await this.auditLog.logInTransaction(tx, {
        actorUserId: metadata.actorUserId,
        action: 'WATERMARK_TEMPLATE_DEFAULT_CHANGED',
        entityType: 'WATERMARK_TEMPLATE',
        entityId: updated.id,
        metadata: {
          previousDefaultId: previousDefault?.id ?? null,
          newDefaultId: updated.id,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });

      return updated;
    });
  }

  async remove(id: string, metadata: WatermarkMetadata) {
    return this.prisma.$transaction(async (tx) => {
      const template = await tx.watermarkTemplate.findUnique({
        where: { id },
        include: {
          _count: {
            select: {
              snapshots: true,
            },
          },
        },
      });

      if (!template) {
        throw new NotFoundException('Template watermark tidak ditemukan.');
      }

      if (template.isDefault) {
        throw new ConflictException(
          'Template default tidak dapat dihapus. Pindahkan default terlebih dahulu.',
        );
      }

      if (template._count.snapshots > 0) {
        throw new ConflictException(
          'Template tidak dapat dihapus karena sudah digunakan oleh dokumen.',
        );
      }

      await tx.watermarkTemplate.delete({
        where: { id },
      });

      await this.auditLog.logInTransaction(tx, {
        actorUserId: metadata.actorUserId,
        action: 'WATERMARK_TEMPLATE_DELETED',
        entityType: 'WATERMARK_TEMPLATE',
        entityId: id,
        metadata: {
          name: template.name,
          version: template.version,
        },
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
      });

      return {
        success: true,
        message: 'Template watermark berhasil dihapus.',
      };
    });
  }
}
