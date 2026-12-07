/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo, useState } from 'react';
import {
  EuiButton,
  EuiFlexGroup,
  EuiFormRow,
  EuiIcon,
  EuiLink,
  EuiSuperSelect,
  EuiTextColor,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import type { ActionConnector } from '@kbn/triggers-actions-ui-plugin/public';
import { KbnWarningCallout } from '@kbn/ui-callout';
import {
  EMAIL_CONNECTOR_TYPE_ID,
  SLACK_API_CONNECTOR_TYPE_ID,
  SLACK_V2_CONNECTOR_TYPE_ID,
  SLACK_WEBHOOK_CONNECTOR_TYPE_ID,
  TEAMS_CONNECTOR_TYPE_ID,
  type DeliveryChannelConnectors,
  type DeliveryConnectorOption,
  type ReportDeliveryChannel,
} from '../../../../common/types/scheduled_reports';
import { canCreateConnectors } from '../../../capabilities';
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
      defaultMessage: 'Create an Email connector to deliver scheduled reports.',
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
      defaultMessage: 'Create a Slack connector to deliver scheduled reports.',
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
      defaultMessage: 'Create a Microsoft Teams connector to deliver scheduled reports.',
    }),
  },
};

/** The test subjects of the email channel are the ones the form had before it had more channels. */
const TEST_SUBJECTS: Record<
  ReportDeliveryChannel,
  { select: string; disabled: string; none: string; link: string; refresh: string; create: string }
> = {
  email: {
    select: 'digitalExperienceScheduleReportConnector',
    disabled: 'digitalExperienceScheduleReportEmailDisabled',
    none: 'digitalExperienceScheduleReportNoConnectors',
    link: 'digitalExperienceScheduleReportFlyoutOpenConnectorsLink',
    refresh: 'digitalExperienceScheduleReportFlyoutRefreshConnectorsButton',
    create: 'digitalExperienceScheduleReportCreateConnector',
  },
  slack: {
    select: 'digitalExperienceScheduleReportSlackConnector',
    disabled: 'digitalExperienceScheduleReportSlackDisabled',
    none: 'digitalExperienceScheduleReportNoSlackConnectors',
    link: 'digitalExperienceScheduleReportFlyoutOpenSlackConnectorsLink',
    refresh: 'digitalExperienceScheduleReportFlyoutRefreshSlackConnectorsButton',
    create: 'digitalExperienceScheduleReportCreateSlackConnector',
  },
  teams: {
    select: 'digitalExperienceScheduleReportTeamsConnector',
    disabled: 'digitalExperienceScheduleReportTeamsDisabled',
    none: 'digitalExperienceScheduleReportNoTeamsConnectors',
    link: 'digitalExperienceScheduleReportFlyoutOpenTeamsConnectorsLink',
    refresh: 'digitalExperienceScheduleReportFlyoutRefreshTeamsConnectorsButton',
    create: 'digitalExperienceScheduleReportCreateTeamsConnector',
  },
};

/** What each connector type is called where the user picks one, as Slack has three that differ. */
const CONNECTOR_TYPE_LABELS: Record<string, string> = {
  [SLACK_V2_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.slackV2Type',
    {
      defaultMessage: 'Slack v2',
    }
  ),
  [SLACK_API_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.slackApiType',
    {
      defaultMessage: 'Slack API',
    }
  ),
  [SLACK_WEBHOOK_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.slackWebhookType',
    {
      defaultMessage: 'Slack webhook',
    }
  ),
};

/** The label of the entry that creates a connector of a type, which a Slack type needs to name. */
const CREATE_CONNECTOR_LABELS: Record<string, string> = {
  [EMAIL_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.createEmailConnector',
    {
      defaultMessage: 'Create a new email connector',
    }
  ),
  [SLACK_V2_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.createSlackV2Connector',
    {
      defaultMessage: 'Create a new Slack v2 connector',
    }
  ),
  [SLACK_API_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.createSlackApiConnector',
    { defaultMessage: 'Create a new Slack API connector' }
  ),
  [SLACK_WEBHOOK_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.createSlackWebhookConnector',
    { defaultMessage: 'Create a new Slack webhook connector' }
  ),
  [TEAMS_CONNECTOR_TYPE_ID]: i18n.translate(
    'xpack.digitalExperience.reports.scheduleForm.createTeamsConnector',
    {
      defaultMessage: 'Create a new Microsoft Teams connector',
    }
  ),
};

/** Prefix of the value of an entry that creates a connector, which cannot be the ID of one. */
const CREATE_VALUE_PREFIX = '__create-connector__';

