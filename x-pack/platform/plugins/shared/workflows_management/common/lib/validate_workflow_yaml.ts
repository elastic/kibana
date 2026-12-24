/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ESQLCallbacks } from '@kbn/esql-types';
import {
  collectAllSteps,
  collectIgnoredKibanaFetcherOccurrences,
  DEPRECATED_SETTINGS_TIMEZONE_MESSAGE,
  findNestedSections,
  getNestedSectionMessage,
  IGNORED_KIBANA_FETCHER_SETTING_MESSAGE,
  validateStepNameUniqueness,
} from '@kbn/workflows';
import type { ValidateWorkflowResponseDto, WorkflowYaml } from '@kbn/workflows';
import { isGraphBuildError, WorkflowGraph } from '@kbn/workflows/graph';
import type { WorkflowDiagnostic } from '@kbn/workflows/types/v1';
import type { CalledWorkflowOutputs, WorkflowContextRegistry } from '@kbn/workflows-yaml';
import {
  findSecretUses,
  InvalidYamlSchemaError,
  isDynamicValue,
  isRecord,
  parseWorkflowYamlToJSON,
  validateLiquidTemplate,
} from '@kbn/workflows-yaml';
import type { z } from '@kbn/zod/v4';
import { collectStepExposureDiagnostics } from './collect_step_exposure_diagnostics';
import { collectVariableDiagnostics } from './collect_variable_diagnostics';
import { connectorParamsSchemaResolver } from './connector_params_schema_resolver';
import { collectEsqlDiagnostics } from './esql_validation/collect_esql_diagnostics';
import { findSecretProblems } from './find_secret_problems';
import {
  collectServiceAccountDiagnostics,
  type ServiceAccountLookup,
} from './validate_service_account_reference';
import type { TriggerDefinitionForValidateTriggers } from './validate_triggers';
import { validateTriggers } from './validate_triggers';

export interface ValidateWorkflowYamlOptions {
  triggerDefinitions?: TriggerDefinitionForValidateTriggers[];
  /**
   * Whether the workflow is managed. Setting it runs the `step-exposure-validation`
   * rule group: a `managed_only` step is an error in a workflow that isn't managed.
   * YAML that was never saved, like an inline run, isn't managed.
   *
   * Every server path that saves or runs YAML sets it; their own parameters
   * require it. Left unset, the rule doesn't run, like the other rule groups here.
   */
  isManaged?: boolean;
  /**
   * Registry of registered step, connector and trigger metadata. Passing one
   * runs the `variable-validation` rule group, which resolves every `{{ … }}`
   * reference against the step context schema; the rules need the registry to
   * type step outputs, so the two travel together.
   *
   * Omitted by default on purpose. `validateWorkflowYaml` also gates
   * create/update: an `error` diagnostic stores the workflow with
   * `definition: null`, `enabled: false`, so switching this on everywhere would
   * stop authors from saving or enabling workflows that save today. Until the
   * suppression and type-assertion escape hatches land
   * (elastic/security-team#18778), only `POST /api/workflows/validate` asks for
   * these rules, where the diagnostics are reported rather than enforced.
   */
  variableValidationRegistry?: WorkflowContextRegistry;
  /**
   * Loads the outputs of the workflows the definition runs, by id, so the
   * `variable-validation` rule group checks references to them. Only used with
   * `variableValidationRegistry`, which it adds them to.
   */
  loadCalledWorkflowOutputs?: (
    workflowIds: string[]
  ) => Promise<ReadonlyMap<string, CalledWorkflowOutputs>>;
  /**
   * Callbacks for the ES|QL validator. Passing them runs the `esql` rule group
   * over every `elasticsearch.esql.query` step: grammar, plus indices and
   * fields when `getSources` / `getColumnsFor` are set.
   *
   * Omitted by default for the same reason as `variableValidationRegistry`:
   * ES|QL errors would block create/update, and the cluster checked here can
   * differ from the one the workflow runs against. Only reporting callers set it.
   */
  esqlCallbacks?: ESQLCallbacks;
  /**
   * How many ES|QL steps the `esql` rule group validates. The rest are listed
   * in `notChecked`. Unlimited when omitted.
   */
  esqlMaxSteps?: number;
  /** Runs the `secret-validation` rule group, set while secrets are enabled. */
  secretsEnabled?: boolean;
  /**
   * When true, reports an error diagnostic when `settings.run_as` names an
   * unavailable Run as mode (`owner` / `initiator`). Enabled by
   * `POST /api/workflows/validate` so validation agrees with save and test runs,
   * while `applyYamlUpdate` preview keeps parsing drafts for impact checks.
   */
  checkRunAsModeAvailability?: boolean;
  /**
   * Looks up the service account named by `settings.run_as` to report missing,
   * unavailable, or unverifiable accounts (`serviceAccountNotFound`,
   * `serviceAccountUnavailable`, `serviceAccountLookupFailed`).
   *
   * Omitted by default for the same reason as `variableValidationRegistry` and
   * `esqlCallbacks`: saving or running does not block on missing accounts, so
   * only reporting callers such as `POST /api/workflows/validate` set it.
   */
  lookupServiceAccount?: ServiceAccountLookup;
}

