/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isSelectedActionEnabled, isSpecificActionsSelection } from '@kbn/connector-specs';
import type { SelectedActions } from '@kbn/connector-specs';
import type {
  ConnectorSpecProvider,
  ConnectorSpecSummaryProvider,
} from './connector_spec_provider';
import { formatSchemaForLlm } from './tools';

/** Minimal actions-client interface needed by the connector helpers below. */
interface MinimalActionsClient {
  getAll(): Promise<
    Array<{
      id: string;
      name: string;
      actionTypeId: string;
      isOutboundActionsEnabled?: boolean;
    }>
  >;
  get(opts: { id: string }): Promise<{
    id: string;
    name: string;
    actionTypeId: string;
    config?: Record<string, unknown>;
  }>;
  execute?(opts: {
    actionId: string;
    params: Record<string, unknown>;
  }): Promise<{ status: string; data?: unknown; message?: string; serviceMessage?: string }>;
}

export interface ConnectorSummary {
  id: string;
  name: string;
  type: string;
  description: string;
}

export interface ConnectorSubActionDetail {
  name: string;
  description: string;
  params: string;
}

export interface ConnectorDetail {
  id: string;
  name: string;
  type: string;
  description: string;
  subActions: ConnectorSubActionDetail[];
  /** Why part of the sub-action list may be missing, e.g. a failed live tool lookup. */
  note?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Resolves the selected tools of a connector whose actions come from the server at runtime,
 * with the live description and input schema. A failed lookup keeps the names and adds a note.
 */
export const listDynamicSubActions = async (
  actionsClient: MinimalActionsClient,
  {
    connectorId,
    discoveryAction,
    selectedActions,
    knownNames,
  }: {
    connectorId: string;
    discoveryAction?: string;
    selectedActions: SelectedActions;
    knownNames: ReadonlySet<string>;
  }
): Promise<{ subActions: ConnectorSubActionDetail[]; note?: string }> => {
  if (!isSpecificActionsSelection(selectedActions)) return { subActions: [] };
  const names = selectedActions.filter((name) => !knownNames.has(name));
  if (names.length === 0) return { subActions: [] };

  const byName = new Map<string, { description?: string; inputSchema?: Record<string, unknown> }>();
  let note: string | undefined;
  if (!discoveryAction || !actionsClient.execute) {
    note = 'The tool list could not be looked up, so only the selected tool names are shown.';
  } else {
    try {
      const result = await actionsClient.execute({
        actionId: connectorId,
        params: { subAction: discoveryAction, subActionParams: {} },
      });
      if (result.status !== 'ok') {
        // `message` is generic; the cause, such as a missing authorization, is in `serviceMessage`.
        const reason = result.serviceMessage ?? result.message ?? 'unknown error';
        note = `Looking up the tools failed: ${reason}. Only the selected tool names are shown.`;
      } else if (Array.isArray(result.data)) {
        result.data.forEach((tool) => {
          if (isRecord(tool) && typeof tool.name === 'string') {
            byName.set(tool.name, {
              description: typeof tool.description === 'string' ? tool.description : undefined,
              inputSchema: isRecord(tool.inputSchema) ? tool.inputSchema : undefined,
            });
          }
        });
      }
    } catch (error) {
      note = `Looking up the tools failed: ${(error as Error).message}. Only the selected tool names are shown.`;
    }
  }

  return {
    subActions: names.map((name) => {
      const tool = byName.get(name);
      return {
        name,
        description: tool?.description ?? name,
        params: tool?.inputSchema ? formatSchemaForLlm(tool.inputSchema) : 'unknown',
      };
    }),
    ...(note ? { note } : {}),
  };
};

/**
 * Resolves the connector allow-list for a run. When an agent configuration is present,
 * an unset `connector_ids` means no connectors are assigned; with no agent context
 * there is no scoping (undefined). Mirrors `execute_connector_sub_action` and `sml_search`.
 */
export const resolveAllowedConnectorIds = (
  agentConfiguration?: { connector_ids?: string[] } | undefined
): string[] | undefined =>
  agentConfiguration ? (agentConfiguration.connector_ids ?? []) : undefined;

/**
 * Returns connectors that have a ConnectorSpec and, when allowedIds is provided,
 * are within that set. Pass undefined to allow all connectors; pass [] to block all.
 * Connectors with outbound actions turned off are not listed, because an agent cannot use them.
 */
export const listAgentConnectors = async (
  actionsClient: MinimalActionsClient,
  {
    allowedIds,
    specProvider,
  }: { allowedIds?: string[]; specProvider: ConnectorSpecSummaryProvider }
): Promise<ConnectorSummary[]> => {
  const allConnectors = await actionsClient.getAll();
  const allowedSet = allowedIds !== undefined ? new Set(allowedIds) : null;

  return allConnectors.flatMap((c) => {
    const spec = specProvider.getSpec(c.actionTypeId);
    return spec &&
      (allowedSet === null || allowedSet.has(c.id)) &&
      c.isOutboundActionsEnabled !== false
      ? [{ id: c.id, name: c.name, type: c.actionTypeId, description: spec.description ?? c.name }]
      : [];
  });
};

/**
 * Returns the full detail (sub-actions + param schemas) for a connector, or null
 * if the connector type has no ConnectorSpec or is not in allowedIds.
 * Pass undefined to allow all connectors; pass [] to block all.
 */
export const getAgentConnectorDetail = async (
  actionsClient: MinimalActionsClient,
  connectorId: string,
  { allowedIds, specProvider }: { allowedIds?: string[]; specProvider: ConnectorSpecProvider }
): Promise<ConnectorDetail | null> => {
  if (allowedIds !== undefined && !allowedIds.includes(connectorId)) return null;

  const connector = await actionsClient.get({ id: connectorId });
  const spec = await specProvider.getSpecDetail(connector.actionTypeId);
  if (!spec) return null;

  const selectedActions = connector.config?.selectedActions as SelectedActions;

  const subActions: ConnectorSubActionDetail[] = spec.actions
    .filter(({ name, isTool }) => isTool && isSelectedActionEnabled(name, selectedActions))
    .map(({ name, description, inputSchema }) => ({
      name,
      description: description ?? name,
      params: formatSchemaForLlm(inputSchema),
    }));

  const summary = specProvider.getSpec(connector.actionTypeId);
  const dynamic = summary?.hasDynamicActions
    ? await listDynamicSubActions(actionsClient, {
        connectorId,
        discoveryAction: summary.dynamicDiscoveryAction,
        selectedActions,
        knownNames: new Set(spec.actions.map(({ name }) => name)),
      })
    : { subActions: [] };

  return {
    id: connector.id,
    name: connector.name,
    type: connector.actionTypeId,
    description: spec.description ?? connector.name,
    subActions: [...subActions, ...dynamic.subActions],
    ...(dynamic.note ? { note: dynamic.note } : {}),
  };
};
