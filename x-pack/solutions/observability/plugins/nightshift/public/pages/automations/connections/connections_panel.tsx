/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiLoadingSpinner,
  EuiNotificationBadge,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
  useEuiTheme,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { ConnectGithubButton } from './connect_github_button';
import { ConnectSlackChannelButton } from './connect_slack_channel_button';
import { ManageConnectionFlyout } from './manage_connection_flyout';
import { DIMMED_OPACITY, getRequirementName, REQUIREMENT_ICON } from './requirement_meta';
import type { AutomationRequirement, ConnectionState } from './types';
import { useAutomationConnections } from './use_automation_connections';

interface Step {
  readonly text: string;
  readonly isDone: boolean;
}

const getSteps = ({ id, status }: ConnectionState): Step[] =>
  id === 'slack'
    ? [
        {
          text: i18n.translate('xpack.nightshift.automations.connections.slackStepWorkspace', {
            defaultMessage: 'Connect your Slack workspace',
          }),
          isDone: status === 'needsChannels',
        },
        {
          text: i18n.translate('xpack.nightshift.automations.connections.slackStepChannel', {
            defaultMessage: 'Invite @Elastic to a channel and connect it',
          }),
          isDone: false,
        },
      ]
    : [
        {
          text: i18n.translate('xpack.nightshift.automations.connections.githubStepConnector', {
            defaultMessage: 'Add a GitHub connector with a token',
          }),
          isDone: false,
        },
        {
          text: i18n.translate('xpack.nightshift.automations.connections.githubStepUse', {
            defaultMessage: 'Nightshift uses it to read PRs, releases and commits',
          }),
          isDone: false,
        },
      ];

const StepList = ({ steps }: { steps: readonly Step[] }): React.ReactElement => (
  <EuiFlexGroup direction="column" gutterSize="xs">
    {steps.map(({ text, isDone }, index) => (
      <EuiFlexItem key={text} grow={false}>
        <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
          <EuiFlexItem grow={false}>
            {isDone ? (
              <EuiIcon type="checkCircleFill" color="success" aria-hidden={true} />
            ) : (
              <EuiNotificationBadge color="subdued" aria-hidden={true}>
                {index + 1}
              </EuiNotificationBadge>
            )}
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs" color={isDone ? 'subdued' : 'default'}>
              {text}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlexItem>
    ))}
  </EuiFlexGroup>
);

interface IntegrationRowProps {
  state: ConnectionState;
  isHighlighted: boolean;
}

const IntegrationRow = ({ state, isHighlighted }: IntegrationRowProps): React.ReactElement => {
  const { euiTheme } = useEuiTheme();
  const [isManaging, setIsManaging] = useState(false);
  const { id, status, detail } = state;
  const name = getRequirementName(id);
  const isConnected = status === 'connected';
  const isUnavailable = status === 'unavailable';

  const rowStyles = css`
    border-color: ${isHighlighted ? euiTheme.colors.primary : euiTheme.colors.lightShade};
    opacity: ${isUnavailable ? DIMMED_OPACITY : 1};
  `;

  const statusLine = isUnavailable
    ? i18n.translate('xpack.nightshift.automations.connections.unavailable', {
        defaultMessage: 'Not available on this deployment',
      })
    : isConnected
      ? i18n.translate('xpack.nightshift.automations.connections.allSet', {
          defaultMessage: 'All set. {detail}',
          values: { detail: detail ?? '' },
        })
      : detail;

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      paddingSize="m"
      css={rowStyles}
      data-test-subj={`nightshiftAutomationConnection-${id}`}
    >
      <EuiFlexGroup gutterSize="m" alignItems="center" responsive={false}>
        <EuiFlexItem grow={false}>
          <EuiIcon type={REQUIREMENT_ICON[id]} size="l" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiTitle size="xxs">
            <h4>{name}</h4>
          </EuiTitle>
          {statusLine && (
            <EuiText size="xs" color="subdued">
              {statusLine}
            </EuiText>
          )}
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          {status === 'loading' ? (
            <EuiLoadingSpinner size="m" />
          ) : isConnected ? (
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
              <EuiFlexItem grow={false}>
                <EuiLink
                  data-test-subj="nightshiftIntegrationRowManageLink"
                  onClick={() => setIsManaging(true)}
                  {...getEbtProps({
                    action: NIGHTSHIFT_EBT_ACTIONS.MANAGE_CONNECTORS,
                    element: NIGHTSHIFT_EBT_ELEMENTS.AUTOMATIONS_LIST,
                  })}
                >
                  {i18n.translate('xpack.nightshift.automations.connections.manage', {
                    defaultMessage: 'Manage',
                  })}
                </EuiLink>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiIcon type="checkCircleFill" color="success" aria-hidden={true} />
              </EuiFlexItem>
            </EuiFlexGroup>
          ) : null}
        </EuiFlexItem>
      </EuiFlexGroup>
      {!isConnected && !isUnavailable && status !== 'loading' && (
        <>
          <EuiSpacer size="s" />
          <StepList steps={getSteps(state)} />
          <EuiSpacer size="s" />
          {id === 'slack' ? <ConnectSlackChannelButton /> : <ConnectGithubButton fill />}
        </>
      )}
      {isManaging && <ManageConnectionFlyout id={id} onClose={() => setIsManaging(false)} />}
    </EuiPanel>
  );
};

export const ConnectionsPanel = ({
  highlight = [],
  direction = 'column',
}: {
  highlight?: readonly AutomationRequirement[];
  direction?: 'column' | 'row';
}): React.ReactElement | null => {
  const connections = useAutomationConnections();
  const states = [connections.slack, connections.github];

  return (
    <EuiPanel
      hasBorder
      hasShadow={false}
      color="subdued"
      paddingSize="l"
      borderRadius="m"
      data-test-subj="nightshiftAutomationConnectionsPanel"
    >
      <EuiTitle size="xs">
        <h3>
          {i18n.translate('xpack.nightshift.automations.connections.panelTitle', {
            defaultMessage: 'Connect your tools',
          })}
        </h3>
      </EuiTitle>
      <EuiText size="s" color="subdued">
        {i18n.translate('xpack.nightshift.automations.connections.panelDescription', {
          defaultMessage: 'Templates light up when their tools are connected.',
        })}
      </EuiText>
      <EuiSpacer size="m" />
      <EuiFlexGroup direction={direction} gutterSize="m">
        {states.map((state) => (
          <EuiFlexItem key={state.id} grow={direction === 'row'}>
            <IntegrationRow state={state} isHighlighted={highlight.includes(state.id)} />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    </EuiPanel>
  );
};