// Ids of the workflows `workflow.execute` steps run, when written out rather than templated.
const getStaticCalledWorkflowIds = (workflow: WorkflowYaml): string[] => {
  const ids = collectAllSteps(workflow.steps ?? []).flatMap((step) => {
    const stepWith: unknown = 'with' in step ? step.with : undefined;
    if (step.type !== 'workflow.execute' || !isRecord(stepWith)) {
      return [];
    }
    const workflowId = stepWith['workflow-id'];
    return typeof workflowId === 'string' && workflowId !== '' && !isDynamicValue(workflowId)
      ? [workflowId]
      : [];
  });
  return [...new Set(ids)];
};

const CALLED_WORKFLOW_OUTPUTS_NOT_CHECKED =
  'References to the outputs of called workflows: the called workflows could not be loaded.';

// The registry with the outputs of the workflows the definition runs. Without them when they can't
// be loaded, so the rest of variable validation still runs.
const withCalledWorkflowOutputs = async (
  registry: WorkflowContextRegistry,
  workflow: WorkflowYaml,
  loadCalledWorkflowOutputs: ValidateWorkflowYamlOptions['loadCalledWorkflowOutputs']
): Promise<{ registry: WorkflowContextRegistry; notCheckedReason?: string }> => {
  const workflowIds = loadCalledWorkflowOutputs ? getStaticCalledWorkflowIds(workflow) : [];
  if (!loadCalledWorkflowOutputs || workflowIds.length === 0) {
    return { registry };
  }
  try {
    const outputsById = await loadCalledWorkflowOutputs(workflowIds);
    return {
      registry: {
        ...registry,
        getCalledWorkflowOutputs: (workflowId) => outputsById.get(workflowId),
      },
    };
  } catch {
    return { registry, notCheckedReason: CALLED_WORKFLOW_OUTPUTS_NOT_CHECKED };
  }
};

interface DiagnosticsResult {
  diagnostics: WorkflowDiagnostic[];
  notChecked: string[];
}

// The YAML could not be parsed, or parsed into something that violates the workflow schema.
const collectParseErrorDiagnostics = (error: Error): WorkflowDiagnostic[] => {
  if (!(error instanceof InvalidYamlSchemaError)) {
    return [
      {
        severity: 'error',
        message: error.message,
        source: 'yaml-syntax',
        ruleId: 'yamlSyntaxError',
      },
    ];
  }
  const issues = error.formattedZodError?.issues;
  if (!issues) {
    return [
      { severity: 'error', message: error.message, source: 'schema', ruleId: 'schemaViolation' },
    ];
  }
  return issues.map((issue) => ({
    severity: 'error',
    message: issue.message,
    source: 'schema',
    path: issue.path as (string | number)[],
    ruleId: 'schemaViolation',
  }));
};

