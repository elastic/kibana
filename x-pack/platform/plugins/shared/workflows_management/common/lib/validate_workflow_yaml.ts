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
  InvalidYamlSchemaError,
  InvalidYamlSyntaxError,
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

export async function validateWorkflowYaml(
  yaml: string,
  zodSchema: z.ZodType,
  options?: ValidateWorkflowYamlOptions
): Promise<ValidateWorkflowResponseDto> {
  const diagnostics: WorkflowDiagnostic[] = [];
  const notChecked: string[] = [];
  let parsedWorkflow: WorkflowYaml | undefined;

  const parseResult = parseWorkflowYamlToJSON(yaml, zodSchema, {
    connectorParamsSchemaResolver,
  });

  if (!parseResult.success) {
    const { error } = parseResult;

    if (error instanceof InvalidYamlSyntaxError) {
      diagnostics.push({
        severity: 'error',
        message: error.message,
        source: 'yaml-syntax',
        ruleId: 'yamlSyntaxError',
      });
    } else if (error instanceof InvalidYamlSchemaError) {
      if (error.formattedZodError?.issues) {
        for (const issue of error.formattedZodError.issues) {
          diagnostics.push({
            severity: 'error',
            message: issue.message,
            source: 'schema',
            path: issue.path as (string | number)[],
            ruleId: 'schemaViolation',
          });
        }
      } else {
        diagnostics.push({
          severity: 'error',
          message: error.message,
          source: 'schema',
          ruleId: 'schemaViolation',
        });
      }
    } else {
      diagnostics.push({
        severity: 'error',
        message: error.message,
        source: 'yaml-syntax',
        ruleId: 'yamlSyntaxError',
      });
    }
  }

  if (parseResult.success) {
    parsedWorkflow = parseResult.data as unknown as WorkflowYaml;

    try {
      const stepValidation = validateStepNameUniqueness(parsedWorkflow);
      for (const stepError of stepValidation.errors) {
        diagnostics.push({
          severity: 'error',
          message: stepError.message,
          source: 'step-name',
          ruleId: 'duplicateStepName',
        });
      }
    } catch {
      // Structure too malformed for step name validation
    }

    try {
      for (const nested of findNestedSections(parsedWorkflow)) {
        diagnostics.push({
          severity: 'error',
          message: getNestedSectionMessage(nested),
          source: 'section-nesting',
          ruleId: 'nestedSection',
        });
      }
    } catch {
      // Structure too malformed for section validation
    }

    if (options?.isManaged !== undefined) {
      diagnostics.push(...collectStepExposureDiagnostics(parsedWorkflow, options.isManaged));
    }

    if (options?.triggerDefinitions) {
      const triggerValidation = validateTriggers(parsedWorkflow, options.triggerDefinitions);
      for (const triggerError of triggerValidation.errors) {
        diagnostics.push({
          severity: 'error',
          message: triggerError.message,
          source: 'trigger',
          ruleId: 'invalidTriggerCondition',
        });
      }
    }

    // Compile the parsed definition into its execution graph. The schema can be
    // valid while the graph build rejects an unsupported structure (e.g. nested
    // flow-control inside a parallel branch). Catching it here marks the workflow
    // invalid at create/update time with the actionable message, instead of
    // letting it pass as `valid: true` and crash the run task later (which would
    // surface only an opaque TaskRecoveryError with no step records).
    let workflowGraph: WorkflowGraph | undefined;
    try {
      workflowGraph = WorkflowGraph.fromWorkflowDefinition(parsedWorkflow);
    } catch (error) {
      // The GraphBuildError message already names the offending step, so a plain
      // diagnostic carries enough context for the author without extending the
      // diagnostic shape with graph-specific fields.
      const message =
        isGraphBuildError(error) || error instanceof Error ? error.message : String(error);
      diagnostics.push({ severity: 'error', message, source: 'graph', ruleId: 'graphBuildError' });
    }

    for (const occurrence of collectIgnoredKibanaFetcherOccurrences(parsedWorkflow.steps)) {
      diagnostics.push({
        severity: 'warning',
        message: IGNORED_KIBANA_FETCHER_SETTING_MESSAGE,
        source: 'deprecation',
        path: occurrence.path,
        ruleId: 'ignoredFetcherSetting',
      });
    }

    // Variable validation resolves references against the step graph, so it only
    // runs once the graph builds. Same guard the editor applies.
    if (options?.variableValidationRegistry && workflowGraph) {
      const calledWorkflowOutputs = await withCalledWorkflowOutputs(
        options.variableValidationRegistry,
        parsedWorkflow,
        options.loadCalledWorkflowOutputs
      );
      if (calledWorkflowOutputs.notCheckedReason) {
        notChecked.push(calledWorkflowOutputs.notCheckedReason);
      }
      const variableValidation = collectVariableDiagnostics(
        calledWorkflowOutputs.registry,
        yaml,
        parsedWorkflow,
        workflowGraph
      );
      diagnostics.push(...variableValidation.diagnostics);
      if (variableValidation.notCheckedReason) {
        notChecked.push(variableValidation.notCheckedReason);
      }
    }
  }

  const liquidErrors = validateLiquidTemplate(yaml, parseResult.document);
  for (const liquidError of liquidErrors) {
    diagnostics.push({
      severity: 'error',
      message: liquidError.message,
      source: 'liquid',
      ruleId: 'liquidSyntaxError',
    });
  }

  if (options?.esqlCallbacks) {
    const esqlValidation = await collectEsqlDiagnostics(
      yaml,
      options.esqlCallbacks,
      options.esqlMaxSteps
    );
    diagnostics.push(...esqlValidation.diagnostics);
    notChecked.push(...esqlValidation.notChecked);
  }

  return {
    valid: diagnostics.filter((d) => d.severity === 'error').length === 0,
    diagnostics,
    parsedWorkflow,
    ...(notChecked.length > 0 ? { notChecked } : {}),
  };
}
