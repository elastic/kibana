/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WorkflowsConnectorFeatureId } from '@kbn/actions-plugin/common/connector_feature_config';
import type { ActionsClient, IUnsecuredActionsClient } from '@kbn/actions-plugin/server';
import type { FindActionResult } from '@kbn/actions-plugin/server/types';
import { connectorSpecHasEvents, connectorsSpecs } from '@kbn/connector-specs';
import type { KibanaRequest } from '@kbn/core/server';
import { brandSpaceId } from '@kbn/core-spaces-common';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { ConnectorSubAction, ConnectorTypeInfo } from '@kbn/workflows';
import type {
  ConnectorInstanceConfig,
  GetAvailableConnectorsResponse,
} from '@kbn/workflows/types/v1';

import { CONNECTOR_SUB_ACTIONS_MAP } from '../../../common/connector_sub_actions_map';

const eventConnectorTypeIds = new Set(
  Object.values(connectorsSpecs)
    .filter(connectorSpecHasEvents)
    .map((spec) => spec.metadata.id)
);

// Connector type id -> the action that lists its runtime-discovered actions.
const discoveryActionByTypeId = new Map(
  Object.values(connectorsSpecs).flatMap(({ metadata, dynamicActions }) =>
    dynamicActions?.discoveryAction ? [[metadata.id, dynamicActions.discoveryAction] as const] : []
  )
);

interface DiscoveredTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

// A slow server must not hold up listing connectors.
const LIST_TOOLS_TIMEOUT_MS = 5000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toDiscoveredTools = (data: unknown): DiscoveredTool[] =>
  Array.isArray(data)
    ? data.flatMap((tool) =>
        isRecord(tool) && typeof tool.name === 'string' && tool.name !== ''
          ? [
              {
                name: tool.name,
                ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
                ...(isRecord(tool.inputSchema) ? { inputSchema: tool.inputSchema } : {}),
              },
            ]
          : []
      )
    : [];

// The actions executor caches the listing per connector and user. A failing or slow server must
// not break listing connectors; its selected tools stay available by name.
const listRemoteTools = async (
  actionsClient: PublicMethodsOf<ActionsClient>,
  connectorId: string,
  discoveryAction: string
): Promise<DiscoveredTool[]> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      actionsClient.execute({
        actionId: connectorId,
        params: { subAction: discoveryAction, subActionParams: {} },
      }),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), LIST_TOOLS_TIMEOUT_MS);
      }),
    ]);
    return result?.status === 'ok' ? toDiscoveredTools(result.data) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Adds the selected tools of connectors whose actions are discovered at runtime as sub-actions,
 * enriched with the live description and input schema when the server can be reached.
 */
const addDynamicSubActions = async (
  actionsClient: PublicMethodsOf<ActionsClient>,
  connectorTypes: Record<string, ConnectorTypeInfo>
): Promise<void> => {
  await Promise.all(
    Object.values(connectorTypes).map(async (connectorType) => {
      const discoveryAction = discoveryActionByTypeId.get(connectorType.actionTypeId);
      if (!discoveryAction) return;
      const instances = connectorType.instances.filter(
        ({ config }) => (config?.selectedActions?.length ?? 0) > 0
      );
      const known = new Set((connectorType.subActions ?? []).map(({ name }) => name));
      const listings = await Promise.all(
        instances.map(async ({ id, config }) => ({
          selected: config?.selectedActions ?? [],
          tools: new Map(
            (await listRemoteTools(actionsClient, id, discoveryAction)).map((tool) => [
              tool.name,
              tool,
            ])
          ),
        }))
      );
      // A step type is shared by every instance. When two instances describe a tool of the same
      // name differently, neither description nor schema is used, so the step takes any params.
      const added = new Map<string, ConnectorSubAction>();
      const clashed = new Set<string>();
      listings.forEach(({ selected, tools }) => {
        selected
          .filter((name) => !known.has(name) && !clashed.has(name))
          .forEach((name) => {
            const tool = tools.get(name);
            const existing = added.get(name);
            const described: ConnectorSubAction = {
              name,
              displayName: name,
              ...(tool?.description ? { description: tool.description } : {}),
              ...(tool?.inputSchema ? { inputSchema: tool.inputSchema } : {}),
            };
            if (!existing?.inputSchema) {
              added.set(name, existing && !tool?.inputSchema ? existing : described);
            } else if (
              tool?.inputSchema &&
              JSON.stringify(tool.inputSchema) !== JSON.stringify(existing.inputSchema)
            ) {
              added.set(name, { name, displayName: name });
              clashed.add(name);
            }
          });
      });
      if (added.size > 0) {
        connectorType.subActions = [...(connectorType.subActions ?? []), ...added.values()];
      }
    })
  );
};

