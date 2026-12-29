/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart, ScopedModel } from '@kbn/agent-builder-server';
import type { ConnectorTelemetryMetadata } from '@kbn/inference-common';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import {
  resolveNightshiftModelForRequest,
  type NightshiftInferenceFeatureEndpoints,
} from '@kbn/nightshift-ai';
import { NightshiftModelBlockedError } from '@kbn/significant-events-schema';
import {
  NIGHTSHIFT_USAGE_PARENT_ID,
  NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
  NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
} from '@kbn/nightshift-shared';
import type { ModelUsageCollector } from './model_usage_collector';

/**
 * Attributes a background job's LLM calls (memory optimize, Wiki optimize, decision trees) to its
 * own Nightshift use case, all within the investigation cost group.
 */
export const createInvestigationBackgroundTelemetry = (
  usageId: string,
  interactionId: string
): ConnectorTelemetryMetadata => ({
  pluginId: usageId,
  aggregateBy: NIGHTSHIFT_USAGE_PARENT_ID,
  productSolution: NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
  productFeature: NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
  interactionId,
});

/**
 * Picks the optimize model with the Nightshift resolver (strict override, then the round's
 * model, then the model configured for the investigation step), then loads it through Agent Builder's model provider.
 * Model problems throw so the optimize step fails visibly; only missing plugins skip.
 */
export const createOptimizeModel = async ({
  request,
  requestedConnectorId,
  roundConnectorId,
  agentBuilder,
  inference,
  searchInferenceEndpoints,
  savedObjects,
  uiSettings,
  telemetryMetadata,
  modelUsage,
  logger,
}: {
  request: KibanaRequest;
  requestedConnectorId?: string;
  roundConnectorId?: string;
  agentBuilder: AgentBuilderPluginStart | undefined;
  inference: InferenceServerStart | undefined;
  searchInferenceEndpoints?: NightshiftInferenceFeatureEndpoints;
  savedObjects: CoreStart['savedObjects'] | undefined;
  uiSettings: CoreStart['uiSettings'] | undefined;
  telemetryMetadata?: ConnectorTelemetryMetadata;
  /** Collects the LLM usage of the returned model, for the background activity event. */
  modelUsage?: ModelUsageCollector;
  logger: Logger;
}): Promise<ScopedModel | undefined> => {
  if (!agentBuilder || !inference || !savedObjects || !uiSettings) {
    logger.info('Optimize skipped — Agent Builder or model resolution unavailable');
    return undefined;
  }

  let connectorId: string;
  try {
    connectorId = await resolveNightshiftModelForRequest({
      request,
      inference,
      searchInferenceEndpoints,
      savedObjects,
      uiSettings,
      step: 'investigation',
      requestedId: requestedConnectorId,
      roundConnectorId,
      onFallback: (reason) =>
        logger.warn(
          `Optimize round model is unavailable, using the configured model: ${reason.message}`
        ),
    });
  } catch (error) {
    if (error instanceof NightshiftModelBlockedError) {
      logger.error(error);
    }
    throw error;
  }

  const modelProvider = agentBuilder.runtime.createModelProvider({
    request,
    defaultConnectorId: connectorId,
    ...(telemetryMetadata ? { telemetryMetadata } : {}),
  });
  modelUsage?.addModelProvider(modelProvider.getUsageStats);

  try {
    const model = await modelProvider.getDefaultModel();
    logger.debug(`Optimize connector=${model.connector.connectorId}`);
    return model;
  } catch (error) {
    logger.error(
      `Optimize model "${connectorId}" could not be loaded: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    throw error;
  }
};
