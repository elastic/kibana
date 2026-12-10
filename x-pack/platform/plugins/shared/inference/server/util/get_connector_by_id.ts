/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isBoom } from '@hapi/boom';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { KibanaRequest, ElasticsearchClient, Logger } from '@kbn/core/server';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { RawConnector } from '@kbn/inference-common';
import {
  COMPLETION_TASK_TYPE,
  createInferenceRequestError,
  InferenceConnectorType,
  type InferenceConnector,
} from '@kbn/inference-common';
import type { ActionsClientProvider } from '../types';
import { getConnectorList, type GetConnectorListFilter } from './get_connector_list';

type GetActionsClient = () => Promise<PublicMethodsOf<ActionsClient>>;

const isForbiddenError = (e: unknown): boolean => isBoom(e) && e.output.statusCode === 403;

const createConnectorNotFoundError = (connectorId: string) =>
  createInferenceRequestError(
    `No connector or inference endpoint found for ID '${connectorId}'`,
    404
  );

/**
 * Lists raw stack connectors for alias resolution. Stack connectors being unavailable
 * (no actions client, e.g. missing encryption key) or forbidden (no Actions privilege)
 * must not prevent resolving inference endpoints, so both degrade to an empty list.
 * Other listing failures are surfaced rather than reported as "not found".
 */
const getRawStackConnectors = async (
  getActionsClient: GetActionsClient,
  logger: Logger
): Promise<RawConnector[]> => {
  let actionsClient: PublicMethodsOf<ActionsClient>;
  try {
    actionsClient = await getActionsClient();
  } catch (e) {
    logger.debug(`Cannot create actions client for alias resolution: ${e.message}`);
    return [];
  }

  try {
    return await actionsClient.getAll({ includeSystemActions: false });
  } catch (e) {
    if (!isForbiddenError(e)) {
      throw e;
    }
    logger.debug(`Cannot list stack connectors for alias resolution: ${e.message}`);
    return [];
  }
};

/**
 * Given a merged connector list, find the connector matching `connectorId`.
 * Falls back to resolving `.inference` stack connector aliases (where the stack
 * connector ID differs from the inference endpoint ID returned in the merged list).
 */
const findConnectorById = async ({
  connectorId,
  connectors,
  listRawStackConnectors,
}: {
  connectorId: string;
  connectors: InferenceConnector[];
  listRawStackConnectors: () => Promise<RawConnector[]>;
}): Promise<InferenceConnector | undefined> => {
  const match = connectors.find((c) => c.connectorId === connectorId);
  if (match) {
    return match;
  }

  // The requested ID may belong to a stack `.inference` connector whose underlying inference
  // endpoint was already returned in the list under `inferenceId`. Look up the raw stack
  // connector to resolve the alias.
  const rawStackConnectors = await listRawStackConnectors();
  const stackConnector = rawStackConnectors.find((c) => c.id === connectorId);
  if (stackConnector?.actionTypeId === InferenceConnectorType.Inference) {
    const inferenceId = stackConnector.config?.inferenceId as string | undefined;
    if (inferenceId) {
      return connectors.find((c) => c.connectorId === inferenceId);
    }
  }

  return undefined;
};

interface GetConnectorByIdOptions extends GetConnectorListFilter {
  actions: ActionsClientProvider;
  request: KibanaRequest;
  connectorId: string;
  esClient: ElasticsearchClient;
  logger: Logger;
}

/**
 * Retrieves a connector or inference endpoint given the provided `connectorId`.
 *
 * If the `connectorId` matches a preconfigured `.inference` stack connector that has been
 * superseded by its underlying inference endpoint (i.e. `getConnectorList` prefers the
 * endpoint representation), the corresponding inference endpoint is returned instead.
 */
export const getConnectorById = async ({
  connectorId,
  actions,
  request,
  esClient,
  logger,
  taskType,
}: GetConnectorByIdOptions): Promise<InferenceConnector> => {
  const connectors = await getConnectorList({ actions, request, esClient, logger, taskType });

  const result =
    taskType && taskType !== COMPLETION_TASK_TYPE
      ? connectors.find((connector) => connector.connectorId === connectorId)
      : await findConnectorById({
          connectorId,
          connectors,
          listRawStackConnectors: () =>
            getRawStackConnectors(() => actions.getActionsClientWithRequest(request), logger),
        });
  if (result) {
    return result;
  }

  throw createConnectorNotFoundError(connectorId);
};

/**
 * Retrieves the connectors or inference endpoints for several IDs, listing connectors and raw
 * stack connectors at most once. IDs that match nothing are left out of the returned map.
 */
export const getConnectorsByIds = async ({
  connectorIds,
  actions,
  request,
  esClient,
  logger,
}: {
  connectorIds: string[];
  actions: ActionsClientProvider;
  request: KibanaRequest;
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<Map<string, InferenceConnector>> => {
  if (connectorIds.length === 0) {
    return new Map();
  }

  const connectors = await getConnectorList({ actions, request, esClient, logger });

  let rawStackConnectorsPromise: Promise<RawConnector[]> | undefined;
  const listRawStackConnectors = () => {
    rawStackConnectorsPromise ??= getRawStackConnectors(
      () => actions.getActionsClientWithRequest(request),
      logger
    );
    return rawStackConnectorsPromise;
  };

  const connectorsById = new Map<string, InferenceConnector>();
  for (const connectorId of new Set(connectorIds)) {
    const connector = await findConnectorById({ connectorId, connectors, listRawStackConnectors });
    if (connector) {
      connectorsById.set(connectorId, connector);
    }
  }
  return connectorsById;
};

/**
 * Retrieves a connector or inference endpoint given the provided `connectorId`,
 * using pre-scoped `actionsClient` and `esClient` instead of a {@link KibanaRequest}.
 *
 * This is useful for background tasks (e.g. alerting rule executors) that already
 * have scoped clients but no HTTP request context.
 */
export const getConnectorByIdWithoutClientRequest = async ({
  connectorId,
  actionsClient,
  esClient,
  logger,
}: {
  connectorId: string;
  actionsClient: PublicMethodsOf<ActionsClient>;
  esClient: ElasticsearchClient;
  logger: Logger;
}): Promise<InferenceConnector> => {
  const connectors = await getConnectorList({ actionsClient, esClient, logger });

  const result = await findConnectorById({
    connectorId,
    connectors,
    listRawStackConnectors: () => getRawStackConnectors(async () => actionsClient, logger),
  });
  if (result) {
    return result;
  }

  throw createConnectorNotFoundError(connectorId);
};