const collectStepNameDiagnostics = (workflow: WorkflowYaml): WorkflowDiagnostic[] => {
  try {
    return validateStepNameUniqueness(workflow).errors.map((stepError) => ({
      severity: 'error',
      message: stepError.message,
      source: 'step-name',
      ruleId: 'duplicateStepName',
    }));
  } catch {
    // Structure too malformed for step name validation
    return [];
  }
};

const collectSectionNestingDiagnostics = (workflow: WorkflowYaml): WorkflowDiagnostic[] => {
  try {
    return findNestedSections(workflow).map((nested) => ({
      severity: 'error',
      message: getNestedSectionMessage(nested),
      source: 'section-nesting',
      ruleId: 'nestedSection',
    }));
  } catch {
    // Structure too malformed for section validation
    return [];
  }
};

const collectTriggerDiagnostics = (
  workflow: WorkflowYaml,
  triggerDefinitions: ValidateWorkflowYamlOptions['triggerDefinitions']
): WorkflowDiagnostic[] => {
  if (!triggerDefinitions) {
    return [];
  }
  return validateTriggers(workflow, triggerDefinitions).errors.map((triggerError) => ({
    severity: 'error',
    message: triggerError.message,
    source: 'trigger',
    ruleId: 'invalidTriggerCondition',
  }));
};

// Compile the parsed definition into its execution graph. The schema can be
// valid while the graph build rejects an unsupported structure (e.g. nested
// flow-control inside a parallel branch). Catching it here marks the workflow
// invalid at create/update time with the actionable message, instead of
// letting it pass as `valid: true` and crash the run task later (which would
// surface only an opaque TaskRecoveryError with no step records).
const buildWorkflowGraph = (
  workflow: WorkflowYaml
): { workflowGraph?: WorkflowGraph; diagnostics: WorkflowDiagnostic[] } => {
  try {
    return { workflowGraph: WorkflowGraph.fromWorkflowDefinition(workflow), diagnostics: [] };
  } catch (error) {
    // The GraphBuildError message already names the offending step, so a plain
    // diagnostic carries enough context for the author without extending the
    // diagnostic shape with graph-specific fields.
    const message =
      isGraphBuildError(error) || error instanceof Error ? error.message : String(error);
    return {
      diagnostics: [{ severity: 'error', message, source: 'graph', ruleId: 'graphBuildError' }],
    };
  }
};

const collectDeprecationDiagnostics = (workflow: WorkflowYaml): WorkflowDiagnostic[] => {
  const diagnostics: WorkflowDiagnostic[] = collectIgnoredKibanaFetcherOccurrences(
    workflow.steps
  ).map((occurrence) => ({
    severity: 'warning',
    message: IGNORED_KIBANA_FETCHER_SETTING_MESSAGE,
    source: 'deprecation',
    path: occurrence.path,
    ruleId: 'ignoredFetcherSetting',
  }));

  if (workflow.settings?.timezone !== undefined) {
    diagnostics.push({
      severity: 'warning',
      message: DEPRECATED_SETTINGS_TIMEZONE_MESSAGE,
      source: 'deprecation',
      path: ['settings', 'timezone'],
      ruleId: 'ignoredTimezoneSetting',
    });
  }
  return diagnostics;
};

const collectVariableValidation = async (
  yaml: string,
  workflow: WorkflowYaml,
  workflowGraph: WorkflowGraph,
  {
    variableValidationRegistry,
    loadCalledWorkflowOutputs,
    secretsEnabled,
  }: ValidateWorkflowYamlOptions
): Promise<DiagnosticsResult> => {
  if (!variableValidationRegistry) {
    return { diagnostics: [], notChecked: [] };
  }
  const calledWorkflowOutputs = await withCalledWorkflowOutputs(
    variableValidationRegistry,
    workflow,
    loadCalledWorkflowOutputs
  );
  const { diagnostics, notCheckedReason } = collectVariableDiagnostics(
    calledWorkflowOutputs.registry,
    yaml,
    workflow,
    workflowGraph,
    { secretsEnabled }
  );
  return {
    diagnostics,
    notChecked: [calledWorkflowOutputs.notCheckedReason, notCheckedReason].filter(
      (reason): reason is string => Boolean(reason)
    ),
  };
};

