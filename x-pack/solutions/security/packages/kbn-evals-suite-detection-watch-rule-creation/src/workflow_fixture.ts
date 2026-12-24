/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under the
 * Elastic License 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getInferenceEndpointId, inferenceEndpointExists, type EvalConnector } from '@kbn/evals';
import { isEqual } from 'lodash';
import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import { ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID } from '@kbn/alertzero-common';
import {
  RULE_CREATION_WORKFLOW_ID,
  WORKFLOWS_API_VERSION,
  DRAFT_STEP_ID,
  DRAFT_STEP_TYPE,
  DRAFT_READY_STEP_ID,
  INFERENCE_SETTINGS_PATH,
  PREVIEW_STEP_ID,
  PROPOSE_STEP_ID,
  SEARCH_INFERENCE_ENDPOINTS_API_VERSION,
} from './constants';

// The model connector (used by the workflow's draft step) is not checked here — if it is
// misconfigured the workflow execution will fail loudly on its own. Only the judge connector
// can fail silently: a missing judge causes LLM evaluators to return N/A with no obvious error.
export const ensureJudgeConnectorAccessible = async ({
  fetch,
  connector,
  log,
}: {
  fetch: HttpHandler;
  connector: EvalConnector;
  log: ToolingLog;
}): Promise<void> => {
  const inferenceId = getInferenceEndpointId(connector);
  if (!inferenceId) {
    throw new Error(
      `AI connector "${connector.name}" (${connector.id}) is not an inference endpoint. This suite only supports inference endpoints`
    );
  }

  log.info(
    `Verifying inference endpoint ${inferenceId} for AI connector: ${connector.name} (${connector.id})`
  );
  try {
    const exists = await inferenceEndpointExists({ fetch, inferenceId });
    if (!exists) {
      throw new Error(`inference endpoint ${inferenceId} does not exist`);
    }
    log.info('AI connector is accessible — proceeding with eval run');
  } catch (err) {
    throw new Error(
      `Inference endpoint [${inferenceId}] for AI connector "${connector.name}" (${connector.id}) is not accessible. ` +
        `Original error: ${err instanceof Error ? err.message : String(err)}`
    );
  }
};

/**
 * The step names the client and evaluators address. The managed workflow's yaml is the source of
 * truth — this pins the contract the suite depends on so renaming a step in the yaml fails setup
 * here instead of surfacing as opaque timeouts in every downstream lookup.
 */
/**
 * Prompt clauses the scored evaluators depend on. Kept as loose patterns: this asserts the
 * behaviour contract is present, not the exact wording (the wording itself is pinned by
 * workflow_contract.test.ts against the checked-in definition).
 */
export const REQUIRED_STEP_IDS = [
  DRAFT_STEP_ID,
  DRAFT_READY_STEP_ID,
  PREVIEW_STEP_ID,
  PROPOSE_STEP_ID,
] as const;

/**
 * Parses the installed workflow's top-level steps out of its yaml without a yaml dependency:
 * every `  - name: <id>` under the `steps:` key is a step declaration, and the `    type:` line
 * after it is its type. Any non-indented line moves the cursor to that top-level key, so
 * `- name:` items under `outputs:` or `triggers:` are never collected.
 */
export const parseSteps = (yaml: string): Map<string, string | undefined> => {
  const steps = new Map<string, string | undefined>();
  let inSteps = false;
  let current: string | undefined;
  for (const line of yaml.split('\n')) {
    const name = /^ {2}- name: (.+)$/.exec(line);
    const type = /^ {4}type: (.+)$/.exec(line);
    if (/^\S/.test(line)) {
      inSteps = /^steps:/.test(line);
      current = undefined;
    } else if (inSteps && name) {
      current = name[1].trim();
      steps.set(current, undefined);
    } else if (inSteps && current && type && steps.get(current) === undefined) {
      steps.set(current, type[1].trim());
    }
  }
  return steps;
};

/**
 * Asserts the managed rule-creation workflow the alertzero plugin installs at start is present, and
 * returns its yaml.
 *
 * This deliberately does NOT create the workflow. The eval must measure the artifact production
 * ships — if the suite carried its own copy of the yaml, or created one on the fly, it would score
 * green against a document that no user ever runs while the real workflow regressed unobserved.
 * A missing workflow is an environment failure and should fail loudly here rather than surface as
 * mystery zeroes across every evaluator.
 */
