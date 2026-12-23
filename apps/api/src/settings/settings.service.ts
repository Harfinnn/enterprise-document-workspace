import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';

import {
  SETTING_REGISTRY,
  SettingDefinition,
  SettingCategory,
} from './settings.types.js';

interface SettingsMetadata {
  actorUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLog: AuditLogService,
  ) {}

  private getDefinition(key: string): SettingDefinition {
    const definition = SETTING_REGISTRY.find((item) => item.key === key);

    if (!definition) {
      throw new NotFoundException(
        `Pengaturan dengan key "${key}" tidak ditemukan atau tidak diizinkan.`,
      );
    }

    return definition;
  }

  private validateValue(
    definition: SettingDefinition,
    value: unknown,
  ): Prisma.InputJsonValue {
    switch (definition.key) {
      case 'app.name':
      case 'app.company_name':
        if (
          typeof value !== 'string' ||
          value.trim().length > 150 ||
          (definition.key === 'app.name' && !value.trim())
        ) {
          throw new BadRequestException(
            `Nilai ${definition.key} harus berupa teks maksimal 150 karakter.`,
          );
        }
        break;

      case 'app.timezone':
        if (typeof value !== 'string' || !value.trim()) {
          throw new BadRequestException('Timezone harus berupa teks.');
        }

        try {
          new Intl.DateTimeFormat('en-US', {
            timeZone: value,
          });
        } catch {
          throw new BadRequestException('Timezone tidak valid.');
        }
        break;

      case 'document.max_file_size_mb':
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < 1 ||
          value > 500
        ) {
          throw new BadRequestException(
            'Ukuran file harus berupa bilangan bulat antara 1 dan 500 MB.',
          );
        }
        break;

      case 'document.versioning_enabled':
      case 'notification.approval_enabled':
        if (typeof value !== 'boolean') {
          throw new BadRequestException(
            `${definition.key} harus berupa boolean.`,
          );
        }
        break;

      case 'security.session_timeout_minutes':
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < 5 ||
          value > 1440
        ) {
          throw new BadRequestException(
            'Session timeout harus berupa bilangan bulat antara 5 dan 1440 menit.',
          );
        }
        break;

      default:
        throw new BadRequestException('Validasi pengaturan belum tersedia.');
    }

    return value as Prisma.InputJsonValue;
  }

  private sanitizeSetting<
    T extends {
      key: string;
      category: string;
      value: Prisma.JsonValue;
      description: string | null;
      isSensitive: boolean;
      createdAt: Date;
      updatedAt: Date;
    },
  >(setting: T) {
    if (setting.isSensitive) {
      return {
        key: setting.key,
        category: setting.category,
        value: null,
        description: setting.description,
        isSensitive: true,
        updatedAt: setting.updatedAt,
      };
    }

    return setting;
  }

  private async ensureDefaults() {
    await this.prisma.$transaction(
      SETTING_REGISTRY.map((definition) =>
        this.prisma.systemSetting.upsert({
          where: {
            key: definition.key,
          },
          update: {},
          create: {
            key: definition.key,
            category: definition.category,
            value: definition.defaultValue as Prisma.InputJsonValue,
            description: definition.description,
            isSensitive: definition.isSensitive ?? false,
          },
        }),
      ),
    );
  }

  async getBooleanSetting(key: string): Promise<boolean> {
    const definition = this.getDefinition(key);

    if (typeof definition.defaultValue !== 'boolean') {
      throw new BadRequestException(
        `Pengaturan ${key} bukan pengaturan boolean.`,
      );
    }

    const setting = await this.prisma.systemSetting.findUnique({
      where: { key },
      select: { value: true },
    });

    if (!setting) {
      return definition.defaultValue;
    }

    if (typeof setting.value !== 'boolean') {
      return definition.defaultValue;
    }

    return setting.value;
  }

  async findAll() {
    await this.ensureDefaults();

    const settings = await this.prisma.systemSetting.findMany({
      orderBy: [{ category: 'asc' }, { key: 'asc' }],
    });

    return {
      data: settings.map((setting) => this.sanitizeSetting(setting)),
    };
  }

  async findByCategory(category: string) {
    const normalizedCategory = category.toUpperCase();

    const allowedCategories = new Set(
      SETTING_REGISTRY.map((item) => item.category),
    );

    if (!allowedCategories.has(normalizedCategory as SettingCategory)) {
      throw new BadRequestException('Kategori pengaturan tidak valid.');
    }

    await this.ensureDefaults();

    const settings = await this.prisma.systemSetting.findMany({
      where: {
        category: normalizedCategory,
      },
      orderBy: {
        key: 'asc',
      },
    });

    return {
      data: settings.map((setting) => this.sanitizeSetting(setting)),
    };
  }

  async updateOne(key: string, value: unknown, metadata: SettingsMetadata) {
    const definition = this.getDefinition(key);
    const validatedValue = this.validateValue(definition, value);

    return this.prisma.$transaction(async (tx) => {
      const before = await tx.systemSetting.findUnique({
        where: { key },
      });

      const after = await tx.systemSetting.upsert({
        where: { key },
        update: {
          value: validatedValue,
          category: definition.category,
          description: definition.description,
        },
        create: {
          key,
          category: definition.category,
          value: validatedValue,
          description: definition.description,
          isSensitive: definition.isSensitive ?? false,
        },
      });

      await this.auditLog.logInTransaction(tx, {
        actorUserId: metadata.actorUserId,
        action: 'SYSTEM_SETTING_UPDATED',
        entityType: 'SYSTEM_SETTING',
        entityId: key,
        ipAddress: metadata.ipAddress,
        userAgent: metadata.userAgent,
        metadata: {
          key,
          category: definition.category,
          before: definition.isSensitive ? '[REDACTED]' : before?.value,
          after: definition.isSensitive ? '[REDACTED]' : after.value,
        },
      });

      return {
        message: 'Pengaturan berhasil diperbarui.',
        data: this.sanitizeSetting(after),
      };
    });
  }

  async updateMany(
    settings: { key: string; value: unknown }[],
    metadata: SettingsMetadata,
  ) {
    const keys = settings.map((item) => item.key);

    if (new Set(keys).size !== keys.length) {
      throw new BadRequestException('Terdapat key pengaturan yang duplikat.');
    }

    const validatedSettings = settings.map((item) => {
      const definition = this.getDefinition(item.key);

      return {
        definition,
        value: this.validateValue(definition, item.value),
      };
    });

    return this.prisma.$transaction(async (tx) => {
      const results = [];

      for (const item of validatedSettings) {
        const { definition, value } = item;

        const before = await tx.systemSetting.findUnique({
          where: {
            key: definition.key,
          },
        });

        const after = await tx.systemSetting.upsert({
          where: {
            key: definition.key,
          },
          update: {
            value,
            category: definition.category,
            description: definition.description,
          },
          create: {
            key: definition.key,
            category: definition.category,
            value,
            description: definition.description,
            isSensitive: definition.isSensitive ?? false,
          },
        });

        await this.auditLog.logInTransaction(tx, {
          actorUserId: metadata.actorUserId,
          action: 'SYSTEM_SETTING_UPDATED',
          entityType: 'SYSTEM_SETTING',
          entityId: definition.key,
          ipAddress: metadata.ipAddress,
          userAgent: metadata.userAgent,
          metadata: {
            key: definition.key,
            category: definition.category,
            before: definition.isSensitive ? '[REDACTED]' : before?.value,
            after: definition.isSensitive ? '[REDACTED]' : after.value,
          },
        });

        results.push(this.sanitizeSetting(after));
      }

      return {
        message: `${results.length} pengaturan berhasil diperbarui.`,
        data: results,
      };
    });
  }
}
