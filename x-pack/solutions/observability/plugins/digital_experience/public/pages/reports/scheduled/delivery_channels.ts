/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type {
  DeliveryConnectorOption,
  ReportDeliveryChannel,
  ScheduledReport,
} from '../../../../common/types/scheduled_reports';

const CHANNEL_LABELS: Record<ReportDeliveryChannel, string> = {
  email: i18n.translate('xpack.digitalExperience.reports.scheduleForm.emailChannel', {
    defaultMessage: 'Email',
  }),
  slack: i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannel', {
    defaultMessage: 'Slack',
  }),
  teams: i18n.translate('xpack.digitalExperience.reports.scheduleForm.teamsChannel', {
    defaultMessage: 'Microsoft Teams',
  }),
};

export const getChannelLabel = (channel: ReportDeliveryChannel): string => CHANNEL_LABELS[channel];

/** The channels a scheduled report is delivered through, in the order the form lists them. */
export const getReportChannels = ({
  connectorId,
  recipients,
  slack,
  teams,
}: Pick<
  ScheduledReport,
  'connectorId' | 'recipients' | 'slack' | 'teams'
>): ReportDeliveryChannel[] => [
  ...(connectorId && recipients.length > 0 ? (['email'] as const) : []),
  ...(slack ? (['slack'] as const) : []),
  ...(teams ? (['teams'] as const) : []),
];

/** The connectors of a channel with the deprecated ones last, the order they are listed and preselected in. */
export const sortConnectors = (
  connectors: readonly DeliveryConnectorOption[]
): DeliveryConnectorOption[] =>
  [...connectors].sort((a, b) => Number(Boolean(a.isDeprecated)) - Number(Boolean(b.isDeprecated)));
