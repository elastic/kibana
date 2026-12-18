/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import type { HttpHandler } from '@kbn/core/public';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  ALERTS_INDEX,
  ALERT_ANALYSIS_LIBRARY_TEMPLATE_FILE,
  ALERT_ANALYSIS_WORKFLOW_ID,
  ALERT_ANALYSIS_WORKFLOW_SETTINGS_ROUTE,
  LIBRARY_EVAL_WORKFLOW_NAME,
  EVAL_TAG_PREFIX,
  SECURITY_SOLUTION_INTERNAL_API_VERSION,
  WORKFLOWS_API_VERSION,
  WORKFLOW_LIBRARY_INSTALL_ROUTE,
} from './constants';

/** The HTTP status of a failed `fetch`: a `KbnClientRequesterError` has it, or its cause does. */
const statusOf = (error: unknown): number | undefined => {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  if ('status' in error && typeof error.status === 'number') {
    return error.status;
  }
  return 'cause' in error ? statusOf(error.cause) : undefined;
};

const isNotFound = (error: unknown): boolean => statusOf(error) === 404;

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
  tagPrefix?: string;
  /** Close false positives inside the confidence range. Off by default so evals never mutate status. */
  autoCloseEnabled?: boolean;
  autoCloseConfidenceScoreMinThreshold?: number;
  autoCloseConfidenceScoreMaxThreshold?: number;
}): Promise<void> => {
  log.info(
    `Configuring alert-analysis workflow settings (connectorId=${connectorId}, agentId=${agentId}, usePrompt=${usePrompt}, tagPrefix=${tagPrefix}, autoCloseEnabled=${autoCloseEnabled})`
  );

  if (ALERT_ANALYSIS_LIBRARY_TEMPLATE_FILE) {
    // The library copy reads no space setting: its settings are the values it is installed with.
    // The install makes the same workflow id each time, so the one from the last run goes first.
    // Only the workflow name differs from the template, so this id is the eval's own.
    const yaml = readFileSync(ALERT_ANALYSIS_LIBRARY_TEMPLATE_FILE, 'utf8').replace(
      /^name: .*$/m,
      `name: "${LIBRARY_EVAL_WORKFLOW_NAME}"`
    );
    await fetch(`/api/workflows/workflow/${ALERT_ANALYSIS_WORKFLOW_ID}?force=true`, {
      method: 'DELETE',
      version: WORKFLOWS_API_VERSION,
      headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
    }).catch((error: unknown) => {
      // Nothing to delete on the first run. Any other error leaves the old workflow in place.
      if (!isNotFound(error)) {
        throw error;
      }
    });
    const { workflowId } = await fetch<{ workflowId: string }>(WORKFLOW_LIBRARY_INSTALL_ROUTE, {
      method: 'POST',
      version: SECURITY_SOLUTION_INTERNAL_API_VERSION,
      headers: { 'elastic-api-version': SECURITY_SOLUTION_INTERNAL_API_VERSION },
      body: JSON.stringify({
        yaml,
        values: {
          'use-prompt': usePrompt,
          'connector-id': connectorId,
          'agent-id': agentId,
          'create-conversation': false,
          'auto-close-enabled': autoCloseEnabled,
          'auto-close-min-threshold': autoCloseConfidenceScoreMinThreshold,
          'auto-close-max-threshold': autoCloseConfidenceScoreMaxThreshold,
          'tag-prefix': tagPrefix,
        },
      }),
    });
    // The suite runs `ALERT_ANALYSIS_WORKFLOW_ID`. If the install gave another id, that workflow
    // still exists and would run with the settings of an earlier scenario.
    if (workflowId !== ALERT_ANALYSIS_WORKFLOW_ID) {
      throw new Error(
        `Installing the library template made workflow "${workflowId}", but the suite runs "${ALERT_ANALYSIS_WORKFLOW_ID}"`
      );
    }
    return;
  }

  await fetch(ALERT_ANALYSIS_WORKFLOW_SETTINGS_ROUTE, {
    method: 'PUT',
    version: SECURITY_SOLUTION_INTERNAL_API_VERSION,
    headers: { 'elastic-api-version': SECURITY_SOLUTION_INTERNAL_API_VERSION },
    body: JSON.stringify({
      workflowEnabled: true,
      connectorId,
      agentId,
      createConversation: false,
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
 */
export const ensureAlertsIndex = async (esClient: EsClient): Promise<void> => {
  if (await esClient.indices.existsAlias({ name: ALERTS_INDEX })) {
    return;
  }
  await esClient.indices.create({
    index: '.internal.alerts-security.alerts-default-000001',
    aliases: { [ALERTS_INDEX]: { is_write_index: true } },
  });
};
