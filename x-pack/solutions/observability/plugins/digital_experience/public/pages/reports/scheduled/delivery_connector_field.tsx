/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFormRow, EuiLink, EuiSelect } from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnWarningCallout } from '@kbn/ui-callout';
import type {
  DeliveryChannelConnectors,
  DeliveryConnectorOption,
  ReportDeliveryChannel,
} from '../../../../common/types/scheduled_reports';
import { DIGITAL_EXPERIENCE_EBT_ACTIONS, REPORTS_EBT_ELEMENTS } from '../../../ebt_constants';
import { useKibanaServices } from '../../../hooks/use_kibana_services';

/** What the flyout says about a channel, which differs by the name of the channel only. */
const CHANNEL_TEXT: Record<
  ReportDeliveryChannel,
  {
    label: string;
    placeholder: string;
    required: string;
    missing: string;
    disabledTitle: string;
    disabledBody: string;
    noneTitle: string;
    noneBody: string;
  }
> = {
  email: {
    label: i18n.translate('xpack.digitalExperience.reports.scheduleForm.connectorLabel', {
      defaultMessage: 'Email connector',
    }),
    placeholder: i18n.translate('xpack.digitalExperience.reports.scheduleForm.selectConnector', {
      defaultMessage: 'Select an email connector',
    }),
    required: i18n.translate('xpack.digitalExperience.reports.scheduleForm.connectorRequired', {
      defaultMessage: 'Select an email connector.',
    }),
    missing: i18n.translate('xpack.digitalExperience.reports.scheduleForm.connectorMissing', {
      defaultMessage:
        'The previously selected email connector is no longer available. Choose another connector.',
    }),
    disabledTitle: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.emailDisabledTitle',
      { defaultMessage: 'Email connectors are disabled' }
    ),
    disabledBody: i18n.translate('xpack.digitalExperience.reports.scheduleForm.emailDisabledBody', {
      defaultMessage:
        'The Email connector type is disabled in Kibana configuration. Contact an administrator to enable it.',
    }),
    noneTitle: i18n.translate('xpack.digitalExperience.reports.scheduleForm.noConnectorsTitle', {
      defaultMessage: 'No email connectors configured',
    }),
    noneBody: i18n.translate('xpack.digitalExperience.reports.scheduleForm.noConnectorsBody', {
      defaultMessage: 'Create an Email connector in Stack Management to deliver scheduled reports.',
    }),
  },
  slack: {
    label: i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackConnectorLabel', {
      defaultMessage: 'Slack connector',
    }),
    placeholder: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.selectSlackConnector',
      {
        defaultMessage: 'Select a Slack connector',
      }
    ),
    required: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.slackConnectorRequired',
      {
        defaultMessage: 'Select a Slack connector.',
      }
    ),
    missing: i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackConnectorMissing', {
      defaultMessage:
        'The previously selected Slack connector is no longer available. Choose another connector.',
    }),
    disabledTitle: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.slackDisabledTitle',
      { defaultMessage: 'Slack connectors are disabled' }
    ),
    disabledBody: i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackDisabledBody', {
      defaultMessage:
        'The Slack connector types are disabled in Kibana configuration. Contact an administrator to enable them.',
    }),
    noneTitle: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.noSlackConnectorsTitle',
      {
        defaultMessage: 'No Slack connectors configured',
      }
    ),
    noneBody: i18n.translate('xpack.digitalExperience.reports.scheduleForm.noSlackConnectorsBody', {
      defaultMessage: 'Create a Slack connector in Stack Management to deliver scheduled reports.',
    }),
  },
  teams: {
    label: i18n.translate('xpack.digitalExperience.reports.scheduleForm.teamsConnectorLabel', {
      defaultMessage: 'Microsoft Teams connector',
    }),
    placeholder: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.selectTeamsConnector',
      {
        defaultMessage: 'Select a Microsoft Teams connector',
      }
    ),
    required: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.teamsConnectorRequired',
      {
        defaultMessage: 'Select a Microsoft Teams connector.',
      }
    ),
    missing: i18n.translate('xpack.digitalExperience.reports.scheduleForm.teamsConnectorMissing', {
      defaultMessage:
        'The previously selected Microsoft Teams connector is no longer available. Choose another connector.',
    }),
    disabledTitle: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.teamsDisabledTitle',
      { defaultMessage: 'Microsoft Teams connectors are disabled' }
    ),
    disabledBody: i18n.translate('xpack.digitalExperience.reports.scheduleForm.teamsDisabledBody', {
      defaultMessage:
        'The Microsoft Teams connector type is disabled in Kibana configuration. Contact an administrator to enable it.',
    }),
    noneTitle: i18n.translate(
      'xpack.digitalExperience.reports.scheduleForm.noTeamsConnectorsTitle',
      {
        defaultMessage: 'No Microsoft Teams connectors configured',
      }
    ),
    noneBody: i18n.translate('xpack.digitalExperience.reports.scheduleForm.noTeamsConnectorsBody', {
      defaultMessage:
        'Create a Microsoft Teams connector in Stack Management to deliver scheduled reports.',
    }),
  },
};

