/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { DEFAULT_TRIAGE_AUTOMATION_ID } from '@kbn/nightshift-investigations-plugin/common';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { AddConnectorFlyout } from '../../../components/entities/sandbox_connector/add_connector_flyout';
import {
  ConnectorTypeRow,
  getCreateConnectorDisabledReason,
} from '../../../components/entities/sandbox_connector/connector_type_row';
import { getSourceCardItem } from '../../../components/entities/sandbox_connector/source_card_item';
import { useAddConnectorFlyout } from '../../../components/entities/sandbox_connector/use_add_connector_flyout';
import { ToolRow, ToolRowList, ToolRowListItem } from '../../../components/ui/tool_row';
import { useAllRelayAppBindings } from '../../../data/relay_apps/use_relay_app_bindings';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import { useKibana } from '../../../hooks/use_kibana';
import { ConnectSlackChannelButton } from '../../automations/connections/connect_slack_channel_button';
import type { ConnectionState } from '../../automations/connections/types';
import { findGithubGroup } from '../../automations/connections/use_automation_connections';
import { CreateAutomationFlyout } from '../../automations/flyouts/create_flyout/create_automation_flyout';
import { getAutomationTemplate } from '../../automations/templates/automation_templates';
import {
  getDefaultChannels,
  withDefaultChannels,
} from '../../automations/templates/use_add_template_automation';
import { unavailableDetail } from './setup_checklist_model';

const SLACK_AUTOMATION_TEMPLATE_ID = 'triage-alerts';

const labels = {
  connected: i18n.translate('xpack.nightshift.homepageV2.setup.tools.connected', {
    defaultMessage: 'Connected',
  }),
  browseAll: i18n.translate('xpack.nightshift.homepageV2.setup.tools.browseAll', {
    defaultMessage: 'Browse all connectors',
  }),
  githubName: i18n.translate('xpack.nightshift.homepageV2.setup.tools.github.name', {
    defaultMessage: 'GitHub',
  }),
  githubPurpose: i18n.translate('xpack.nightshift.homepageV2.setup.tools.github.purpose', {
    defaultMessage: 'Lets nightshift read PRs, releases and commits',
  }),
  slackName: i18n.translate('xpack.nightshift.homepageV2.setup.tools.slack.name', {
    defaultMessage: 'Slack',
  }),
  slackPurpose: i18n.translate('xpack.nightshift.homepageV2.setup.tools.slack.purpose', {
    defaultMessage: 'Lets nightshift post what it finds in a channel',
  }),
  slackAutomation: i18n.translate('xpack.nightshift.homepageV2.setup.tools.slack.automation', {
    defaultMessage: 'Post investigation results to a channel',
  }),
  slackAutomationReady: i18n.translate(
    'xpack.nightshift.homepageV2.setup.tools.slack.automationReady',
    { defaultMessage: 'Posting to Slack' }
  ),
  postTriageToSlack: i18n.translate('xpack.nightshift.homepageV2.setup.tools.slack.postTriage', {
    defaultMessage: 'Post triage to Slack',
  }),
  createSlackAutomation: i18n.translate(
    'xpack.nightshift.homepageV2.setup.checklist.createSlackAutomation',
    { defaultMessage: 'Create automation' }
  ),
};

const ConnectedBadge = () => (
  <EuiBadge color="success" iconType="check">
    {labels.connected}
  </EuiBadge>
);

