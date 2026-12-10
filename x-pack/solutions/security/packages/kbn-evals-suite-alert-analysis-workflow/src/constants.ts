/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Shared constants for the alert-analysis managed workflow eval suite.
 *
 * The route paths, workflow id, and API versions are intentionally inlined here
 * (rather than imported from `@kbn/security-solution-plugin` / `@kbn/workflows/managed`)
 * to keep this functional-tests package free of a runtime dependency on the security
 * solution plugin. They mirror:
 *   - SECURITY_ALERT_ANALYSIS_WORKFLOW_ID (@kbn/workflows/managed)
 *   - ALERT_ANALYSIS_WORKFLOW_SETTINGS_ROUTE (security_solution common)
 *   - API_VERSION (workflows_management route constants)
 */

/** Alias the synthetic alerts are indexed into. Same alias the shipped workflow reads. */
export const ALERTS_INDEX = '.alerts-security.alerts-default';

/** Managed workflow id installed globally by the security solution plugin. */
export const DEFAULT_ALERT_ANALYSIS_WORKFLOW_ID = 'system-security-alert-analysis';

/**
 * AlertZero's own copy of the workflow.
 * Mirrors ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID (@kbn/workflows/managed).
 */
export const ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID = 'system-security-floor-alert-analysis';

/**
 * Path of the workflow library template, in `ALERT_ANALYSIS_EVAL_LIBRARY_TEMPLATE_FILE`. When it
 * is set, each run installs that template with the scenario's settings as install values, instead
 * of writing the space's Alert Analysis settings, and runs the workflow that the install creates.
 */
export const ALERT_ANALYSIS_LIBRARY_TEMPLATE_FILE =
  process.env.ALERT_ANALYSIS_EVAL_LIBRARY_TEMPLATE_FILE || undefined;

/**
 * The eval installs the template under its own name, so that it only ever deletes the workflow it
 * installed and never one that a user installed from the library under the template's own name.
 */
export const LIBRARY_EVAL_WORKFLOW_NAME = 'Alert Analysis Eval';

/** The id that installing the library template gives its workflow (it comes from the name). */
export const LIBRARY_ALERT_ANALYSIS_WORKFLOW_ID = 'alert-analysis-eval';

/**
 * Workflow the suite runs. Set `ALERT_ANALYSIS_EVAL_WORKFLOW_ID` to run the same suite against a
 * copy of the workflow, so that its results compare with the baseline of the original.
 */
export const ALERT_ANALYSIS_WORKFLOW_ID =
  process.env.ALERT_ANALYSIS_EVAL_WORKFLOW_ID ||
  (ALERT_ANALYSIS_LIBRARY_TEMPLATE_FILE
    ? LIBRARY_ALERT_ANALYSIS_WORKFLOW_ID
    : DEFAULT_ALERT_ANALYSIS_WORKFLOW_ID);

/**
 * Extra workflow inputs for each run, as a JSON object in `ALERT_ANALYSIS_EVAL_WORKFLOW_INPUTS`.
 * They merge into the run inputs; the `event` input of the suite always wins.
 */
export const parseWorkflowInputs = (raw: string | undefined): Record<string, unknown> => {
  if (!raw) {
    return {};
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('ALERT_ANALYSIS_EVAL_WORKFLOW_INPUTS must be a JSON object');
  }
  return parsed as Record<string, unknown>;
};

export const isFloorAlertAnalysisWorkflow = (workflowId: string): boolean =>
  workflowId === ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID;

/**
 * The inputs that mark a run as the Worker's. The original needs `calledByWorker`; the copy
 * rejects it as an undeclared input, because every run of it is a Worker run.
 */
export const workerFlagInputs = (workflowId: string): { calledByWorker?: true } =>
  isFloorAlertAnalysisWorkflow(workflowId) ? {} : { calledByWorker: true };

export const ALERT_ANALYSIS_WORKFLOW_INPUTS = parseWorkflowInputs(
  process.env.ALERT_ANALYSIS_EVAL_WORKFLOW_INPUTS
);

/** Public workflows_management API version (`Elastic-Api-Version` header). */
export const WORKFLOWS_API_VERSION = '2023-10-31';

/** Internal security_solution alert-analysis-workflow settings route. */
export const ALERT_ANALYSIS_WORKFLOW_SETTINGS_ROUTE =
  '/internal/security_solution/alert_analysis_workflow/settings';

/** Internal inference settings route, which maps a model feature to an endpoint. */
export const INFERENCE_SETTINGS_ROUTE = '/internal/search_inference_endpoints/settings';

/** Internal inference settings API version (`Elastic-Api-Version` header). */
export const INFERENCE_SETTINGS_API_VERSION = '1';

/**
 * The feature whose saved model the classification step uses first, so the model under test goes
 * here. Keep in sync with ALERTZERO_TEMPLATE_INFERENCE_FEATURE_ID in @kbn/alertzero-common.
 */
export const TEMPLATE_MODELS_INFERENCE_FEATURE_ID = 'alertzero_template_models';

/** Internal route that installs a workflow library template from its YAML. */
export const WORKFLOW_LIBRARY_INSTALL_ROUTE = '/internal/workflows/library/templates/install';

/** Internal security_solution API version (`Elastic-Api-Version` header). */
export const SECURITY_SOLUTION_INTERNAL_API_VERSION = '1';

/** Tag prefix the workflow writes to analyzed alerts. Isolated to the eval namespace. */
export const EVAL_TAG_PREFIX = 'eval-alert-analysis';

/** Verdict classifications the workflow's `ai.agent` step can emit. */
export const CLASSIFICATIONS = ['true_positive', 'false_positive', 'inconclusive'] as const;

export type Classification = (typeof CLASSIFICATIONS)[number];
