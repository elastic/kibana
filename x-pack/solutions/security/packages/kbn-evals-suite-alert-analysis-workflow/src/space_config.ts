/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  ALERTS_INDEX,
  ALERTS_INDEX_TEMPLATE,
  ALERT_ANALYSIS_WORKFLOW_SETTINGS_ROUTE,
  EVAL_TAG_PREFIX,
  SECURITY_SOLUTION_INTERNAL_API_VERSION,
} from './constants';

/**
 * Configures the current space so the managed alert-analysis workflow runs against the
 * model under test. The workflow reads these values from uiSettings at run time (via its
 * `fetch_runtime_config` step) and gates its per-alert loop on `workflowEnabled` +
 * a non-empty `connectorId`, so this must be set before any run.
 *
 * `connectorId` is pinned to the current Playwright project's connector so the workflow's
 * classification step (agent or prompt, per `usePrompt`) uses the same model the suite is
 * evaluating. Auto-close is disabled by default so the eval never mutates alert status (we only
 * read the classification verdict).
 */
export const configureAlertAnalysisWorkflow = async ({
  fetch,
  log,
  connectorId,
  agentId,
  usePrompt,
  createConversation = false,
  tagPrefix = EVAL_TAG_PREFIX,
  autoCloseEnabled = false,
  autoCloseConfidenceScoreMinThreshold = 0.9,
  autoCloseConfidenceScoreMaxThreshold = 1,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  connectorId: string;
  agentId: string;
  /** Classify with a single prompt instead of the agent. */
  usePrompt: boolean;
  /**
   * Save the agent's conversation. The trajectory evaluator finds the agent's tool calls through
   * the conversation id, which the `ai.agent` step only returns for a saved conversation.
   */
  createConversation?: boolean;
  tagPrefix?: string;
  /** Close false positives inside the confidence range. Off by default so evals never mutate status. */
  autoCloseEnabled?: boolean;
  autoCloseConfidenceScoreMinThreshold?: number;
  autoCloseConfidenceScoreMaxThreshold?: number;
}): Promise<void> => {
  log.info(
    `Configuring alert-analysis workflow settings (connectorId=${connectorId}, agentId=${agentId}, usePrompt=${usePrompt}, tagPrefix=${tagPrefix}, autoCloseEnabled=${autoCloseEnabled})`
  );

  await fetch(ALERT_ANALYSIS_WORKFLOW_SETTINGS_ROUTE, {
    method: 'PUT',
    version: SECURITY_SOLUTION_INTERNAL_API_VERSION,
    headers: { 'elastic-api-version': SECURITY_SOLUTION_INTERNAL_API_VERSION },
    body: JSON.stringify({
      workflowEnabled: true,
      connectorId,
      agentId,
      createConversation,
      usePrompt,
      autoCloseEnabled,
      autoCloseConfidenceScoreMinThreshold,
      autoCloseConfidenceScoreMaxThreshold,
      tagPrefix,
    }),
  });
};

/**
 * Makes sure the alerts alias has its real backing index before the first alert is written.
 *
 * The workflow's ES|QL queries read alert fields such as `kibana.alert.workflow_reason` that only
 * the alerts index template maps. On a fresh cluster the rule registry has not created the index
 * yet (it does so when a rule first runs), so writing to the missing alias would create a
 * dynamically mapped index instead and every run would fail on an unknown column. This creates
 * the first backing index, as the registry would.
 *
 * Kibana installs the alerts index template in the background after it reports available, so
 * the index is only created once that template exists; created earlier, it gets no mappings.
 */
export const ensureAlertsIndex = async (
  esClient: EsClient,
  {
    maxWaitMs = 120_000,
    pollIntervalMs = 2_000,
  }: { maxWaitMs?: number; pollIntervalMs?: number } = {}
): Promise<void> => {
  if (await esClient.indices.existsAlias({ name: ALERTS_INDEX })) {
    return;
  }
  const deadline = Date.now() + maxWaitMs;
  while (!(await esClient.indices.existsIndexTemplate({ name: ALERTS_INDEX_TEMPLATE }))) {
    if (Date.now() >= deadline) {
      throw new Error(
        `Index template ${ALERTS_INDEX_TEMPLATE} was not installed within ${maxWaitMs}ms; refusing to create ${ALERTS_INDEX} without its mappings`
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  // Kibana may have created the index itself while we waited.
  if (await esClient.indices.existsAlias({ name: ALERTS_INDEX })) {
    return;
  }
  await esClient.indices.create({
    index: '.internal.alerts-security.alerts-default-000001',
    aliases: { [ALERTS_INDEX]: { is_write_index: true } },
  });
};
