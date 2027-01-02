/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { EsClient } from '@kbn/scout';
import type { ToolingLog } from '@kbn/tooling-log';
import type { BulkInstallPackagesResponse } from '@kbn/fleet-plugin/common';
import { getInferenceEndpointId, type EvalConnector } from '@kbn/evals';
import {
  ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
  ALERTZERO_ENABLED_SETTING_ID,
} from '@kbn/alertzero-common';
import {
  AI_INDEX_NAME,
  COVERAGE_CHECK_STEP_ID,
  COVERAGE_REVIEW_WORKFLOW_ID,
  EVAL_INDICATOR_TAG,
  FLEET_API_VERSION,
  EVAL_SPACE_ID,
  FLEET_BULK_INSTALL_PATH,
  INVESTIGATION_STEP_ID,
  PREBUILT_RULES_PACKAGE,
  SEARCH_INFERENCE_ENDPOINTS_API_VERSION,
  WORKFLOWS_API_VERSION,
} from './constants';
import { RuleLookup } from './rule_evidence';

interface CoverageCleanupClient {
  deleteByQuery: OmitThisParameter<EsClient['deleteByQuery']>;
}

/**
 * Fails when the installed coverage review is missing or no longer has a step the client reads.
 * The suite does not create the workflow: it must measure the document that the plugin installs.
 */
const assertWorkflowInstalled = async ({
  fetch,
  log,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
}): Promise<void> => {
  let yaml: string;
  try {
    ({ yaml } = await fetch<{ yaml: string }>(
      `/api/workflows/workflow/${COVERAGE_REVIEW_WORKFLOW_ID}`,
      {
        method: 'GET',
        headers: { 'elastic-api-version': WORKFLOWS_API_VERSION },
      }
    ));
  } catch (err) {
    throw new Error(
      `Managed workflow "${COVERAGE_REVIEW_WORKFLOW_ID}" is not installed. The alertzero plugin ` +
        `installs it at start, so the plugin or the Workflows feature is probably disabled. ` +
        `Original error: ${String(err)}`
    );
  }
  const missingSteps = [COVERAGE_CHECK_STEP_ID, INVESTIGATION_STEP_ID].filter(
    (stepId) => !new RegExp(`^ {2}- name: ${stepId}$`, 'm').test(yaml)
  );
  if (missingSteps.length > 0) {
    throw new Error(
      `Managed workflow "${COVERAGE_REVIEW_WORKFLOW_ID}" has no step ${missingSteps.join(', ')}. ` +
        `Update the step ids in src/constants.ts when the yaml renames a step.`
    );
  }
  log.info(`Managed workflow ${COVERAGE_REVIEW_WORKFLOW_ID} is installed`);
};

/** The prebuilt rules catalog that `security.find_prebuilt_rules` searches comes from this package. */
const installPrebuiltRulesPackage = async ({
  fetch,
  log,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
}): Promise<void> => {
  const name = PREBUILT_RULES_PACKAGE;
  log.info(`Installing the latest ${name} (prebuilt rules catalog)`);
  const { items } = await fetch<BulkInstallPackagesResponse>(FLEET_BULK_INSTALL_PATH, {
    method: 'POST',
    headers: { 'elastic-api-version': FLEET_API_VERSION },
    body: JSON.stringify({ packages: [name], force: false }),
  });
  const item = items?.find((candidate) => candidate.name === name);
  if (!item) {
    throw new Error(`Fleet returned no install result for ${name}`);
  }
  if ('error' in item) {
    throw new Error(`Fleet could not install ${name} (${item.statusCode}): ${item.error}`);
  }
  log.info(`Prebuilt rules catalog: ${name} ${item.version}`);
};

/**
 * An expected rule that is already installed changes the correct verdict from
 * `prebuilt_available` to `covered_enabled` or `covered_disabled`. Fail before any run
 * instead of scoring a correct answer as wrong.
 */
const assertCatalogRulesAvailable = async ({
  fetch,
  ruleIds,
}: {
  fetch: HttpHandler;
  ruleIds: readonly string[];
}): Promise<void> => {
  const installed: string[] = [];
  const missing: string[] = [];
  const rules = new RuleLookup(fetch);
  for (const ruleId of new Set(ruleIds)) {
    const rule = await rules.find(ruleId);
    if (rule?.source === 'installed') {
      installed.push(ruleId);
    }
    if (!rule) {
      missing.push(ruleId);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `Rules missing from the ${PREBUILT_RULES_PACKAGE} catalog: ${missing.join(', ')}. ` +
        `Elastic may have deprecated them. Update the datasets to the rules that replace them.`
    );
  }
  if (installed.length > 0) {
    throw new Error(
      `Rules the dataset expects in the prebuilt catalog are already installed: ${installed.join(
        ', '
      )}. Delete them, or use a fresh stack.`
    );
  }
};

interface InferenceFeatureSetting {
  feature_id: string;
  endpoints: Array<{ id: string; parameters?: Record<string, unknown> }>;
}

const INFERENCE_SETTINGS_PATH = '/internal/search_inference_endpoints/settings';
const inferenceSettingsHeaders = {
  'elastic-api-version': SEARCH_INFERENCE_ENDPOINTS_API_VERSION,
};

const putInferenceSettings = async (
  fetch: HttpHandler,
  features: InferenceFeatureSetting[]
): Promise<void> => {
  await fetch(INFERENCE_SETTINGS_PATH, {
    method: 'PUT',
    headers: inferenceSettingsHeaders,
    body: JSON.stringify({ features }),
  });
};

