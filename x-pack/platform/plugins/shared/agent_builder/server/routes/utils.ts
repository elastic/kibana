/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Connector } from '@kbn/actions-plugin/server';
import type { ConnectorSpecSummaryProvider } from '@kbn/agent-builder-server';
import { filterSpecActionsBySelection } from '@kbn/agent-builder-server';
import { CONNECTOR_ID as MCP_CONNECTOR_ID } from '@kbn/connector-schemas/mcp/constants';
import { getConnectorAuthType, type SelectedActions } from '@kbn/connector-specs';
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
  specProvider: ConnectorSpecSummaryProvider,
  {
    actionTypeId,
    config,
    authType = getConnectorAuthType({ config }),
  }: Pick<Connector, 'actionTypeId' | 'config' | 'authType'>
): ConnectorSubAction[] => {
  const spec = specProvider.getSpec(actionTypeId);
  if (!spec) return [];

  const selectedActions = config?.selectedActions as SelectedActions;
  return filterSpecActionsBySelection(spec.actions, selectedActions, { authType }).map(
    ({ name, description }) => ({ name, description })
  );
};

export const toConnectorItem = (
  connector: Connector,
  options: {
    specProvider: ConnectorSpecSummaryProvider;
    oauthStatus?: OAuthStatus;
  }
): ConnectorItem => {
  const spec = options.specProvider.getSpec(connector.actionTypeId);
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
    subActions: getConnectorSubActions(options.specProvider, connector),
    chatCallable: connector.actionTypeId === MCP_CONNECTOR_ID || !!spec,
    ...(spec
      ? {
          isEarsExperimental: spec.isEarsExperimental,
          typeDisplayName: spec.displayName,
        }
      : {}),
  };
};
