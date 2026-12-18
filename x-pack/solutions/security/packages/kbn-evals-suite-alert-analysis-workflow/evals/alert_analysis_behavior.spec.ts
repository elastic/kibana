/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Behavior baseline for the alert-analysis workflow, on the standalone and the Worker path.
 *
 * The classification spec grades the verdict only. This spec records everything that a standalone
 * run does to an alert: the verdict, the verdict note, the workflow tags, the close, and the
 * workflow output. It runs a fixed matrix of scenarios (true positive, false positive and
 * inconclusive alerts; agent and prompt; auto-close on and off; default and custom tag prefix) and
 * appends one JSON line per run to `ALERT_ANALYSIS_BEHAVIOR_OUT`
 * (default `target/alert_analysis_behavior/<workflow id>.jsonl`).
 *
 * Run it against a copy of the workflow with `ALERT_ANALYSIS_EVAL_WORKFLOW_ID` and compare the
 * files. Evaluators check that the side effects follow from the verdict and the settings, so a
 * copy that drops a tag, a note or the close fails even when the model answers differently.
 *
 * For AlertZero's copy (`system-security-floor-alert-analysis`) the spec runs the Worker scenarios
 * alone, routes the model under test through the `alertzero_template_models` feature, and passes
 * the auto-close and prefix values as inputs of the run.
 */