export const assertWorkflowInstalled = async ({
  fetch,
  log,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
}): Promise<{ yaml: string }> => {
  log.info(`Checking managed workflow: ${RULE_CREATION_WORKFLOW_ID}`);
  let workflow: { yaml: string };
  try {
    workflow = await fetch<{ yaml: string }>(
      `/api/workflows/workflow/${RULE_CREATION_WORKFLOW_ID}`,
      {
        method: 'GET',
        version: WORKFLOWS_API_VERSION,
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
      }
    );
    log.info('Managed workflow is installed — proceeding with eval run');
  } catch (err) {
    throw new Error(
      `Managed workflow "${RULE_CREATION_WORKFLOW_ID}" is not installed. It is installed at ` +
        `plugin start by the alertzero plugin (installStatic / ALERTZERO_WATCH_WORKFLOW_IDS), so this ` +
        `usually means the alertzero plugin is disabled or the Workflows feature is unavailable. ` +
        `This suite does not create the workflow itself: it must measure the workflow that ships. ` +
        `Original error: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // The installed document must still expose the step ids the client and evaluators
  // address by name. A rename in the managed yaml previously surfaced downstream as an
  // opaque "step not found in waiting state" poll timeout, not a setup failure.
  const steps = parseSteps(workflow.yaml);
  const stepNames = [...steps.keys()];
  const missing = REQUIRED_STEP_IDS.filter((id) => !steps.has(id));
  if (missing.length > 0) {
    throw new Error(
      `Managed workflow "${RULE_CREATION_WORKFLOW_ID}" no longer declares step(s) ` +
        `${missing.join(', ')} (found: ${stepNames.join(', ')}). The eval client and evaluators ` +
        `address steps by id — update the step ids in src/constants.ts when ` +
        `the managed yaml renames them.`
    );
  }

  // The client parses the draft step's own output, so an older workflow with the same step
  // names would run, spend tokens and score as empty drafts.
  const draftType = steps.get(DRAFT_STEP_ID);
  if (draftType !== DRAFT_STEP_TYPE) {
    throw new Error(
      `Managed workflow "${RULE_CREATION_WORKFLOW_ID}" drafts with a ${draftType} step, not ` +
        `${DRAFT_STEP_TYPE}. The stack runs another version of the workflow than this suite expects.`
    );
  }

  return workflow;
};

interface InferenceFeatureSetting {
  feature_id: string;
  endpoints: Array<{ id: string; parameters?: Record<string, unknown> }>;
}

const inferenceSettingsHeaders = {
  'elastic-api-version': SEARCH_INFERENCE_ENDPOINTS_API_VERSION,
};

const readFeatures = async (fetch: HttpHandler): Promise<InferenceFeatureSetting[]> => {
  const { data } = await fetch<{ data: { features: InferenceFeatureSetting[] } }>(
    INFERENCE_SETTINGS_PATH,
    { method: 'GET', headers: inferenceSettingsHeaders }
  );
  return data.features;
};

/** Replaces the frontier feature's entry only, so a suite pinning another feature on the same stack keeps its pin. */
const writeFrontier = async (
  fetch: HttpHandler,
  entry: InferenceFeatureSetting | undefined
): Promise<void> => {
  const others = (await readFeatures(fetch)).filter(
    ({ feature_id: id }) => id !== ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID
  );
  await fetch(INFERENCE_SETTINGS_PATH, {
    method: 'PUT',
    headers: inferenceSettingsHeaders,
    body: JSON.stringify({ features: entry ? [...others, entry] : others }),
  });
};

/**
 * Makes the subject model draft the rule. `draft_creation` takes its model from the
 * `alertzero_frontier` feature, which has product defaults, so without this `--model` has no
 * effect. Returns the endpoint the draft must report and a function that restores the setting.
 */
export const pinDraftModel = async ({
  fetch,
  log,
  connector,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  connector: EvalConnector;
}): Promise<{ inferenceId: string; restore: () => Promise<void> }> => {
  const inferenceId = getInferenceEndpointId(connector);
  if (!inferenceId) {
    throw new Error(
      `Connector "${connector.name}" (${connector.id}) is not an inference endpoint. The draft ` +
        `takes its model from an inference feature, so this suite needs one.`
    );
  }
  const previous = (await readFeatures(fetch)).find(
    ({ feature_id: id }) => id === ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID
  );
  if (previous) {
    log.warning(
      `${ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID} is already set to ${JSON.stringify(
        previous.endpoints
      )}. The suite restores it at the end. If a killed eval run left it, remove it in the ` +
        `inference settings.`
    );
  }
  log.info(`Pinning ${ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID} to ${inferenceId}`);
  const pinned: InferenceFeatureSetting = {
    feature_id: ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID,
    endpoints: [{ id: inferenceId }],
  };
  await writeFrontier(fetch, pinned);
  const restore = async () => {
    const current = (await readFeatures(fetch)).find(
      ({ feature_id: id }) => id === ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID
    );
    // Any edit, such as a new reasoning effort on the same endpoint, is someone else's to keep.
    if (!isEqual(current, pinned)) {
      log.warning(
        `${ALERTZERO_FRONTIER_INFERENCE_FEATURE_ID} changed during the run, so it is left as is`
      );
      return;
    }
    await writeFrontier(fetch, previous);
  };
  return { inferenceId, restore };
};
