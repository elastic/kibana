/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WorkflowsConnectorFeatureId } from '@kbn/actions-plugin/common/connector_feature_config';
import type { ActionsClient, IUnsecuredActionsClient } from '@kbn/actions-plugin/server';
import type { FindActionResult } from '@kbn/actions-plugin/server/types';
import {
  connectorSpecHasEvents,
  connectorsSpecs,
  getConnectorAuthType,
  getConnectorSpec,
  getSupportedActionNames,
} from '@kbn/connector-specs';
import type { KibanaRequest } from '@kbn/core/server';
import { brandSpaceId } from '@kbn/core-spaces-common';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { ConnectorTypeInfo } from '@kbn/workflows';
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
    subActions: subActions ?? [],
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

const getSupportedSubActions = (connector: FindActionResult): string[] | undefined => {
  const connectorSpec = getConnectorSpec(connector.actionTypeId);
  const authType = connector.authType ?? getConnectorAuthType({ config: connector.config });
  // Older connectors keep authType only in secrets, so we can't tell what they support.
  if (!connectorSpec || authType === undefined) {
    return undefined;
  }
  return getSupportedActionNames(connectorSpec, authType);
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
        supportedSubActions: getSupportedSubActions(connector),
        ...getConnectorInstanceConfig(connector),
      });
    }
  });

  return { connectorTypes, totalConnectors: connectors.length };
};