type ListedActionType = Awaited<ReturnType<PublicMethodsOf<ActionsClient>['listTypes']>>[number];

const toConnectorTypeInfo = (actionType: ListedActionType): ConnectorTypeInfo => {
  const subActions = CONNECTOR_SUB_ACTIONS_MAP[actionType.id];
  return {
    actionTypeId: actionType.id,
    displayName: actionType.name,
    instances: [],
    enabled: actionType.enabled,
    enabledInConfig: actionType.enabledInConfig,
    enabledInLicense: actionType.enabledInLicense,
    minimumLicenseRequired: actionType.minimumLicenseRequired,
    ...(subActions && { subActions }),
  };
};

const getConnectorInstanceConfig = (
  connector: FindActionResult
): { config: ConnectorInstanceConfig } | undefined => {
  const taskType =
    connector.actionTypeId === '.inference'
      ? (connector.config?.taskType as string | undefined)
      : undefined;
  const selectedActions = Array.isArray(connector.config?.selectedActions)
    ? (connector.config?.selectedActions as string[])
    : undefined;

  if (taskType !== undefined || selectedActions !== undefined) {
    return {
      config: {
        ...(taskType !== undefined ? { taskType } : {}),
        ...(selectedActions !== undefined ? { selectedActions } : {}),
      },
    };
  }

  return undefined;
};

/**
 * Lists all available connector action types and their instances for the workflows feature.
 */
export const getAvailableConnectors = async (params: {
  getActionsClient: () => Promise<IUnsecuredActionsClient>;
  getActionsClientWithRequest: (request: KibanaRequest) => Promise<PublicMethodsOf<ActionsClient>>;
  spaceId: string;
  request: KibanaRequest;
}): Promise<GetAvailableConnectorsResponse> => {
  const { getActionsClient, getActionsClientWithRequest, spaceId, request } = params;
  const actionsClient = await getActionsClient();
  const actionsClientWithRequest = await getActionsClientWithRequest(request);

  const [connectors, actionTypes] = await Promise.all([
    actionsClient.getAll(brandSpaceId(spaceId)),
    actionsClientWithRequest.listTypes({
      featureId: WorkflowsConnectorFeatureId,
      includeSystemActionTypes: false,
    }),
  ]);

  const connectorTypes: Record<string, ConnectorTypeInfo> = {};

  actionTypes.forEach((actionType) => {
    connectorTypes[actionType.id] = toConnectorTypeInfo(actionType);
  });

  const missingEventTypeIds = [...eventConnectorTypeIds].filter((id) => !connectorTypes[id]);
  if (missingEventTypeIds.length > 0) {
    const allActionTypes = await actionsClientWithRequest.listTypes({
      includeSystemActionTypes: false,
    });
    for (const actionType of allActionTypes) {
      if (missingEventTypeIds.includes(actionType.id)) {
        connectorTypes[actionType.id] = toConnectorTypeInfo(actionType);
      }
    }
  }

  connectors.forEach((connector: FindActionResult) => {
    if (connectorTypes[connector.actionTypeId]) {
      connectorTypes[connector.actionTypeId].instances.push({
        id: connector.id,
        name: connector.name,
        isPreconfigured: connector.isPreconfigured,
        isDeprecated: connector.isDeprecated,
        ...getConnectorInstanceConfig(connector),
      });
    }
  });

  await addDynamicSubActions(actionsClientWithRequest, connectorTypes);

  return { connectorTypes, totalConnectors: connectors.length };
};
