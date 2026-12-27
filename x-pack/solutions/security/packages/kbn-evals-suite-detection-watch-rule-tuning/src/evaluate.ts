/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { evaluate as base, selectEvaluators, tags } from '@kbn/evals';
import type { EsClient } from '@kbn/scout';
import type { ConnectorPinClient, InferenceSettingsClient } from './model_attribution';
import { withPinnedInferenceFeatures, withPinnedWorkflowConnector } from './model_attribution';
import { withRestoredRuleTuningWorker } from './worker_identity';

/**
 * Extends the base `@kbn/evals` fixture with an auto, worker-scoped pin of the
 * space-default AI connector.
 *
 * The tuning review's `diagnose_rule` step is an `ai.agent` step whose
 * manual-trigger schema rejects extra inputs (`additionalProperties: false`), so
 * the connector cannot be passed per run — the step resolves
 * `genAiSettings:defaultAIConnector` server-side. Without this pin the workflow
 * runs the stack's own default connector while `evals start --model <connector>`
 * stamps `task_model` with the eval connector, and every score doc of this suite
 * attributes its numbers to a model the workflow never called.
 *
 * The pin is verified by read-back (and again against the run's own chat spans in
 * `assertWorkflowModelMatches`), so a pin that does not stick fails the run
 * instead of silently mis-attributing it.
 *
 * Both pins put the previously saved values back when the worker ends.
 *
 * Everything else (executorClient, inferenceClient, connector, evaluators, log)
 * comes from the base fixture unchanged.
 */
export const evaluate = base.extend<
  {},
  {
    pinnedWorkflowConnector: string;
    pinnedInferenceFeatures: string[];
    restoredWorker: void;
    traceEsClient: EsClient;
  }
>({
  // Agent Builder child spans are exported to local ES via ElasticsearchOtlpExporter,
  // not to the golden cluster TRACING_ES_URL points at.
  traceEsClient: [
    async ({ esClient, log }, use) => {
      log.info('[traceEsClient] using local Scout ES for agent-builder traces');
      await use(esClient);
    },
    { scope: 'worker' },
  ],
  // The tuning workflow's agent steps resolve their model through Model Management features that
  // ignore the space default (alertzero_* tiers set `ignoreGlobalDefault`), so the connector pin
  // below does not reach them.
  pinnedInferenceFeatures: [
    async ({ kbnClient, connector, log }, use) => {
      await withPinnedInferenceFeatures(
        { kbnClient: kbnClient as unknown as InferenceSettingsClient, connector, log },
        use
      );
    },
    { scope: 'worker', auto: true },
  ],
  pinnedWorkflowConnector: [
    async ({ kbnClient, connector, log }, use) => {
      await withPinnedWorkflowConnector(
        { kbnClient: kbnClient as unknown as ConnectorPinClient, connector, log },
        use
      );
    },
    { scope: 'worker', auto: true },
  ],
  // Each run binds the rule-tuning worker; this puts the stack's own settings back afterwards.
  restoredWorker: [
    async ({ fetch, log }, use) => {
      await withRestoredRuleTuningWorker({ fetch, log }, () => use());
    },
    { scope: 'worker', auto: true },
  ],
});

export { tags, selectEvaluators };
