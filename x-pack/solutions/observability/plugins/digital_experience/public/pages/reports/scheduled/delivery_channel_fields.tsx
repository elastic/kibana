/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup, EuiFieldText, EuiFormRow, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  MAX_SLACK_CHANNEL_LENGTH,
  REPORT_DELIVERY_CHANNELS,
  type ReportDeliveryChannel,
  type SlackConnectorTypeId,
} from '../../../../common/types/scheduled_reports';
import { getChannelLabel } from './delivery_channels';

/** The channels a report is delivered through: any of them, so the user can pick several. */
export function DeliveryChannelPicker({
  selected,
  onChange,
  error,
}: {
  selected: readonly ReportDeliveryChannel[];
  onChange: (channels: ReportDeliveryChannel[]) => void;
  error?: string;
}) {
  return (
    <EuiFormRow
      label={i18n.translate('xpack.digitalExperience.reports.scheduleForm.channelsLabel', {
        defaultMessage: 'Deliver to',
      })}
      isInvalid={Boolean(error)}
      error={error}
      fullWidth
    >
      <EuiButtonGroup
        isFullWidth
        type="multi"
        buttonSize="compressed"
        legend={i18n.translate('xpack.digitalExperience.reports.scheduleForm.channelsLegend', {
          defaultMessage: 'Delivery channels',
        })}
        options={REPORT_DELIVERY_CHANNELS.map((channel) => ({
          id: channel,
          label: getChannelLabel(channel),
          'data-test-subj': `digitalExperienceScheduleReportChannel-${channel}`,
        }))}
        idToSelectedMap={Object.fromEntries(
          REPORT_DELIVERY_CHANNELS.map((channel) => [channel, selected.includes(channel)])
        )}
        onChange={(id) => {
          const channel = REPORT_DELIVERY_CHANNELS.find((candidate) => candidate === id);
          if (!channel) {
            return;
          }
          onChange(
            selected.includes(channel)
              ? selected.filter((current) => current !== channel)
              : REPORT_DELIVERY_CHANNELS.filter(
                  (candidate) => candidate === channel || selected.includes(candidate)
                )
          );
        }}
      />
    </EuiFormRow>
  );
}

/** What the connector of a channel does with the report, so the user knows whether the PDF arrives. */
export const describeChannelDelivery = (
  channel: ReportDeliveryChannel,
  connectorTypeId?: string
): string | undefined => {
  if (channel === 'teams') {
    return i18n.translate('xpack.digitalExperience.reports.scheduleForm.teamsDelivery', {
      defaultMessage:
        'Posts the summary with a link to the scorecard in Kibana. Microsoft Teams connectors cannot attach files.',
    });
  }
  if (channel === 'slack') {
    if (connectorTypeId === '.slack2') {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackV2Delivery', {
        defaultMessage: 'Posts the summary and attaches the PDF.',
      });
    }
    if (connectorTypeId) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackLegacyDelivery', {
        defaultMessage:
          'Posts the summary with a link to the scorecard in Kibana. This connector cannot attach the PDF; use a Slack v2 connector to send it.',
      });
    }
  }
  return undefined;
};

/** Whether a Slack connector posts to a channel the report names, rather than the one of its webhook. */
export const slackConnectorTakesChannel = (connectorTypeId: string | undefined): boolean =>
  connectorTypeId !== undefined && connectorTypeId !== '.slack';

/** The Slack channel to post to, which only the connectors that are not a webhook take. */
export function SlackChannelField({
  connectorTypeId,
  value,
  onChange,
  error,
}: {
  connectorTypeId: SlackConnectorTypeId | string;
  value: string;
  onChange: (channel: string) => void;
  error?: string;
}) {
  if (!slackConnectorTakesChannel(connectorTypeId)) {
    return (
      <EuiText
        size="s"
        color="subdued"
        data-test-subj="digitalExperienceScheduleReportSlackWebhook"
      >
        <p>
          {i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackWebhookChannel', {
            defaultMessage: 'This connector posts to the Slack channel its webhook belongs to.',
          })}
        </p>
      </EuiText>
    );
  }
  const isV2 = connectorTypeId === '.slack2';
  return (
    <EuiFormRow
      label={i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannelLabel', {
        defaultMessage: 'Slack channel',
      })}
      helpText={
        isV2
          ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannelIdHelp', {
              defaultMessage:
                'The ID of the channel, like C0123456789, from its details in Slack. The Slack app must be in the channel.',
            })
          : i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannelNameHelp', {
              defaultMessage:
                'The ID of the channel, like C0123456789, or its name, like #web-performance.',
            })
      }
      isInvalid={Boolean(error)}
      error={error}
      fullWidth
    >
      <EuiFieldText
        fullWidth
        value={value}
        maxLength={MAX_SLACK_CHANNEL_LENGTH}
        placeholder={isV2 ? 'C0123456789' : '#web-performance'}
        isInvalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value)}
        data-test-subj="digitalExperienceScheduleReportSlackChannel"
      />
    </EuiFormRow>
  );
}
