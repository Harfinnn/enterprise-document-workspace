
import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';

import { NotificationsGateway } from './notifications.gateway.js';
import { NotificationRecipientResolverService } from './notification-recipient-resolver.service.js';
import { NotificationsService } from './notifications.service.js';
import { NotificationsController } from './notifications.controller.js';

@Module({
  imports: [
    AuthModule,
    PrismaModule,
  ],
  controllers: [
    NotificationsController,
  ],
  providers: [
    NotificationsGateway,
    NotificationRecipientResolverService,
    NotificationsService,
  ],
  exports: [
    NotificationRecipientResolverService,
    NotificationsService,
  ],
})
export class NotificationsModule {}