/** GitHub: enable a connector the space already has, or create one. */
const GithubRow = () => {
  const { application, triggersActionsUi } = useKibana().services;
  const { groups, agent, isLoading } = useConnectorsByType();
  const { assignedIds, assign, unassign, canEditAgent, updatingId } = agent;
  const group = findGithubGroup(groups);
  const connectorCount = group?.connectors.length ?? 0;
  const enabledCount = group?.assignedCount ?? 0;

  // Open while there is a choice to make: connectors exist and Nightshift uses none of them yet.
  const [isOpen, setIsOpen] = useState(false);
  const hasChoice = connectorCount > 0 && enabledCount === 0;
  useEffect(() => {
    if (hasChoice) setIsOpen(true);
  }, [hasChoice]);

  // A connector created here is enabled without a toast, so the row opens to show it.
  const { openAdd, addFlyout, isAvailable } = useAddConnectorFlyout({
    onCreated: useCallback(() => setIsOpen(true), []),
  });

  if (!group || !triggersActionsUi || !isAvailable) {
    return (
      <ToolRow
        iconType="logoGithub"
        name={labels.githubName}
        detail={isLoading ? labels.githubPurpose : unavailableDetail.github}
        isOpen={false}
        onToggleOpen={setIsOpen}
        data-test-subj="nightshiftSetupTool-github"
      />
    );
  }

  const detail =
    connectorCount === 0
      ? labels.githubPurpose
      : enabledCount > 0
        ? i18n.translate('xpack.nightshift.homepageV2.setup.tools.github.enabled', {
            defaultMessage:
              '{enabled} of {count, plural, one {# connector} other {# connectors}} enabled for nightshift',
            values: { enabled: enabledCount, count: connectorCount },
          })
        : i18n.translate('xpack.nightshift.homepageV2.setup.tools.github.readyToEnable', {
            defaultMessage:
              '{count, plural, one {# connector} other {# connectors}} ready to enable',
            values: { count: connectorCount },
          });

  return (
    <>
      <ConnectorTypeRow
        group={group}
        item={getSourceCardItem({
          actionType: group.actionType,
          actionTypeRegistry: triggersActionsUi.actionTypeRegistry,
        })}
        createDisabledReason={getCreateConnectorDisabledReason({
          actionType: group.actionType,
          canCreate: application.capabilities.actions?.save === true && canEditAgent,
        })}
        onCreate={() => openAdd(group.actionType)}
        isOpen={isOpen}
        onToggleOpen={setIsOpen}
        assignedIds={assignedIds}
        isSearching={false}
        canToggle={canEditAgent}
        updatingId={updatingId}
        onToggle={(connector, enable) => (enable ? assign(connector) : unassign(connector))}
        ebtElement={NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP}
        detail={detail}
        badge={enabledCount > 0 ? <ConnectedBadge /> : undefined}
      />
      {addFlyout}
    </>
  );
};

/**
 * Slack: connect the workspace, then make an automation post to a channel. The alert triage
 * automation that the setup creates shows its results in Kibana only, so the row opens it to add
 * the channel. Without it, the row offers a new triage automation that posts to a channel.
 */