import { randomUUID } from 'crypto';
import { appendFileSync, mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import type { HttpHandler } from '@kbn/core/public';
import { tags } from '@kbn/scout';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import { selectEvaluators, type EvaluationDataset, type Example } from '@kbn/evals';
import { evaluate } from '../src/evaluate';
import { runAlertAnalysisWorkflow, type ClassificationMethod } from '../src/workflow_task';
import { overrideInferenceFeature } from '../src/inference_override';
import { configureAlertAnalysisWorkflow, ensureAlertsIndex } from '../src/space_config';
import { deleteAlertNotes, readAlertSideEffects } from '../src/behavior_readback';
import {
  esqlEvidenceCited,
  sideEffectsConsistent,
  verdictMatchesLabel,
  type BehaviorExpected,
  type BehaviorRecord,
  type BehaviorSettings,
} from '../src/behavior_evaluators';
import {
  ALERT_ANALYSIS_EVAL_ALERTS,
  ESQL_EVIDENCE_ALERT,
  INCONCLUSIVE_ALERT,
} from '../src/synthetic_alerts';
import {
  ALERTS_INDEX,
  ALERT_ANALYSIS_LIBRARY_TEMPLATE_FILE,
  ALERT_ANALYSIS_WORKFLOW_ID,
  EVAL_TAG_PREFIX,
  TEMPLATE_MODELS_INFERENCE_FEATURE_ID,
  isFloorAlertAnalysisWorkflow,
} from '../src/constants';

const ALERT_BY_ID = new Map(
  [...ALERT_ANALYSIS_EVAL_ALERTS, INCONCLUSIVE_ALERT, ESQL_EVIDENCE_ALERT].map((alert) => [
    alert.id,
    alert,
  ])
);

const TRUE_POSITIVE_ID = 'aa-eval-tier1-ransomware';
const FALSE_POSITIVE_ID = 'aa-eval-tier4-scheduled-task';

const CUSTOM_TAG_PREFIX = 'parity-baseline';

// The model's confidence for the false positive varies between runs (0.85 to 0.9). A lower minimum
// puts it inside the auto-close range on every run, so the close path is always exercised.
const AUTO_CLOSE_MIN = 0.5;

interface Scenario {
  id: string;
  method: ClassificationMethod;
  /** `worker` calls the workflow as the Worker does: `calledByWorker` with the alerts inline. */
  path: 'standalone' | 'worker';
  settings: BehaviorSettings;
  alertIds: string[];
}

const settingsOf = (overrides: Partial<BehaviorSettings> = {}): BehaviorSettings => ({
  tagPrefix: EVAL_TAG_PREFIX,
  autoCloseEnabled: false,
  autoCloseMin: 0.9,
  autoCloseMax: 1,
  ...overrides,
});

/** Scenarios share one space setting each, so they run one after the other. */
const SCENARIOS: Scenario[] = [
  {
    id: 'agent-default-autoclose-off',
    method: 'agent',
    path: 'standalone',
    settings: settingsOf(),
    alertIds: [TRUE_POSITIVE_ID, FALSE_POSITIVE_ID, INCONCLUSIVE_ALERT.id],
  },
  {
    id: 'prompt-default-autoclose-off',
    method: 'prompt',
    path: 'standalone',
    settings: settingsOf(),
    alertIds: [TRUE_POSITIVE_ID, FALSE_POSITIVE_ID, INCONCLUSIVE_ALERT.id],
  },
  {
    id: 'agent-autoclose-on',
    method: 'agent',
    path: 'standalone',
    settings: settingsOf({ autoCloseEnabled: true, autoCloseMin: AUTO_CLOSE_MIN }),
    alertIds: [TRUE_POSITIVE_ID, FALSE_POSITIVE_ID],
  },
  {
    id: 'prompt-custom-prefix-autoclose-on',
    method: 'prompt',
    path: 'standalone',
    settings: settingsOf({
      tagPrefix: CUSTOM_TAG_PREFIX,
      autoCloseEnabled: true,
      autoCloseMin: AUTO_CLOSE_MIN,
    }),
    alertIds: [TRUE_POSITIVE_ID, FALSE_POSITIVE_ID],
  },
  {
    id: 'worker-autoclose-off',
    method: 'prompt',
    path: 'worker',
    settings: settingsOf(),
    alertIds: [TRUE_POSITIVE_ID, FALSE_POSITIVE_ID, INCONCLUSIVE_ALERT.id],
  },
  {
    id: 'worker-autoclose-on',
    method: 'prompt',
    path: 'worker',
    settings: settingsOf({ autoCloseEnabled: true, autoCloseMin: AUTO_CLOSE_MIN }),
    alertIds: [TRUE_POSITIVE_ID, FALSE_POSITIVE_ID],
  },
  {
    id: 'worker-esql-evidence',
    method: 'prompt',
    path: 'worker',
    settings: settingsOf(),
    alertIds: [ESQL_EVIDENCE_ALERT.id],
  },
  {
    id: 'worker-custom-prefix-autoclose-on',
    method: 'prompt',
    path: 'worker',
    settings: settingsOf({
      tagPrefix: CUSTOM_TAG_PREFIX,
      autoCloseEnabled: true,
      autoCloseMin: AUTO_CLOSE_MIN,
    }),
    alertIds: [TRUE_POSITIVE_ID, FALSE_POSITIVE_ID],
  },
];

/** The copy has no standalone path, so it is not run on the scenarios that use one. */
const SCENARIOS_FOR_WORKFLOW = isFloorAlertAnalysisWorkflow(ALERT_ANALYSIS_WORKFLOW_ID)
  ? SCENARIOS.filter(({ path }) => path === 'worker')
  : SCENARIOS;

const OUTPUT_FILE = resolve(
  process.env.ALERT_ANALYSIS_BEHAVIOR_OUT ||
    `target/alert_analysis_behavior/${ALERT_ANALYSIS_WORKFLOW_ID}.jsonl`
);

const recordToFile = (record: BehaviorRecord): void => {
  mkdirSync(dirname(OUTPUT_FILE), { recursive: true });
  appendFileSync(OUTPUT_FILE, `${JSON.stringify(record)}\n`);
};

interface BehaviorExample extends Example {
  input: { alertId: string };
  output: BehaviorExpected;
  metadata: { alertId: string; alertIndex: string; expected: string; description: string };
}

const createdAlertIds = new Set<string>();

interface RunContext {
  fetch: HttpHandler;
  log: ToolingLog;
  esClient: EsClient;
  traceEsClient?: EsClient;
}

/** Points the workflow at the model under test. Returns the function that puts the model back. */
const configureModel = async ({
  fetch,
  log,
  connectorId,
  method,
  settings,
}: Pick<RunContext, 'fetch' | 'log'> & {
  connectorId: string;
  method: ClassificationMethod;
  settings: BehaviorSettings;
}): Promise<() => Promise<void>> => {
  if (isFloorAlertAnalysisWorkflow(ALERT_ANALYSIS_WORKFLOW_ID)) {
    return overrideInferenceFeature({
      fetch,
      featureId: TEMPLATE_MODELS_INFERENCE_FEATURE_ID,
      endpointId: connectorId,
    });
  }
  await configureAlertAnalysisWorkflow({
    fetch,
    log,
    connectorId,
    agentId: agentBuilderDefaultAgentId,
    usePrompt: method === 'prompt',
    tagPrefix: settings.tagPrefix,
    autoCloseEnabled: settings.autoCloseEnabled,
    autoCloseConfidenceScoreMinThreshold: settings.autoCloseMin,
    autoCloseConfidenceScoreMaxThreshold: settings.autoCloseMax,
  });
  return async () => {};
};

const toExamples = ({ id: scenarioId, alertIds }: Scenario): BehaviorExample[] =>
  alertIds.map((alertId) => {
    const alert = ALERT_BY_ID.get(alertId);
    if (!alert) {
      throw new Error(`No synthetic alert found for id ${alertId}`);
    }
    return {
      id: `${scenarioId}:${alertId}`,
      input: { alertId },
      output: { classification: alert.expected, esqlEvidence: alert.esqlEvidence },
      metadata: {
        alertId,
        alertIndex: ALERTS_INDEX,
        expected: alert.expected,
        description: alert.description,
      },
    };
  });

const indexUniqueAlert = async ({
  esClient,
  alertId,
  alertIndex,
}: Pick<RunContext, 'esClient'> & { alertId: string; alertIndex: string }) => {
  const base = ALERT_BY_ID.get(alertId);
  if (!base) {
    throw new Error(`No synthetic alert found for id ${alertId}`);
  }

  // Unique ids per run, for the reasons given in the classification spec.
  const uniqueAlertId = `${alertId}-${randomUUID()}`;
  const uniqueRuleId = `${uniqueAlertId}-rule`;
  createdAlertIds.add(uniqueAlertId);
  const document = {
    ...base.doc,
    'kibana.alert.uuid': uniqueAlertId,
    'kibana.alert.rule.uuid': uniqueRuleId,
    'kibana.alert.rule.rule_id': uniqueRuleId,
    'process.entity_id': `entity-${uniqueAlertId}`,
    'host.id': `host-${uniqueAlertId}`,
  };
  await esClient.index({ index: alertIndex, id: uniqueAlertId, document, refresh: 'wait_for' });
  return { uniqueAlertId, document };
};

const removeAlert = async ({
  fetch,
  log,
  esClient,
  alertIndex,
  alertId,
}: Omit<RunContext, 'traceEsClient'> & { alertIndex: string; alertId: string }): Promise<void> => {
  await deleteAlertNotes({ fetch, alertId }).catch((error) =>
    log.warning(`Could not delete notes of ${alertId}: ${error}`)
  );
  await esClient
    .delete({ index: alertIndex, id: alertId, refresh: true })
    .then(() => createdAlertIds.delete(alertId))
    .catch(() => {
      // Left in createdAlertIds so afterAll sweeps it.
    });
};

const runScenarioAlert = async ({
  scenario: { id: scenarioId, method, path, settings },
  alertId,
  alertIndex,
  fetch,
  log,
  esClient,
  traceEsClient,
}: RunContext & {
  scenario: Scenario;
  alertId: string;
  alertIndex: string;
}): Promise<BehaviorRecord> => {
  const { uniqueAlertId, document } = await indexUniqueAlert({ esClient, alertId, alertIndex });
  try {
    const verdict = await runAlertAnalysisWorkflow({
      fetch,
      log,
      traceEsClient,
      alertId: uniqueAlertId,
      alertIndex,
      classificationMethod: method,
      worker:
        path === 'worker'
          ? {
              inputs: {
                autoCloseEnabled: settings.autoCloseEnabled,
                autoCloseConfidenceScoreMinThreshold: settings.autoCloseMin,
                tagPrefix: settings.tagPrefix,
              },
              documents: { [uniqueAlertId]: document },
            }
          : undefined,
    });
    const sideEffects = await readAlertSideEffects({ fetch, esClient, alertId: uniqueAlertId });
    const record: BehaviorRecord = {
      scenarioId,
      alertId: uniqueAlertId,
      method,
      path,
      settings,
      verdict,
      sideEffects,
    };
    recordToFile({ ...record, alertId });
    // The evaluators check the unique id the workflow saw.
    return record;
  } finally {
    await removeAlert({ fetch, log, esClient, alertIndex, alertId: uniqueAlertId });
  }
};

evaluate.describe(
  'Alert Analysis Workflow — standalone behavior baseline',
  { tag: [...tags.serverless.security.complete, ...tags.serverless.security.ease] },
  () => {
    evaluate.beforeAll(async ({ esClient }: { esClient: EsClient }) => {
      await ensureAlertsIndex(esClient);
    });

    evaluate.afterAll(async ({ esClient, log }: { esClient: EsClient; log: ToolingLog }) => {
      if (createdAlertIds.size === 0) {
        return;
      }
      log.info(`Deleting ${createdAlertIds.size} leftover alert-analysis behavior alerts`);
      await esClient.deleteByQuery({
        index: ALERTS_INDEX,
        query: { ids: { values: [...createdAlertIds] } },
        refresh: true,
        conflicts: 'proceed',
      });
    });

    // The library copy has no worker path, so only the standalone scenarios apply to it.
    SCENARIOS_FOR_WORKFLOW.filter(
      ({ path }) => !ALERT_ANALYSIS_LIBRARY_TEMPLATE_FILE || path === 'standalone'
    ).forEach((scenario) => {
      const { id: scenarioId, method, path, settings } = scenario;
      evaluate(
        `records the side effects of a ${path} run: ${scenarioId}`,
        async ({ executorClient, esClient, fetch, log, traceEsClient, connector }) => {
          const restoreModel = await configureModel({
            fetch,
            log,
            connectorId: connector.id,
            method,
            settings,
          });
          try {
            await executorClient.runExperiment(
              {
                metadata: { scenarioId, classificationMethod: method, path, ...settings },
                datasets: [
                  {
                    name: `security: alert-analysis-workflow-behavior (${scenarioId})`,
                    description:
                      'Runs the alert-analysis workflow on labeled synthetic alerts and records the ' +
                      'verdict, note, tags, close and output of each run.',
                    examples: toExamples(scenario),
                  } satisfies EvaluationDataset,
                ],
                task: async ({ metadata }) => {
                  const { alertId, alertIndex } = metadata as {
                    alertId: string;
                    alertIndex: string;
                  };
                  return runScenarioAlert({
                    scenario,
                    alertId,
                    alertIndex,
                    fetch,
                    log,
                    esClient,
                    traceEsClient,
                  });
                },
              },
              selectEvaluators([sideEffectsConsistent, verdictMatchesLabel, esqlEvidenceCited])
            );
          } finally {
            await restoreModel();
          }
        }
      );
    });
  }
);
