/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, ElasticsearchClient, Logger } from '@kbn/core/server';
import type { ActionsClient } from '@kbn/actions-plugin/server';
import type { PublicMethodsOf } from '@kbn/utility-types';
import type { InferenceConnector, InferenceTaskType } from '@kbn/inference-common';
import {
  isSupportedConnector,
  connectorToInference,
  InferenceConnectorType,
  COMPLETION_TASK_TYPE,
} from '@kbn/inference-common';
import type { ActionsClientProvider } from '../types';
import { getInferenceEndpoints } from './get_inference_endpoints';

const OCR_ONLY_PROPERTY = 'ocr-only';

export interface GetConnectorListFilter {
  taskType?: InferenceTaskType;
}

interface GetConnectorListWithRequestOptions extends GetConnectorListFilter {
  actions: ActionsClientProvider;
  request: KibanaRequest;
  esClient: ElasticsearchClient;
  logger: Logger;
}

interface GetConnectorListWithActionsClientOptions extends GetConnectorListFilter {
  actionsClient: PublicMethodsOf<ActionsClient>;
  esClient: ElasticsearchClient;
  logger: Logger;
}

type GetConnectorListOptions =
  | GetConnectorListWithRequestOptions
  | GetConnectorListWithActionsClientOptions;

const getActionsClient = async (
  options: GetConnectorListOptions
): Promise<PublicMethodsOf<ActionsClient>> => {
  if ('actionsClient' in options) {
    return options.actionsClient;
  }
  return options.actions.getActionsClientWithRequest(options.request);
};

export const getConnectorList = async (
  options: GetConnectorListOptions
): Promise<InferenceConnector[]> => {
  const { esClient, logger, taskType = COMPLETION_TASK_TYPE } = options;

  const [connectorsResult, endpointsResult] = await Promise.allSettled([
    taskType === COMPLETION_TASK_TYPE ? getStackConnectors(options) : [],
    getInferenceEndpoints({ esClient, taskType }),
  ]);

  // Another task type has no stack connectors to fall back on, so a failed lookup is an error.
  if (taskType !== COMPLETION_TASK_TYPE && endpointsResult.status === 'rejected') {
    throw endpointsResult.reason;
  }

  if (connectorsResult.status === 'rejected' && endpointsResult.status === 'rejected') {
    throw new Error(
      `Failed to retrieve connectors and inference endpoints: ${connectorsResult.reason}, ${endpointsResult.reason}`
    );
  }

  if (connectorsResult.status === 'rejected') {
    // Log the error but continue, as we may still have inference endpoints to return
    logger.debug(`Failed to retrieve connectors: ${connectorsResult.reason}`);
  }

  if (endpointsResult.status === 'rejected') {
    // Log the error but continue, as we may still have connectors to return
    logger.debug(`Failed to retrieve inference endpoints: ${endpointsResult.reason}`);
  }

  const connectors = connectorsResult.status === 'fulfilled' ? connectorsResult.value : [];
  const endpoints = endpointsResult.status === 'fulfilled' ? endpointsResult.value : [];
  const selectableEndpoints = endpoints.filter(
    (ep) => !ep.metadata?.heuristics?.properties?.includes(OCR_ONLY_PROPERTY)
  );

  const stackConnectorByInferenceId = new Map(
    connectors
      .filter((c) => c.type === InferenceConnectorType.Inference)
      .map((c) => [c.config?.inferenceId as string, c])
  );

  const inferenceEndpointConnectors: (InferenceConnector & { creator?: string })[] =
    selectableEndpoints.map((ep) => ({
      type: InferenceConnectorType.Inference,
      name:
        ep.metadata?.display?.name ??
        stackConnectorByInferenceId.get(ep.inferenceId)?.name ??
        ep.inferenceId,
      creator: ep.metadata?.display?.model_creator,
      connectorId: ep.inferenceId,
      config: {
        inferenceId: ep.inferenceId,
        providerConfig: {
          model_id: ep.serviceSettings?.model_id, // for backwards compatibility, consider removing in future
        },
        taskType: ep.taskType,
        service: ep.service,
        modelCreator: ep.metadata?.display?.model_creator,
        // The endpoint replaces its `.inference` stack connector, so carry over the connector-level
        // output token ceiling that would otherwise be lost.
        ...pickMaxTokens(stackConnectorByInferenceId.get(ep.inferenceId)),
      },
      capabilities: {},
      isInferenceEndpoint: true,
      isPreconfigured: !!ep.metadata?.display?.name,
      isEis: ep.service === 'elastic',
      metadata: ep.metadata,
    }));

  // Exclude .inference stack connectors that have a corresponding ES inference endpoint,
  // since the endpoint representation is preferred (includes native endpoints too).
  const endpointInferenceIds = new Set(endpoints.map((ep) => ep.inferenceId));
  const filteredConnectors = connectors.filter(
    (c) =>
      c.type !== InferenceConnectorType.Inference ||
      !endpointInferenceIds.has(c.config?.inferenceId as string)
  );

  return [...filteredConnectors, ...inferenceEndpointConnectors];
};

const pickMaxTokens = (connector?: InferenceConnector) =>
  connector?.config?.maxTokens !== undefined ? { maxTokens: connector.config.maxTokens } : {};

const getStackConnectors = async (
  options: GetConnectorListOptions
): Promise<InferenceConnector[]> => {
  const actionClient = await getActionsClient(options);

  const allConnectors = await actionClient.getAll({
    includeSystemActions: false,
  });

  return allConnectors
    .filter((connector) => isSupportedConnector(connector))
    .map(connectorToInference);
};
