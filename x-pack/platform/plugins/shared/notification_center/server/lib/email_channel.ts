/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';
import { inject, injectable, optional } from 'inversify';
import { Logger, PluginStart } from '@kbn/core-di';
import { CoreStart } from '@kbn/core-di-server';
import type { HttpServiceStart, FeatureFlagsStart, Logger as ILogger } from '@kbn/core/server';
import type { UserProfileServiceStart } from '@kbn/core-user-profile-server';
import type { NotificationsPluginStart } from '@kbn/notifications-plugin/server';
import {
  NOTIFICATION_CHANNEL_EMAIL_DEFAULT,
  NOTIFICATION_CHANNEL_EMAIL_FLAG,
} from '../../common/feature_flags';
import type { EmailChannel, NotificationDocument } from '../../common/types';

const unique = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))];

/** Plain-text body built from the notification when the producer supplies no `message`. */
export const defaultEmailMessage = (doc: NotificationDocument, publicBaseUrl?: string): string => {
  const lines = [doc.title];
  const link = doc.cta?.link;
  if (doc.cta && link && publicBaseUrl) {
    lines.push(`${doc.cta.linkText}: ${publicBaseUrl}${link}`);
  }
  return lines.join('\r\n\r\n');
};

/**
 * Delivers a notification over email through the `notifications` plugin, which owns the
 * preconfigured connector, the license check and the unsecured-actions allow-list.
 * Best effort: every failure is logged and swallowed so the in-app write is never affected.
 */
@injectable()
export class EmailChannelService {
  constructor(
    @inject(CoreStart('featureFlags'))
    private readonly featureFlags: FeatureFlagsStart,
    @inject(CoreStart('http')) private readonly http: HttpServiceStart,
    @inject(CoreStart('userProfile'))
    private readonly userProfile: UserProfileServiceStart,
    @inject(Logger) private readonly logger: ILogger,
    @inject(PluginStart('notifications'))
    @optional()
    private readonly notifications?: NotificationsPluginStart
  ) {}

  public async send(channel: EmailChannel, document: NotificationDocument): Promise<void> {
    try {
      // oxlint-disable-next-line @kbn/eslint/no_feature_flag_snapshot -- called on every notification submit, so each check reads the current flag value
      const enabled = await firstValueFrom(
        this.featureFlags.getBooleanValue$(
          NOTIFICATION_CHANNEL_EMAIL_FLAG,
          NOTIFICATION_CHANNEL_EMAIL_DEFAULT
        )
      );
      if (!enabled) {
        return;
      }
      if (!this.notifications?.isEmailServiceAvailable()) {
        this.logger.warn('Notification email skipped: email service is not available.');
        return;
      }

      // Explicit recipients win; with none given, fall back to the notification's own recipients.
      const profileUids =
        channel.profile_uid ?? (channel.to?.length ? [] : (document.profile_uid ?? []));
      const resolved = profileUids.length
        ? (await this.userProfile.bulkGet({ uids: new Set(profileUids) }))
            .map((profile) => profile.user.email)
            .filter((email): email is string => !!email)
        : [];

      const to = unique([...(channel.to ?? []), ...resolved]);
      if (to.length === 0) {
        this.logger.debug(
          `Notification email skipped for ${document.notification_id}: no recipients.`
        );
        return;
      }

      const emailService = this.notifications.getEmailService();
      const subject = channel.subject ?? document.title;
      const message =
        channel.message ?? defaultEmailMessage(document, this.http.basePath.publicBaseUrl);

      if (channel.messageHTML) {
        await emailService.sendHTMLEmail({
          to,
          subject,
          message,
          messageHTML: channel.messageHTML,
        });
      } else {
        await emailService.sendPlainTextEmail({ to, subject, message });
      }
    } catch (error) {
      this.logger.warn(`Error sending notification email: ${error.message}`);
    }
  }
}
