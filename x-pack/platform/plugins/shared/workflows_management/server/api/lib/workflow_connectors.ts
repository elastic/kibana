/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WorkflowsConnectorFeatureId } from '@kbn/actions-plugin/common/connector_feature_config';
import {
  ACTION_SAVED_OBJECT_TYPE,
  type ActionsClient,
  type IUnsecuredActionsClient,
} from '@kbn/actions-plugin/server';
import type { FindActionResult } from '@kbn/actions-plugin/server/types';
import {
  connectorSpecHasEvents,
  connectorsSpecs,
  getConnectorAuthType,
  getConnectorSpec,
  getSupportedActionNames,
} from '@kbn/connector-specs';
import {
  type CoreOlsService,
  type KibanaRequest,
  type SavedObjectsServiceStart,
  SECURITY_EXTENSION_ID,
} from '@kbn/core/server';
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

const MAX_CONNECTORS_PER_PAGE = 10000;

/**
 * Reads all connectors in the space and leaves out saved connectors the request cannot view when
 * object-level security is enabled. In-memory connectors pass through.
 */
const getVisibleConnectors = async ({
  actionsClient,
  savedObjects,
  ols,
  spaceId,
  request,
}: {
  actionsClient: IUnsecuredActionsClient;
  savedObjects: Pick<SavedObjectsServiceStart, 'getScopedClient'>;
  ols: CoreOlsService | null;
  spaceId: string;
  request: KibanaRequest;
}): Promise<FindActionResult[]> => {
  const connectors = await actionsClient.getAll(brandSpaceId(spaceId));
  if (!ols || connectors.every((connector) => connector.isPreconfigured)) {
    return connectors;
  }

  // Excluding the security extension keeps Workflows' existing feature-privilege behavior while
  // keeping the OLS extension so Saved Objects filters out connectors the caller cannot view.
  const scopedClient = savedObjects
    .getScopedClient(request, {
      excludedExtensions: [SECURITY_EXTENSION_ID],
      includedHiddenTypes: [ACTION_SAVED_OBJECT_TYPE],
    })
    .asScopedToNamespace(spaceId);
  const { saved_objects: visibleSavedObjects } = await scopedClient.find({
    type: ACTION_SAVED_OBJECT_TYPE,
    fields: ['name'],
    perPage: MAX_CONNECTORS_PER_PAGE,
  });
  const visibleSavedIds = new Set(visibleSavedObjects.map(({ id }) => id));

  return connectors.filter(
    (connector) => connector.isPreconfigured || visibleSavedIds.has(connector.id)
  );
};

/**
 * Lists all available connector action types and the instances the request can view for the
 * workflows feature.
 */
export const getAvailableConnectors = async (params: {
  getActionsClient: () => Promise<IUnsecuredActionsClient>;
  getActionsClientWithRequest: (request: KibanaRequest) => Promise<PublicMethodsOf<ActionsClient>>;
  savedObjects: Pick<SavedObjectsServiceStart, 'getScopedClient'>;
  ols: CoreOlsService | null;
  spaceId: string;
  request: KibanaRequest;
}): Promise<GetAvailableConnectorsResponse> => {
  const { getActionsClient, getActionsClientWithRequest, savedObjects, ols, spaceId, request } =
    params;
  const actionsClient = await getActionsClient();
  const actionsClientWithRequest = await getActionsClientWithRequest(request);

  const [connectors, actionTypes] = await Promise.all([
    getVisibleConnectors({ actionsClient, savedObjects, ols, spaceId, request }),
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
