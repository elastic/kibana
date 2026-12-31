/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { InferenceConnectorType, normalizeMaxTokens } from '@kbn/inference-common';
import type { ActionsClientProvider } from '../types';

/**
 * Callers usually send an inference endpoint ID rather than the ID of the `.inference` stack
 * connector that created it, and the endpoint path never touches that connector. This looks the
 * connector up by `inferenceId` so its `config.maxTokens` ceiling still applies.
 *
 * Returns the lowest valid ceiling when several connectors share an endpoint, or `undefined` when
 * there is none or the lookup fails.
 */
export const getStackConnectorMaxTokens = async ({
  inferenceId,
  actions,
  request,
  logger,
}: {
  inferenceId: string;
  actions: ActionsClientProvider;
  request: KibanaRequest;
  logger: Logger;
}): Promise<number | undefined> => {
  try {
    const actionsClient = await actions.getActionsClientWithRequest(request);
    const connectors = await actionsClient.getAll({
      includeSystemActions: false,
    });
    const caps = connectors
      .filter(
        (connector) =>
          connector.actionTypeId === InferenceConnectorType.Inference &&
          connector.config?.inferenceId === inferenceId
      )
      .map((connector) => normalizeMaxTokens(connector.config?.maxTokens))
      .filter((cap): cap is number => cap !== undefined);
    return caps.length ? Math.min(...caps) : undefined;
  } catch (error) {
    logger.debug(`Failed to look up the maxTokens ceiling for endpoint '${inferenceId}': ${error}`);
    return undefined;
  }
};
