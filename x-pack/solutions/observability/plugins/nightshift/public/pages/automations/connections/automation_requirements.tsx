/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiIcon, EuiText } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ConnectGithubButton } from './connect_github_button';
import { ConnectSlackChannelButton } from './connect_slack_channel_button';
import { getRequirementName, REQUIREMENT_ICON } from './requirement_meta';
import type { AutomationRequirement, ConnectionState } from './types';
import { useAutomationConnections } from './use_automation_connections';

const toMissingText = ({ id, status }: ConnectionState): string => {
  const name = getRequirementName(id);
  switch (status) {
    case 'unavailable':
      return i18n.translate('xpack.nightshift.automations.connections.requirementUnavailable', {
        defaultMessage: '{name} is not available on this deployment',
        values: { name },
      });
    case 'needsChannels':
      return i18n.translate('xpack.nightshift.automations.connections.requirementNoChannels', {
        defaultMessage: '{name} has no connected channels',
        values: { name },
      });
    default:
      return i18n.translate('xpack.nightshift.automations.connections.requirementMissing', {
        defaultMessage: '{name} is not connected',
        values: { name },
      });
  }
};

const RequirementAction = ({ id }: { id: AutomationRequirement }): React.ReactElement | null =>
  id === 'slack' ? <ConnectSlackChannelButton size="xs" /> : <ConnectGithubButton size="xs" />;

export const AutomationRequirements = ({
  requirements,
}: {
  requirements: readonly AutomationRequirement[];
}): React.ReactElement | null => {
  const connections = useAutomationConnections();
  if (requirements.length === 0) return null;

  const states = requirements.map((requirement) => connections[requirement]);
  if (states.some(({ status }) => status === 'loading')) return null;

  if (connections.isReady(requirements)) {
    return (
      <EuiFlexGroup
        gutterSize="s"
        alignItems="center"
        responsive={false}
        data-test-subj="nightshiftAutomationRequirementsReady"
      >
        <EuiFlexItem grow={false}>
          <EuiIcon type="checkCircleFill" color="success" aria-hidden={true} />
        </EuiFlexItem>
        <EuiFlexItem>
          <EuiText size="s" color="subdued">
            {i18n.translate('xpack.nightshift.automations.connections.requirementsReady', {
              defaultMessage: '{names} {count, plural, one {is} other {are}} connected',
              values: {
                names: new Intl.ListFormat(i18n.getLocale()).format(
                  requirements.map(getRequirementName)
                ),
                count: requirements.length,
              },
            })}
          </EuiText>
        </EuiFlexItem>
      </EuiFlexGroup>
    );
  }

  return (
    <EuiFlexGroup
      direction="column"
      gutterSize="s"
      data-test-subj="nightshiftAutomationRequirements"
    >
      {states.map((state) => {
        const isConnected = state.status === 'connected';
        return (
          <EuiFlexItem key={state.id} grow={false}>
            <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false} wrap>
              <EuiFlexItem grow={false}>
                <EuiIcon type={REQUIREMENT_ICON[state.id]} aria-hidden={true} />
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                <EuiText size="s">
                  {isConnected
                    ? i18n.translate('xpack.nightshift.automations.connections.requirementOk', {
                        defaultMessage: '{name}: {detail}',
                        values: { name: getRequirementName(state.id), detail: state.detail },
                      })
                    : toMissingText(state)}
                </EuiText>
              </EuiFlexItem>
              <EuiFlexItem grow={false}>
                {isConnected ? (
                  <EuiIcon type="checkCircleFill" color="success" aria-hidden={true} />
                ) : (
                  state.status !== 'unavailable' && <RequirementAction id={state.id} />
                )}
              </EuiFlexItem>
            </EuiFlexGroup>
          </EuiFlexItem>
        );
      })}
    </EuiFlexGroup>
  );
};