/** The test subjects of the email channel are the ones the form had before it had more channels. */
const TEST_SUBJECTS: Record<
  ReportDeliveryChannel,
  { select: string; disabled: string; none: string; link: string; refresh: string }
> = {
  email: {
    select: 'digitalExperienceScheduleReportConnector',
    disabled: 'digitalExperienceScheduleReportEmailDisabled',
    none: 'digitalExperienceScheduleReportNoConnectors',
    link: 'digitalExperienceScheduleReportFlyoutOpenConnectorsLink',
    refresh: 'digitalExperienceScheduleReportFlyoutRefreshConnectorsButton',
  },
  slack: {
    select: 'digitalExperienceScheduleReportSlackConnector',
    disabled: 'digitalExperienceScheduleReportSlackDisabled',
    none: 'digitalExperienceScheduleReportNoSlackConnectors',
    link: 'digitalExperienceScheduleReportFlyoutOpenSlackConnectorsLink',
    refresh: 'digitalExperienceScheduleReportFlyoutRefreshSlackConnectorsButton',
  },
  teams: {
    select: 'digitalExperienceScheduleReportTeamsConnector',
    disabled: 'digitalExperienceScheduleReportTeamsDisabled',
    none: 'digitalExperienceScheduleReportNoTeamsConnectors',
    link: 'digitalExperienceScheduleReportFlyoutOpenTeamsConnectorsLink',
    refresh: 'digitalExperienceScheduleReportFlyoutRefreshTeamsConnectorsButton',
  },
};

/** What each connector type is called where the user picks one, as Slack has three that differ. */
const CONNECTOR_TYPE_LABELS: Record<string, string> = {
  '.slack2': i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackV2Type', {
    defaultMessage: 'Slack v2',
  }),
  '.slack_api': i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackApiType', {
    defaultMessage: 'Slack API',
  }),
  '.slack': i18n.translate('xpack.digitalExperience.reports.scheduleForm.slackWebhookType', {
    defaultMessage: 'Slack webhook',
  }),
};

const describeConnector = (
  channel: ReportDeliveryChannel,
  { name, isDeprecated, connectorTypeId }: DeliveryConnectorOption
): string => {
  const details = [
    ...(channel === 'slack' && CONNECTOR_TYPE_LABELS[connectorTypeId]
      ? [CONNECTOR_TYPE_LABELS[connectorTypeId]]
      : []),
    ...(isDeprecated
      ? [
          i18n.translate('xpack.digitalExperience.reports.scheduleForm.deprecatedConnector', {
            defaultMessage: 'deprecated',
          }),
        ]
      : []),
  ];
  return details.length > 0 ? `${name} (${details.join(', ')})` : name;
};

