import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { WhatsAppService } from '../whatsapp/whatsapp.service.js';
import type { NotificationType, Prisma } from '../generated/prisma/client.js';

export type ApprovalNotificationEvent =
  | 'APPROVAL_ASSIGNED'
  | 'APPROVAL_ROLLBACK'
  | 'APPROVAL_REJECTED'
  | 'APPROVAL_COMPLETED';

export interface ApprovalNotificationDispatchParams {
  event: ApprovalNotificationEvent;
  recipientIds: string[];
  type: NotificationType;
  title: string;
  message: string;
  approvalRequestId: string;
  transitionId: string;
  documentNumber: string;
  documentTitle: string;
  stepName?: string;
  stepOrder?: number;
  actorName?: string | null;
  comments?: string | null;
  data?: Prisma.InputJsonValue;
}

export interface ApprovalNotificationDispatchResult {
  inAppCreated: number;
  inAppSkipped: number;
  whatsappSent: number;
  whatsappSkipped: number;
  whatsappFailed: number;
}

@Injectable()
export class ApprovalWhatsappNotificationService {
  private readonly logger = new Logger(
    ApprovalWhatsappNotificationService.name,
  );

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly whatsAppService: WhatsAppService,
  ) {}

  buildIdempotencyKey(params: {
    event: ApprovalNotificationEvent;
    approvalRequestId: string;
    transitionId: string;
    recipientId: string;
  }): string {
    return `approval:${params.event}:${params.approvalRequestId}:${params.transitionId}:${params.recipientId}`;
  }

  buildApprovalUrl(approvalRequestId: string): string | null {
    const rawWebUrl = this.configService.get<string>('EDW_WEB_URL');
    if (!rawWebUrl || !rawWebUrl.trim()) {
      this.logger.warn(
        'EDW_WEB_URL belum dikonfigurasi; tautan approval tidak disertakan pada pesan WhatsApp.',
      );
      return null;
    }

    const baseUrl = rawWebUrl.trim().replace(/\/+$/, '');
    return `${baseUrl}/?approvalRequest=${encodeURIComponent(approvalRequestId)}`;
  }

  formatWhatsAppMessage(params: {
    event: ApprovalNotificationEvent;
    recipientName: string;
    documentNumber: string;
    documentTitle: string;
    stepName?: string;
    stepOrder?: number;
    actorName?: string | null;
    comments?: string | null;
    approvalUrl: string | null;
  }): string {
    const stepLabel =
      params.stepOrder !== undefined && params.stepName
        ? `Tahap ${params.stepOrder} - ${params.stepName}`
        : params.stepName || null;

    const lines: string[] = [];

    switch (params.event) {
      case 'APPROVAL_ASSIGNED':
        lines.push('EDW - Permintaan Persetujuan Dokumen');
        lines.push('');
        lines.push(`Halo ${params.recipientName},`);
        lines.push(
          'Terdapat dokumen yang menunggu persetujuan Anda pada sistem EDW:',
        );
        break;
      case 'APPROVAL_ROLLBACK':
        lines.push('EDW - Dokumen Dikembalikan ke Tahap Sebelumnya');
        lines.push('');
        lines.push(`Halo ${params.recipientName},`);
        lines.push(
          'Proses approval dokumen dikembalikan ke tahap Anda untuk ditinjau kembali:',
        );
        break;
      case 'APPROVAL_REJECTED':
        lines.push('EDW - Pengajuan Dokumen Ditolak');
        lines.push('');
        lines.push(`Halo ${params.recipientName},`);
        lines.push('Pengajuan approval dokumen Anda telah ditolak:');
        break;
      case 'APPROVAL_COMPLETED':
        lines.push('EDW - Persetujuan Dokumen Selesai');
        lines.push('');
        lines.push(`Halo ${params.recipientName},`);
        lines.push(
          'Seluruh tahapan approval dokumen Anda telah selesai dan disetujui:',
        );
        break;
    }

    lines.push('');
    lines.push(`Nomor Dokumen: ${params.documentNumber}`);
    lines.push(`Judul Dokumen: ${params.documentTitle}`);

    if (stepLabel) {
      lines.push(`Tahap: ${stepLabel}`);
    }

    if (params.actorName && params.actorName.trim()) {
      const actorLabel =
        params.event === 'APPROVAL_ASSIGNED'
          ? 'Diajukan/Diproses oleh'
          : 'Oleh';
      lines.push(`${actorLabel}: ${params.actorName.trim()}`);
    }

    if (params.comments && params.comments.trim()) {
      lines.push(`Catatan: ${params.comments.trim()}`);
    }

    if (params.approvalUrl) {
      lines.push('');
      lines.push(`Buka di EDW: ${params.approvalUrl}`);
    }

    lines.push('');
    lines.push('Pesan ini dikirim otomatis oleh Enterprise Document Workspace.');

    return lines.join('\n');
  }

  async notifyEvent(
    params: ApprovalNotificationDispatchParams,
  ): Promise<ApprovalNotificationDispatchResult> {
    const result: ApprovalNotificationDispatchResult = {
      inAppCreated: 0,
      inAppSkipped: 0,
      whatsappSent: 0,
      whatsappSkipped: 0,
      whatsappFailed: 0,
    };

    try {
      const isEnabled = await this.settingsService.getBooleanSetting(
        'notification.approval_enabled',
      );

      if (!isEnabled) {
        return result;
      }

      const uniqueRecipientIds = deduplicateIds(params.recipientIds);
      if (uniqueRecipientIds.length === 0) {
        return result;
      }

      const approvalUrl = this.buildApprovalUrl(params.approvalRequestId);

      const outcomes = await Promise.allSettled(
        uniqueRecipientIds.map(async (recipientId) => {
          const idempotencyKey = this.buildIdempotencyKey({
            event: params.event,
            approvalRequestId: params.approvalRequestId,
            transitionId: params.transitionId,
            recipientId,
          });

          const createdResult =
            await this.notificationsService.createNotificationWithResult({
              recipientId,
              type: params.type,
              title: params.title,
              message: params.message,
              data: params.data,
              idempotencyKey,
            });

          if (!createdResult.created) {
            result.inAppSkipped += 1;
            result.whatsappSkipped += 1;
            this.logger.debug(
              `Duplicate approval event skipped (${params.event}, request=${params.approvalRequestId}, recipient=${recipientId}).`,
            );
            return;
          }

          result.inAppCreated += 1;

          await this.sendWhatsAppSafely({
            event: params.event,
            approvalRequestId: params.approvalRequestId,
            recipientId,
            documentNumber: params.documentNumber,
            documentTitle: params.documentTitle,
            stepName: params.stepName,
            stepOrder: params.stepOrder,
            actorName: params.actorName,
            comments: params.comments,
            approvalUrl,
            result,
          });
        }),
      );

      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') {
          this.logger.error(
            `Gagal memproses notifikasi approval (${params.event}, request=${params.approvalRequestId}): ${
              outcome.reason instanceof Error
                ? outcome.reason.message
                : 'Unknown notification error'
            }`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Gagal memproses batch notifikasi approval (${params.event}, request=${params.approvalRequestId}): ${
          error instanceof Error ? error.message : 'Unknown notification error'
        }`,
      );
    }

    return result;
  }

  private async sendWhatsAppSafely(params: {
    event: ApprovalNotificationEvent;
    approvalRequestId: string;
    recipientId: string;
    documentNumber: string;
    documentTitle: string;
    stepName?: string;
    stepOrder?: number;
    actorName?: string | null;
    comments?: string | null;
    approvalUrl: string | null;
    result: ApprovalNotificationDispatchResult;
  }): Promise<void> {
    try {
      const recipient = await this.prisma.user.findUnique({
        where: { id: params.recipientId },
        select: {
          id: true,
          fullName: true,
          isActive: true,
          phoneNumber: true,
          phoneNumberVerifiedAt: true,
        },
      });

      if (!recipient || !recipient.isActive) {
        params.result.whatsappSkipped += 1;
        this.logger.debug(
          `WhatsApp dilewati: penerima tidak aktif atau tidak ditemukan (event=${params.event}, request=${params.approvalRequestId}, recipient=${params.recipientId}).`,
        );
        return;
      }

      if (!recipient.phoneNumber || !recipient.phoneNumber.trim()) {
        params.result.whatsappSkipped += 1;
        this.logger.debug(
          `WhatsApp dilewati: nomor belum tersedia (event=${params.event}, request=${params.approvalRequestId}, recipient=${params.recipientId}).`,
        );
        return;
      }

      if (!recipient.phoneNumberVerifiedAt) {
        params.result.whatsappSkipped += 1;
        this.logger.debug(
          `WhatsApp dilewati: nomor belum terverifikasi (event=${params.event}, request=${params.approvalRequestId}, recipient=${params.recipientId}).`,
        );
        return;
      }

      const text = this.formatWhatsAppMessage({
        event: params.event,
        recipientName: recipient.fullName,
        documentNumber: params.documentNumber,
        documentTitle: params.documentTitle,
        stepName: params.stepName,
        stepOrder: params.stepOrder,
        actorName: params.actorName,
        comments: params.comments,
        approvalUrl: params.approvalUrl,
      });

      await this.whatsAppService.sendMessage(recipient.phoneNumber, text);
      params.result.whatsappSent += 1;

      this.logger.log(
        `Notifikasi WhatsApp approval terkirim (event=${params.event}, request=${params.approvalRequestId}, recipient=${params.recipientId}).`,
      );
    } catch (error) {
      params.result.whatsappFailed += 1;
      this.logger.warn(
        `Gagal mengirim WhatsApp approval (event=${params.event}, request=${params.approvalRequestId}, recipient=${params.recipientId}): ${
          error instanceof Error ? error.message : 'Unknown WhatsApp error'
        }`,
      );
    }
  }
}

function deduplicateIds(ids: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }

  return result;
}