const SlackRow = ({
  slack,
  hasSlackAutomation,
  canPostTriageToSlack,
  canConfigure,
}: {
  slack: ConnectionState;
  hasSlackAutomation: boolean;
  canPostTriageToSlack: boolean;
  canConfigure: boolean;
}) => {
  const { application } = useKibana().services;
  const isConnected = slack.status === 'connected';
  const isUnavailable = slack.status === 'unavailable';
  const { bindings } = useAllRelayAppBindings({ enabled: isConnected });
  const [isOpen, setIsOpen] = useState(false);
  const [isFlyoutOpen, setIsFlyoutOpen] = useState(false);

  // Open once the workspace is connected, since the automation is the next thing to do.
  useEffect(() => {
    if (isConnected) setIsOpen(true);
  }, [isConnected]);

  const template = getAutomationTemplate(SLACK_AUTOMATION_TEMPLATE_ID);
  const automationValues = useMemo(
    () =>
      template
        ? withDefaultChannels(
            { ...template.toFormValues(), slackAction: { target: 'channel', destination: '' } },
            getDefaultChannels(bindings)
          )
        : undefined,
    [template, bindings]
  );

  return (
    <>
      <ToolRow
        iconType="logoSlack"
        name={labels.slackName}
        detail={isUnavailable ? unavailableDetail.slack : (slack.detail ?? labels.slackPurpose)}
        badge={isConnected && hasSlackAutomation ? <ConnectedBadge /> : undefined}
        action={isConnected || isUnavailable ? undefined : <ConnectSlackChannelButton />}
        isOpen={isOpen}
        onToggleOpen={setIsOpen}
        data-test-subj="nightshiftSetupTool-slack"
        toggleTestSubj="nightshiftSetupTool-slack-toggle"
      >
        {isConnected && automationValues && (
          <ToolRowList>
            <ToolRowListItem
              label={labels.slackAutomation}
              action={
                hasSlackAutomation ? (
                  <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
                    <EuiFlexItem grow={false}>
                      <EuiIcon type="check" color="success" aria-hidden={true} />
                    </EuiFlexItem>
                    <EuiFlexItem grow={false}>
                      <EuiText size="s" color="success">
                        {labels.slackAutomationReady}
                      </EuiText>
                    </EuiFlexItem>
                  </EuiFlexGroup>
                ) : canPostTriageToSlack ? (
                  <EuiButtonEmpty
                    size="s"
                    iconType="bell"
                    isDisabled={!canConfigure}
                    href={application.getUrlForApp(NIGHTSHIFT_APP_ID, {
                      path: `/automations/${DEFAULT_TRIAGE_AUTOMATION_ID}`,
                    })}
                    data-test-subj="nightshiftSetupPostTriageToSlack"
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.EDIT_AUTOMATION,
                      element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
                    })}
                  >
                    {labels.postTriageToSlack}
                  </EuiButtonEmpty>
                ) : (
                  <EuiButtonEmpty
                    size="s"
                    iconType="bell"
                    isDisabled={!canConfigure}
                    onClick={() => setIsFlyoutOpen(true)}
                    data-test-subj="nightshiftSetupCreateSlackAutomation"
                    {...getEbtProps({
                      action: NIGHTSHIFT_EBT_ACTIONS.CREATE_SETUP_SLACK_AUTOMATION,
                      element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
                    })}
                  >
                    {labels.createSlackAutomation}
                  </EuiButtonEmpty>
                )
              }
              data-test-subj="nightshiftSetupTool-slackAutomation"
            />
          </ToolRowList>
        )}
      </ToolRow>
      {isFlyoutOpen && template && automationValues && (
        <CreateAutomationFlyout
          onClose={() => setIsFlyoutOpen(false)}
          onCreated={() => setIsFlyoutOpen(false)}
          initialValues={automationValues}
          template={{ title: template.title, requirements: template.requirements }}
        />
      )}
    </>
  );
};

/** The tools left for the user after the automatic setup: GitHub, Slack and every other connector. */
export const SetupTools = ({
  slack,
  hasSlackAutomation,
  canPostTriageToSlack,
  canConfigure,
}: {
  slack: ConnectionState;
  hasSlackAutomation: boolean;
  canPostTriageToSlack: boolean;
  canConfigure: boolean;
}): React.ReactElement => {
  const [isBrowsing, setIsBrowsing] = useState(false);

  return (
    <EuiFlexGroup direction="column" gutterSize="s">
      <EuiFlexItem grow={false}>
        <GithubRow />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <SlackRow
          slack={slack}
          hasSlackAutomation={hasSlackAutomation}
          canPostTriageToSlack={canPostTriageToSlack}
          canConfigure={canConfigure}
        />
      </EuiFlexItem>
      <EuiFlexItem grow={false}>
        <EuiText size="xs">
          <EuiLink
            onClick={() => setIsBrowsing(true)}
            data-test-subj="nightshiftSetupBrowseConnectors"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.OPEN_ADD_CONNECTOR,
              element: NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP,
            })}
          >
            {labels.browseAll}
          </EuiLink>
        </EuiText>
      </EuiFlexItem>
      {isBrowsing && (
        <AddConnectorFlyout
          onClose={() => setIsBrowsing(false)}
          ebtElement={NIGHTSHIFT_EBT_ELEMENTS.HOMEPAGE_V2_SETUP}
        />
      )}
    </EuiFlexGroup>
  );
};
