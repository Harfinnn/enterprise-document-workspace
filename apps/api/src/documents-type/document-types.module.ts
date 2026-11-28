
import { Module } from '@nestjs/common';

import { DocumentTypesController } from './document-types.controller.js';
import { DocumentTypesService } from './document-types.service.js';

import { AuthorizationModule } from '../authorization/authorization.module.js';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { PermissionsGuard } from '../auth/guards/permissions.guard.js';

@Module({
  imports: [AuthorizationModule],
  controllers: [DocumentTypesController],
  providers: [
    DocumentTypesService,
    JwtAuthGuard,
    RolesGuard,
    PermissionsGuard,
  ],
})
export class DocumentTypesModule {}