/**
 * Makes the subject model run the check. The `coverage_check` step takes its model from the
 * `alertzero_efficient` feature, and that feature has product defaults (GPT-6 Luna first), so
 * without this the `--model` flag has no effect. Returns the inference endpoint id the check
 * must report, and a function that restores the previous settings.
 */
const pinCoverageCheckModel = async ({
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
      `Connector "${connector.name}" (${connector.id}) is not an inference endpoint. The ` +
        `coverage check takes its model from an inference feature, so this suite needs one.`
    );
  }

  const { data } = await fetch<{
    data: { features: InferenceFeatureSetting[] };
  }>(INFERENCE_SETTINGS_PATH, {
    method: 'GET',
    headers: inferenceSettingsHeaders,
  });
  const previous = data.features;
  const pinned = previous.find(
    ({ feature_id: featureId }) => featureId === ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID
  );
  if (pinned) {
    // A run that was killed before its teardown leaves its pin, and this run restores it.
    log.warning(
      `${ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID} is already set to ${JSON.stringify(
        pinned.endpoints
      )}. The suite restores this value at the end. If an earlier eval run left it, ` +
        `remove it in the inference settings.`
    );
  }

  log.info(`Pinning ${ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID} to ${inferenceId}`);
  await putInferenceSettings(fetch, [
    ...previous.filter(
      ({ feature_id: featureId }) => featureId !== ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID
    ),
    {
      feature_id: ALERTZERO_EFFICIENT_INFERENCE_FEATURE_ID,
      endpoints: [{ id: inferenceId }],
    },
  ]);

  return { inferenceId, restore: () => putInferenceSettings(fetch, previous) };
};

const UI_SETTINGS_PATH = `/s/${EVAL_SPACE_ID}/internal/kibana/settings`;

const setUiSetting = async (fetch: HttpHandler, key: string, value: unknown): Promise<void> => {
  await fetch(UI_SETTINGS_PATH, {
    method: 'POST',
    body: JSON.stringify({ changes: { [key]: value } }),
  });
};

/**
 * The review opens its investigation through an AlertZero route, and AlertZero routes answer 404
 * while the setting is off, which is the default. Returns a function that restores the
 * previous value. A `null` value removes the user value.
 */
const enableAlertZero = async ({
  fetch,
  log,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
}): Promise<() => Promise<void>> => {
  const { settings } = await fetch<{
    settings: Record<string, { userValue?: unknown; isOverridden?: boolean }>;
  }>(UI_SETTINGS_PATH, { method: 'GET' });
  const setting = settings[ALERTZERO_ENABLED_SETTING_ID];
  // A stack can pin the setting in kibana.yml, and then the API refuses every write.
  if (setting?.isOverridden) {
    if (setting.userValue !== true) {
      throw new Error(`${ALERTZERO_ENABLED_SETTING_ID} is pinned off in kibana.yml`);
    }
    return async () => {};
  }
  const previous = setting?.userValue ?? null;
  log.info(`Turning on ${ALERTZERO_ENABLED_SETTING_ID} in space ${EVAL_SPACE_ID}`);
  await setUiSetting(fetch, ALERTZERO_ENABLED_SETTING_ID, true);
  return () => setUiSetting(fetch, ALERTZERO_ENABLED_SETTING_ID, previous);
};

/**
 * Removes the indicators that a killed run left behind. A pending indicator in the AI index is
 * work for the Detection Watch sweep, so a leftover would start real reviews on this stack.
 */
const removeLeftoverIndicators = async ({
  esClient,
  log,
}: {
  esClient: CoverageCleanupClient;
  log: ToolingLog;
}): Promise<void> => {
  const { deleted = 0 } = await esClient.deleteByQuery({
    index: AI_INDEX_NAME,
    ignore_unavailable: true,
    conflicts: 'proceed',
    refresh: true,
    query: { term: { tags: EVAL_INDICATOR_TAG } },
  });
  if (deleted > 0) {
    log.warning(`Removed ${deleted} indicators that an earlier eval run left behind`);
  }
};

/**
 * Prepares the stack before any example runs. Returns the inference endpoint id the check
 * must run on, and the cleanup.
 */
export const prepareCoverageEnvironment = async ({
  fetch,
  esClient,
  log,
  connector,
  expectedPrebuiltRuleIds,
}: {
  fetch: HttpHandler;
  esClient: CoverageCleanupClient;
  log: ToolingLog;
  connector: EvalConnector;
  expectedPrebuiltRuleIds: readonly string[];
}): Promise<{ inferenceId: string; cleanup: () => Promise<void> }> => {
  await assertWorkflowInstalled({ fetch, log });
  await removeLeftoverIndicators({ esClient, log });
  await installPrebuiltRulesPackage({ fetch, log });
  await assertCatalogRulesAvailable({
    fetch,
    ruleIds: expectedPrebuiltRuleIds,
  });
  const restoreAlertZero = await enableAlertZero({ fetch, log });
  try {
    const { inferenceId, restore } = await pinCoverageCheckModel({
      fetch,
      log,
      connector,
    });
    return {
      inferenceId,
      cleanup: async () => {
        await Promise.all([restore(), restoreAlertZero()]);
      },
    };
  } catch (err) {
    await restoreAlertZero();
    throw err;
  }
};
