/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonGroup, EuiFieldText, EuiFormRow, EuiSelect, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  MAX_SLACK_CHANNEL_LENGTH,
  REPORT_DELIVERY_CHANNELS,
  SLACK_V2_CONNECTOR_TYPE_ID,
  SLACK_WEBHOOK_CONNECTOR_TYPE_ID,
  findAllowedSlackChannel,
  getAllowedSlackChannelLabel,
  getAllowedSlackChannelValue,
  type DeliveryConnectorOption,
  type ReportDeliveryChannel,
  type SlackAllowedChannel,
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

type SlackConnectorInfo = Pick<DeliveryConnectorOption, 'connectorTypeId' | 'canAttachFiles'>;

/** Whether a Slack connector uploads the PDF: the legacy connectors and the Elastic Slack app do not. */
export const slackConnectorAttachesPdf = (connector?: SlackConnectorInfo): boolean =>
  connector?.connectorTypeId === SLACK_V2_CONNECTOR_TYPE_ID && connector.canAttachFiles !== false;

/** What the connector of a channel does with the report, so the user knows whether the PDF arrives. */
export const describeChannelDelivery = (
  channel: ReportDeliveryChannel,
  connector?: SlackConnectorInfo
): string | undefined => {
  if (channel === 'teams') {
    return i18n.translate('xpack.digitalExperience.reports.scheduleForm.teamsDelivery', {
      defaultMessage:
        'Posts the summary with a link to the scorecard in Kibana. Microsoft Teams connectors cannot attach files.',
    });
  }
  if (channel === 'slack') {
    if (slackConnectorAttachesPdf(connector)) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackV2Delivery', {
        defaultMessage: 'Posts the summary and attaches the PDF.',
      });
    }
    if (connector?.connectorTypeId === SLACK_V2_CONNECTOR_TYPE_ID) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackAppDelivery', {
        defaultMessage:
          'Posts the summary with a link to the scorecard in Kibana. A connector that uses the Elastic Slack app cannot attach the PDF; use a Slack v2 connector with its own token to send it.',
      });
    }
    if (connector) {
      return i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackLegacyDelivery', {
        defaultMessage:
          'Posts the summary with a link to the scorecard in Kibana. This connector cannot attach the PDF; use a Slack v2 connector to send it.',
      });
    }
  }
  return undefined;
};

const SLACK_CHANNEL_LABEL = i18n.translate(
  'xpack.digitalExperience.reports.scheduleForm.slackChannelLabel',
  { defaultMessage: 'Slack channel' }
);

/** Whether a Slack connector posts to a channel the report names, rather than the one of its webhook. */
export const slackConnectorTakesChannel = (connectorTypeId: string | undefined): boolean =>
  connectorTypeId !== undefined && connectorTypeId !== SLACK_WEBHOOK_CONNECTOR_TYPE_ID;

/**
 * The Slack channel to post to, which only the connectors that are not a webhook take. A connector
 * with an allowed list posts to those channels only, so they are what the user picks from.
 */
export function SlackChannelField({
  connectorTypeId,
  attachesPdf,
  allowedChannels,
  value,
  onChange,
  error,
}: {
  connectorTypeId: SlackConnectorTypeId | string;
  /** Whether the connector uploads the PDF, which needs the ID of the channel. */
  attachesPdf: boolean;
  /** The channels the connector is restricted to, which are offered in place of a text field. */
  allowedChannels?: readonly SlackAllowedChannel[];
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
  const postsToAppChannel = connectorTypeId === SLACK_V2_CONNECTOR_TYPE_ID && !attachesPdf;
  if (allowedChannels && allowedChannels.length > 0) {
    // A saved channel that names an allowed one another way, like its name where the list has its ID,
    // shows as that one.
    const selected = findAllowedSlackChannel(value.trim(), allowedChannels);
    return (
      <EuiFormRow
        label={SLACK_CHANNEL_LABEL}
        // The error says the same, so it takes the place of the help.
        helpText={
          error
            ? undefined
            : i18n.translate(
                'xpack.digitalExperience.reports.scheduleForm.slackAllowedChannelsHelp',
                {
                  defaultMessage: 'The channels this connector is allowed to post to.',
                }
              )
        }
        isInvalid={Boolean(error)}
        error={error}
        fullWidth
      >
        <EuiSelect
          fullWidth
          options={[
            {
              value: '',
              text: i18n.translate(
                'xpack.digitalExperience.reports.scheduleForm.selectSlackChannel',
                { defaultMessage: 'Select a channel' }
              ),
            },
            ...allowedChannels.map((channel) => ({
              value: getAllowedSlackChannelValue(channel),
              text: getAllowedSlackChannelLabel(channel),
            })),
          ]}
          value={selected ? getAllowedSlackChannelValue(selected) : ''}
          isInvalid={Boolean(error)}
          onChange={(event) => onChange(event.target.value)}
          data-test-subj="digitalExperienceScheduleReportSlackChannel"
        />
      </EuiFormRow>
    );
  }
  return (
    <EuiFormRow
      label={SLACK_CHANNEL_LABEL}
      helpText={
        attachesPdf
          ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackChannelIdHelp', {
              defaultMessage:
                'The ID of the channel, like C0123456789, from its details in Slack. The Slack app must be in the channel.',
            })
          : postsToAppChannel
            ? i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackAppChannelHelp', {
                defaultMessage:
                  'The ID or the name of a channel connected to the Elastic Slack app, like #web-performance.',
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
        placeholder={attachesPdf ? 'C0123456789' : '#web-performance'}
        isInvalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value)}
        data-test-subj="digitalExperienceScheduleReportSlackChannel"
      />
    </EuiFormRow>
  );
}