const describeConnector = (
  channel: ReportDeliveryChannel,
  { name, isDeprecated, connectorTypeId, canAttachFiles }: DeliveryConnectorOption
): string => {
  const details = [
    ...(channel === 'slack' && CONNECTOR_TYPE_LABELS[connectorTypeId]
      ? [CONNECTOR_TYPE_LABELS[connectorTypeId]]
      : []),
    ...(channel === 'slack' && canAttachFiles === false
      ? [
          i18n.translate('xpack.digitalExperience.reports.scheduleForm.elasticSlackAppType', {
            defaultMessage: 'Elastic Slack app',
          }),
        ]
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
  /** Called with a connector the user created here, which the form selects. */
  onConnectorCreated: (connector: DeliveryConnectorOption) => void;
  /** What the selected connector does with the report, like whether it attaches the PDF. */
  helpText?: string;
}

/** The connector of a delivery channel to pick, or what to do when there is none to pick. */
export function DeliveryConnectorField({
  channel,
  connectors: { enabled, connectorTypeIds, connectors },
  isLoading,
  value,
  onChange,
  submitted,
  onRefresh,
  onConnectorCreated,
  helpText,
}: DeliveryConnectorFieldProps) {
  const { application, triggersActionsUi } = useKibanaServices();
  const text = CHANNEL_TEXT[channel];
  const subjects = TEST_SUBJECTS[channel];
  const [creatingTypeId, setCreatingTypeId] = useState<string | undefined>();

  // Creating a connector needs the Triggers Actions UI plugin and the privilege to save one;
  // without either the user is sent to Stack Management as before.
  const canCreate = Boolean(triggersActionsUi) && canCreateConnectors(application.capabilities);
  const creatableTypeIds = useMemo(
    () =>
      canCreate
        ? connectorTypeIds.filter((typeId) => CREATE_CONNECTOR_LABELS[typeId] !== undefined)
        : [],
    [canCreate, connectorTypeIds]
  );

  const createConnectorFlyout =
    triggersActionsUi && creatingTypeId
      ? triggersActionsUi.getAddConnectorFlyout({
          initialConnector: { actionTypeId: creatingTypeId },
          onClose: () => setCreatingTypeId(undefined),
          onConnectorCreated: (created: ActionConnector) => {
            setCreatingTypeId(undefined);
            onConnectorCreated({
              id: created.id,
              name: created.name,
              connectorTypeId: created.actionTypeId,
            });
          },
        })
      : null;

  const sortedConnectors = useMemo(
    () =>
      [...connectors].sort(
        (a, b) => Number(Boolean(a.isDeprecated)) - Number(Boolean(b.isDeprecated))
      ),
    [connectors]
  );
  const connectorExists = sortedConnectors.some(({ id }) => id === value);
  const missingSavedConnector = !isLoading && Boolean(value) && !connectorExists;

  // A super select, not a native one: a native select that is closed fires `onChange` on every arrow
  // key in Chrome, so a keyboard user passing the create entries would open the create flyout.
  const options = useMemo(() => {
    const connectorOptions = sortedConnectors.map((connector) => ({
      value: connector.id,
      inputDisplay: describeConnector(channel, connector),
      'data-test-subj': `${subjects.select}-option-${connector.id}`,
    }));
    const createOptions = creatableTypeIds.map((typeId) => ({
      value: `${CREATE_VALUE_PREFIX}${typeId}`,
      inputDisplay: CREATE_CONNECTOR_LABELS[typeId],
      dropdownDisplay: (
        <EuiTextColor color="accent">
          <EuiIcon type="plusCircle" size="s" aria-hidden={true} />
          {' '}
          {CREATE_CONNECTOR_LABELS[typeId]}
        </EuiTextColor>
      ),
      'data-test-subj': `${subjects.select}-create-${typeId}`,
    }));
    return [...connectorOptions, ...createOptions];
  }, [channel, sortedConnectors, creatableTypeIds, subjects.select]);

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
      <>
        <KbnWarningCallout
          announceOnMount
          title={text.noneTitle}
          data-test-subj={subjects.none}
          text={
            <>
              <p>{text.noneBody}</p>
              {creatableTypeIds.length > 0 ? (
                <EuiFlexGroup gutterSize="s" wrap responsive={false}>
                  {creatableTypeIds.map((typeId) => (
                    <EuiButton
                      key={typeId}
                      size="s"
                      iconType="plusCircle"
                      data-test-subj={`${subjects.create}-${typeId}`}
                      {...getEbtProps({
                        action: DIGITAL_EXPERIENCE_EBT_ACTIONS.CREATE_CONNECTOR,
                        element: REPORTS_EBT_ELEMENTS.SCHEDULED_REPORT_CONNECTOR_CREATE,
                      })}
                      onClick={() => setCreatingTypeId(typeId)}
                    >
                      {CREATE_CONNECTOR_LABELS[typeId]}
                    </EuiButton>
                  ))}
                </EuiFlexGroup>
              ) : (
                <p>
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
                    {i18n.translate(
                      'xpack.digitalExperience.reports.scheduleForm.openConnectorsLink',
                      { defaultMessage: 'Open Connectors' }
                    )}
                  </EuiLink>
                </p>
              )}
            </>
          }
          actionProps={
            creatableTypeIds.length > 0
              ? undefined
              : {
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
                }
          }
        />
        {createConnectorFlyout}
      </>
    );
  }

  return (
    <>
      <EuiFormRow
        label={text.label}
        helpText={connectorExists ? helpText : undefined}
        isInvalid={Boolean(error)}
        error={error}
        fullWidth
      >
        <EuiSuperSelect
          fullWidth
          isLoading={isLoading}
          disabled={isLoading}
          options={options}
          valueOfSelected={connectorExists ? value : undefined}
          placeholder={text.placeholder}
          isInvalid={Boolean(error)}
          onChange={(selected) => {
            if (selected.startsWith(CREATE_VALUE_PREFIX)) {
              setCreatingTypeId(selected.slice(CREATE_VALUE_PREFIX.length));
              return;
            }
            onChange(selected);
          }}
          data-test-subj={subjects.select}
        />
      </EuiFormRow>
      {createConnectorFlyout}
    </>
  );
}

/** Whether a channel can be saved: its connector type is enabled and the space has a connector. */
export const isChannelUsable = ({ enabled, connectors }: DeliveryChannelConnectors): boolean =>
  enabled && connectors.length > 0;
