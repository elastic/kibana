/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Connector } from '@kbn/actions-plugin/server';
import type { Logger } from '@kbn/logging';
import type {
  ConnectorSpecDetailInfo,
  ConnectorSpecInfo,
  ConnectorSpecProvider,
} from '@kbn/agent-builder-server';
import { filterSpecActionsBySelection } from '@kbn/agent-builder-server';
import type { SelectedActions } from '@kbn/connector-specs';
import type { ConnectorItem, ConnectorSubAction, OAuthStatus } from '../../common/http_api/tools';

export const getTechnicalPreviewWarning = (featureName: string) => {
  return `${featureName} is in technical preview and may be changed or removed in a future release. Elastic will work to fix any issues, but features in technical preview are not subject to the support SLA of official GA features.`;
};

/**
 * Timeout for agentic HTTP APIs - 15 mins
 */
export const AGENT_SOCKET_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * Returns the headers needed for SSE streaming responses.
 */
export const getSSEResponseHeaders = (): Record<string, string> => ({
  'Content-Type': 'text/event-stream',
  'Content-Encoding': 'identity',
  'Cache-Control': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'X-Accel-Buffering': 'no',
});

export const getConnectorSubActions = (
  spec: Pick<ConnectorSpecInfo, 'actions'> | undefined,
  selectedActions?: SelectedActions
): ConnectorSubAction[] => {
  if (!spec) return [];

  return filterSpecActionsBySelection(spec.actions, selectedActions).map(
    ({ name, description }) => ({ name, description })
  );
};

/**
 * Reads the spec for a connector type. A connector pinned to a spec version resolves that
 * version's detail; otherwise the default summary is used.
 */
export const resolveConnectorSpec = async (
  specProvider: ConnectorSpecProvider,
  actionTypeId: string,
  specVersion?: string
): Promise<ConnectorSpecInfo | ConnectorSpecDetailInfo | undefined> =>
  specVersion
    ? specProvider.getSpecDetail(actionTypeId, { specVersion })
    : specProvider.getSpec(actionTypeId);

/**
 * Like `resolveConnectorSpec`, but a pinned version that cannot be resolved does not fail
 * the caller. It lists no sub-actions, so another version's actions are never advertised,
 * and keeps the default summary's metadata, so flags such as `isEarsExperimental` still apply.
 */
export const resolveConnectorSpecOrMetadata = async (
  specProvider: ConnectorSpecProvider,
  actionTypeId: string,
  specVersion: string | undefined,
  logger: Logger
): Promise<ConnectorSpecInfo | ConnectorSpecDetailInfo | undefined> => {
  try {
    return await resolveConnectorSpec(specProvider, actionTypeId, specVersion);
  } catch (error) {
    logger.warn(
      `Failed to resolve spec '${specVersion}' for connector type '${actionTypeId}': ${
        (error as Error).message
      }`
    );
    const summary = specProvider.getSpec(actionTypeId);
    return summary ? { ...summary, actions: [] } : undefined;
  }
};

export const toConnectorItem = (
  connector: Connector,
  options: {
    spec?: ConnectorSpecInfo | ConnectorSpecDetailInfo;
    oauthStatus?: OAuthStatus;
  }
): ConnectorItem => {
  const selectedActions = connector.config?.selectedActions as SelectedActions;
  const { spec } = options;
  return {
    id: connector.id,
    name: connector.name,
    actionTypeId: connector.actionTypeId,
    isPreconfigured: connector.isPreconfigured,
    isDeprecated: connector.isDeprecated,
    isSystemAction: connector.isSystemAction,
    isMissingSecrets: connector.isMissingSecrets,
    isConnectorTypeDeprecated: connector.isConnectorTypeDeprecated,
    config: connector.config,
    authMode: connector.authMode,
    oauthStatus: options.oauthStatus,
    subActions: getConnectorSubActions(spec, selectedActions),
    ...(spec
      ? {
          isEarsExperimental: spec.isEarsExperimental,
          typeDisplayName: spec.displayName,
          ...(spec.icon !== undefined ? { icon: spec.icon } : {}),
        }
      : {}),
  };
};
