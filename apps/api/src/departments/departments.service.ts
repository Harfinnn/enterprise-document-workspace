import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditLogService } from '../audit/audit-log.service.js';

import { CreateDepartmentDto } from './dto/create-department.dto.js';
import { UpdateDepartmentDto } from './dto/update-department.dto.js';
import { UpdateDepartmentStatusDto } from './dto/update-department-status.dto.js';

interface DepartmentMetadata {
  actorUserId: string;
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class DepartmentsService {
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

    const where: Prisma.DepartmentWhereInput = {
      ...(search?.trim()
        ? {
            OR: [
              {
                code: {
                  contains: search.trim(),
                  mode: 'insensitive',
                },
              },
              {
                name: {
                  contains: search.trim(),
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

    const [departments, total, active, inactive] = await Promise.all([
      this.prisma.department.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { name: 'asc' },
        include: {
          _count: {
            select: {
              users: true,
              documents: true,
            },
          },
        },
      }),
      this.prisma.department.count({ where }),
      this.prisma.department.count({
        where: { isActive: true },
      }),
      this.prisma.department.count({
        where: { isActive: false },
      }),
    ]);

    return {
      data: departments,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      summary: {
        total: await this.prisma.department.count(),
        active,
        inactive,
      },
    };
  }

  async getWorkflowOptions() {
    const departments = await this.prisma.department.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
      },
    });

    return { data: departments };
  }

  async findOne(id: string) {
    const department = await this.prisma.department.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            users: true,
            documents: true,
          },
        },
      },
    });

    if (!department) {
      throw new NotFoundException('Departemen tidak ditemukan.');
    }

    return { data: department };
  }

  async create(dto: CreateDepartmentDto, metadata: DepartmentMetadata) {
    const code = dto.code.trim().toUpperCase();
    const name = dto.name.trim();

    if (!code || !name) {
      throw new BadRequestException('Kode dan nama departemen wajib diisi.');
    }

    const existing = await this.prisma.department.findUnique({
      where: { code },
    });

    if (existing) {
      throw new ConflictException('Kode departemen sudah digunakan.');
    }

    const department = await this.prisma.department.create({
      data: {
        code,
        name,
      },
    });

    await this.auditLog.log({
      actorUserId: metadata.actorUserId,
      action: 'DEPARTMENT_CREATED',
      entityType: 'DEPARTMENT',
      entityId: department.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: {
        code: department.code,
        name: department.name,
      },
    });

    return {
      message: 'Departemen berhasil ditambahkan.',
      data: department,
    };
  }

  async update(
    id: string,
    dto: UpdateDepartmentDto,
    metadata: DepartmentMetadata,
  ) {
    const before = await this.prisma.department.findUnique({
      where: { id },
    });

    if (!before) {
      throw new NotFoundException('Departemen tidak ditemukan.');
    }

    const data: Prisma.DepartmentUpdateInput = {};

    if (dto.code !== undefined) {
      const code = dto.code.trim().toUpperCase();

      if (!code) {
        throw new BadRequestException('Kode departemen tidak boleh kosong.');
      }

      const existing = await this.prisma.department.findFirst({
        where: {
          code,
          NOT: { id },
        },
      });

      if (existing) {
        throw new ConflictException('Kode departemen sudah digunakan.');
      }

      data.code = code;
    }

    if (dto.name !== undefined) {
      const name = dto.name.trim();

      if (!name) {
        throw new BadRequestException('Nama departemen tidak boleh kosong.');
      }

      data.name = name;
    }

    if (Object.keys(data).length === 0) {
      throw new BadRequestException('Tidak ada perubahan data departemen.');
    }

    const department = await this.prisma.department.update({
      where: { id },
      data,
    });

    await this.auditLog.log({
      actorUserId: metadata.actorUserId,
      action: 'DEPARTMENT_UPDATED',
      entityType: 'DEPARTMENT',
      entityId: department.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: {
        before: {
          code: before.code,
          name: before.name,
        },
        after: {
          code: department.code,
          name: department.name,
        },
      },
    });

    return {
      message: 'Departemen berhasil diperbarui.',
      data: department,
    };
  }

  async updateStatus(
    id: string,
    dto: UpdateDepartmentStatusDto,
    metadata: DepartmentMetadata,
  ) {
    const before = await this.prisma.department.findUnique({
      where: { id },
    });

    if (!before) {
      throw new NotFoundException('Departemen tidak ditemukan.');
    }

    if (before.isActive === dto.isActive) {
      throw new BadRequestException('Status departemen sudah sesuai.');
    }

    const department = await this.prisma.department.update({
      where: { id },
      data: {
        isActive: dto.isActive,
      },
    });

    await this.auditLog.log({
      actorUserId: metadata.actorUserId,
      action: dto.isActive ? 'DEPARTMENT_ACTIVATED' : 'DEPARTMENT_DEACTIVATED',
      entityType: 'DEPARTMENT',
      entityId: department.id,
      ipAddress: metadata.ipAddress,
      userAgent: metadata.userAgent,
      metadata: {
        code: department.code,
        name: department.name,
        before: before.isActive,
        after: department.isActive,
      },
    });

    return {
      message: dto.isActive
        ? 'Departemen berhasil diaktifkan.'
        : 'Departemen berhasil dinonaktifkan.',
      data: department,
    };
  }
}