export interface DeliveryConnectorFieldProps {
  channel: ReportDeliveryChannel;
  connectors: DeliveryChannelConnectors;
  isLoading: boolean;
  /** The ID of the selected connector, or empty when none is. */
  value: string;
  onChange: (connectorId: string) => void;
  /** Whether the user tried to save, which is when a missing choice is called out. */
  submitted: boolean;
  onRefresh: () => void;
  /** What the selected connector does with the report, like whether it attaches the PDF. */
  helpText?: string;
}

/** The connector of a delivery channel to pick, or what to do when there is none to pick. */
export function DeliveryConnectorField({
  channel,
  connectors: { enabled, connectors },
  isLoading,
  value,
  onChange,
  submitted,
  onRefresh,
  helpText,
}: DeliveryConnectorFieldProps) {
  const { application } = useKibanaServices();
  const text = CHANNEL_TEXT[channel];
  const subjects = TEST_SUBJECTS[channel];

  const sortedConnectors = useMemo(
    () =>
      [...connectors].sort(
        (a, b) => Number(Boolean(a.isDeprecated)) - Number(Boolean(b.isDeprecated))
      ),
    [connectors]
  );
  const connectorExists = sortedConnectors.some(({ id }) => id === value);
  const missingSavedConnector = !isLoading && Boolean(value) && !connectorExists;

  const options = useMemo(() => {
    const connectorOptions = sortedConnectors.map((connector) => ({
      value: connector.id,
      text: describeConnector(channel, connector),
    }));
    return !value || missingSavedConnector
      ? [{ value: '', text: text.placeholder }, ...connectorOptions]
      : connectorOptions;
  }, [channel, sortedConnectors, value, missingSavedConnector, text.placeholder]);

  const error = missingSavedConnector
    ? text.missing
    : submitted && !connectorExists
      ? text.required
      : undefined;

  if (!isLoading && !enabled) {
    return (
      <KbnWarningCallout
        announceOnMount
        title={text.disabledTitle}
        data-test-subj={subjects.disabled}
        text={<p>{text.disabledBody}</p>}
      />
    );
  }

  if (!isLoading && connectors.length === 0) {
    return (
      <KbnWarningCallout
        announceOnMount
        title={text.noneTitle}
        data-test-subj={subjects.none}
        text={
          <p>
            {text.noneBody}{' '}
            <EuiLink
              data-test-subj={subjects.link}
              {...getEbtProps({
                action: DIGITAL_EXPERIENCE_EBT_ACTIONS.OPEN_CONNECTORS,
                element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_CONNECTORS_OPEN,
              })}
              href={application.getUrlForApp('management', {
                path: '/insightsAndAlerting/triggersActionsConnectors',
              })}
              external
            >
              {i18n.translate('xpack.digitalExperience.reports.scheduleForm.openConnectorsLink', {
                defaultMessage: 'Open Connectors',
              })}
            </EuiLink>
          </p>
        }
        actionProps={{
          primary: {
            'data-test-subj': subjects.refresh,
            ...getEbtProps({
              action: DIGITAL_EXPERIENCE_EBT_ACTIONS.RETRY_LOAD,
              element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_CONNECTORS_REFRESH,
            }),
            onClick: onRefresh,
            children: i18n.translate(
              'xpack.digitalExperience.reports.scheduleForm.refreshConnectors',
              { defaultMessage: 'Refresh connectors' }
            ),
          },
        }}
      />
    );
  }

  return (
    <EuiFormRow
      label={text.label}
      helpText={connectorExists ? helpText : undefined}
      isInvalid={Boolean(error)}
      error={error}
      fullWidth
    >
      <EuiSelect
        fullWidth
        isLoading={isLoading}
        disabled={isLoading}
        options={options}
        value={connectorExists ? value : ''}
        isInvalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value)}
        data-test-subj={subjects.select}
      />
    </EuiFormRow>
  );
}

/** Whether a channel can be saved: its connector type is enabled and the space has a connector. */
export const isChannelUsable = ({ enabled, connectors }: DeliveryChannelConnectors): boolean =>
  enabled && connectors.length > 0;