// Everything that needs a workflow that passed schema validation.
const collectWorkflowDiagnostics = async (
  yaml: string,
  workflow: WorkflowYaml,
  options: ValidateWorkflowYamlOptions
): Promise<DiagnosticsResult> => {
  const { workflowGraph, diagnostics: graphDiagnostics } = buildWorkflowGraph(workflow);

  // Variable validation resolves references against the step graph, so it only
  // runs once the graph builds. Same guard the editor applies.
  const variableValidation = workflowGraph
    ? await collectVariableValidation(yaml, workflow, workflowGraph, options)
    : { diagnostics: [], notChecked: [] };

  return {
    diagnostics: [
      ...collectStepNameDiagnostics(workflow),
      ...collectSectionNestingDiagnostics(workflow),
      ...(options.isManaged !== undefined
        ? collectStepExposureDiagnostics(workflow, options.isManaged)
        : []),
      ...collectTriggerDiagnostics(workflow, options.triggerDefinitions),
      ...graphDiagnostics,
      ...collectDeprecationDiagnostics(workflow),
      ...variableValidation.diagnostics,
    ],
    notChecked: variableValidation.notChecked,
  };
};

export async function validateWorkflowYaml(
  yaml: string,
  zodSchema: z.ZodType,
  options: ValidateWorkflowYamlOptions = {}
): Promise<ValidateWorkflowResponseDto> {
  const parseResult = parseWorkflowYamlToJSON(yaml, zodSchema, {
    connectorParamsSchemaResolver,
  });

  let parsedWorkflow: WorkflowYaml | undefined;
  let parsed: DiagnosticsResult;
  if (parseResult.success) {
    parsedWorkflow = parseResult.data as unknown as WorkflowYaml;
    parsed = await collectWorkflowDiagnostics(yaml, parsedWorkflow, options);
  } else {
    parsed = { diagnostics: collectParseErrorDiagnostics(parseResult.error), notChecked: [] };
  }

  const serviceAccountDiagnostics = await collectServiceAccountDiagnostics(parseResult.document, {
    checkRunAsModeAvailability: options.checkRunAsModeAvailability,
    lookupServiceAccount: options.lookupServiceAccount,
  });

  const liquidDiagnostics: WorkflowDiagnostic[] = validateLiquidTemplate(
    yaml,
    parseResult.document
  ).map((liquidError) => ({
    severity: 'error',
    message: liquidError.message,
    source: 'liquid',
    ruleId: 'liquidSyntaxError',
  }));

  const secretDiagnostics: WorkflowDiagnostic[] = options.secretsEnabled
    ? findSecretProblems(findSecretUses(parseResult.document)).map(({ ruleId, message, use }) => ({
        severity: 'error',
        message,
        source: 'secrets',
        path: [...use.path],
        ruleId,
      }))
    : [];

  const esqlValidation = options.esqlCallbacks
    ? await collectEsqlDiagnostics(yaml, options.esqlCallbacks, options.esqlMaxSteps)
    : { diagnostics: [], notChecked: [] };

  const diagnostics = [
    ...parsed.diagnostics,
    ...secretDiagnostics,
    ...serviceAccountDiagnostics,
    ...liquidDiagnostics,
    ...esqlValidation.diagnostics,
  ];
  const notChecked = [...parsed.notChecked, ...esqlValidation.notChecked];

  return {
    valid: diagnostics.every((d) => d.severity !== 'error'),
    diagnostics,
    parsedWorkflow,
    ...(notChecked.length > 0 ? { notChecked } : {}),
  };
}
