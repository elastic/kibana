/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, ElasticsearchClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { resolveNightshiftModelForRequest } from '@kbn/nightshift-ai';
import type { NightshiftInvestigationsConfig } from '../../config';
import { classifyIntent } from './classify_intent';
import { createDecisionAvailability, createDecisionDecider } from './deciders/decision';
import { createLlmDecider } from './deciders/llm';
import type { Decider, DeciderId, IntentDecision } from './deciders/types';
import { createVectorDecider } from './deciders/vector';
import { createIntentExamplesIndex } from './examples_index';

export type IntentRouterConfig = NightshiftInvestigationsConfig['intent_router'];

export interface IntentRouterServices {
  /** Internal user: the examples index is Kibana's, not the caller's. */
  esClient: ElasticsearchClient;
  inference?: InferenceServerStart;
  savedObjects: CoreStart['savedObjects'];
  uiSettings: CoreStart['uiSettings'];
}

export interface ClassifyMentionParams {
  request: KibanaRequest;
  text: string;
  /** Overrides the configured order, so evals can compare strategies on one server. */
  strategies?: readonly DeciderId[];
  /** Overrides the `intentRouting` model step for the LLM decider. */
  connectorId?: string;
  abortSignal?: AbortSignal;
}

export interface IntentRouter {
  classify: (params: ClassifyMentionParams) => Promise<IntentDecision>;
}

/** Classifies Slack mentions as an ask or an investigation with the configured deciders. */
export const createIntentRouter = ({
  config,
  logger,
  getServices,
}: {
  config: IntentRouterConfig;
  logger: Logger;
  /** Throws until the plugin has started. */
  getServices: () => IntentRouterServices;
}): IntentRouter => {
  const examplesIndex = createIntentExamplesIndex({
    getEsClient: () => getServices().esClient,
    inferenceId: config.vector.inference_id,
    logger,
  });
  const decisionAvailability = createDecisionAvailability();

  return {
    classify: ({ request, text, strategies = config.strategies, connectorId, abortSignal }) => {
      const { esClient, inference, savedObjects, uiSettings } = getServices();
      const deciders: Partial<Record<DeciderId, Decider>> = {
        vector: createVectorDecider({ esClient, examplesIndex, config: config.vector }),
      };
      if (inference) {
        const inferenceClient = inference.getClient({ request });
        deciders.decision = createDecisionDecider({
          inferenceClient,
          availability: decisionAvailability,
          config: config.decision,
        });
        deciders.llm = createLlmDecider({
          inferenceClient,
          resolveConnectorId: () =>
            resolveNightshiftModelForRequest({
              request,
              inference,
              savedObjects,
              uiSettings,
              step: 'intentRouting',
              requestedId: connectorId,
            }),
          config: config.llm,
        });
      }
      return classifyIntent({
        text,
        strategies,
        deciders,
        timeoutMs: config.timeout_ms,
        abortSignal,
        logger,
      });
    },
  };
};
