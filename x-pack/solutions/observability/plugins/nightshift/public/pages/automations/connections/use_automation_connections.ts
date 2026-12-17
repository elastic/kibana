/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import { RELAY_APP_CONNECTION_STATUS } from '@kbn/elastic-apps-common';
import type { RelayAppConnectionStatus } from '@kbn/elastic-apps-common';
import { useAllRelayAppBindings } from '../../../data/relay_apps/use_relay_app_bindings';
import {
  useConnectorsByType,
  type ConnectorTypeGroup,
} from '../../../data/sandbox_connectors/use_connectors_by_type';
import { useRelayAppConnection } from '../../settings/components/apps_section/use_relay_app_connection';
import type { AutomationRequirement, ConnectionState } from './types';

export const GITHUB_ACTION_TYPE_ID = '.github';

export interface AutomationConnections {
  readonly slack: ConnectionState;
  readonly github: ConnectionState;
  readonly isReady: (requirements: readonly AutomationRequirement[]) => boolean;
  readonly missing: (requirements: readonly AutomationRequirement[]) => AutomationRequirement[];
}

export interface SlackConnectionInput {
  isLoading: boolean;
  hasStatusRequestError: boolean;
  available: boolean;
  status: RelayAppConnectionStatus;
  workspaceName?: string;
  /** Undefined until the bound channels are known, or when listing them failed. */
  channelCount?: number;
  channelsLoading: boolean;
}

export const toSlackConnectionState = ({
  isLoading,
  hasStatusRequestError,
  available,
  status,
  workspaceName,
  channelCount,
  channelsLoading,
}: SlackConnectionInput): ConnectionState => {
  if (isLoading) return { id: 'slack', status: 'loading' };
  if (hasStatusRequestError) {
    return {
      id: 'slack',
      status: 'disconnected',
      detail: i18n.translate('xpack.nightshift.automations.connections.slackStatusError', {
        defaultMessage: 'Could not check the Slack status',
      }),
    };
  }
  if (!available) return { id: 'slack', status: 'unavailable' };

  if (status === RELAY_APP_CONNECTION_STATUS.pendingConfirmation) {
    return {
      id: 'slack',
      status: 'disconnected',
      detail: i18n.translate('xpack.nightshift.automations.connections.slackPendingConfirmation', {
        defaultMessage: 'Waiting for you to confirm the workspace in Settings',
      }),
    };
  }
  if (status === RELAY_APP_CONNECTION_STATUS.oauthInProgress) {
    return {
      id: 'slack',
      status: 'disconnected',
      detail: i18n.translate('xpack.nightshift.automations.connections.slackAwaitingAuth', {
        defaultMessage: 'Waiting for Slack authorization',
      }),
    };
  }
  if (status !== RELAY_APP_CONNECTION_STATUS.connected) {
    return { id: 'slack', status: 'disconnected' };
  }

  if (channelsLoading) return { id: 'slack', status: 'loading' };

  const workspace =
    workspaceName ??
    i18n.translate('xpack.nightshift.automations.connections.slackWorkspaceFallback', {
      defaultMessage: 'Workspace',
    });
  if (channelCount === 0) {
    return {
      id: 'slack',
      status: 'needsChannels',
      detail: i18n.translate('xpack.nightshift.automations.connections.slackNoChannels', {
        defaultMessage: '{workspace}, no channels connected',
        values: { workspace },
      }),
    };
  }
  return {
    id: 'slack',
    status: 'connected',
    detail:
      channelCount === undefined
        ? workspace
        : i18n.translate('xpack.nightshift.automations.connections.slackConnectedDetail', {
            defaultMessage:
              '{workspace}, {channelCount, plural, one {# channel} other {# channels}}',
            values: { workspace, channelCount },
          }),
  };
};

export interface GithubConnectionInput {
  isLoading: boolean;
  groups: readonly ConnectorTypeGroup[];
  assignedIds: readonly string[];
}

export const findGithubGroup = (
  groups: readonly ConnectorTypeGroup[]
): ConnectorTypeGroup | undefined =>
  groups.find(({ actionType }) => actionType.id === GITHUB_ACTION_TYPE_ID);

export const toGithubConnectionState = ({
  isLoading,
  groups,
  assignedIds,
}: GithubConnectionInput): ConnectionState => {
  if (isLoading) return { id: 'github', status: 'loading' };
  const group = findGithubGroup(groups);
  if (!group) return { id: 'github', status: 'unavailable' };

  const assigned = group.connectors.find(({ id }) => assignedIds.includes(id));
  if (assigned) return { id: 'github', status: 'connected', detail: assigned.name };

  return {
    id: 'github',
    status: 'disconnected',
    detail:
      group.connectors.length > 0
        ? i18n.translate('xpack.nightshift.automations.connections.githubNotAssigned', {
            defaultMessage: 'A GitHub connector exists but Nightshift does not use it yet',
          })
        : undefined,
  };
};

export const useAutomationConnections = (): AutomationConnections => {
  const relay = useRelayAppConnection();
  const isSlackConnected =
    relay.available &&
    !relay.hasStatusRequestError &&
    relay.status === RELAY_APP_CONNECTION_STATUS.connected;
  const channels = useAllRelayAppBindings({ enabled: isSlackConnected });
  const { groups, isLoading: githubLoading, agent } = useConnectorsByType();
  const { assignedIds } = agent;

  const slack = useMemo(
    () =>
      toSlackConnectionState({
        isLoading: relay.isLoading,
        hasStatusRequestError: relay.hasStatusRequestError,
        available: relay.available,
        status: relay.status,
        workspaceName: relay.workspace?.name,
        channelCount: channels.isError ? undefined : channels.bindings.length,
        channelsLoading: channels.isLoading,
      }),
    [relay, channels]
  );
  const github = useMemo(
    () => toGithubConnectionState({ isLoading: githubLoading, groups, assignedIds }),
    [githubLoading, groups, assignedIds]
  );

  // Anything but `connected` counts as missing, loading included, so a template never looks
  // ready before the statuses are known.
  const missing = useCallback(
    (requirements: readonly AutomationRequirement[]) =>
      requirements.filter(
        (requirement) => (requirement === 'slack' ? slack : github).status !== 'connected'
      ),
    [slack, github]
  );
  const isReady = useCallback(
    (requirements: readonly AutomationRequirement[]) => missing(requirements).length === 0,
    [missing]
  );

  return useMemo(() => ({ slack, github, isReady, missing }), [slack, github, isReady, missing]);
};
