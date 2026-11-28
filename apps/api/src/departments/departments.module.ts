
import { Module } from '@nestjs/common';

import { DepartmentsController } from './departments.controller.js';
import { DepartmentsService } from './departments.service.js';

import { AuthorizationModule } from '../authorization/authorization.module.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

@Module({
  imports: [AuthorizationModule],
  controllers: [DepartmentsController],
  providers: [
    DepartmentsService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
  ],
})
export class DepartmentsModule {}
