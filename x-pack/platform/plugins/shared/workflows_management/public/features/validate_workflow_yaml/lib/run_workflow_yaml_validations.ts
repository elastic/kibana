/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document, LineCounter } from 'yaml';
import type { monaco } from '@kbn/code-editor';
import type { WorkflowYaml } from '@kbn/workflows';
import type { WorkflowGraph } from '@kbn/workflows/graph';
import type { WorkflowContextRegistry, YamlValidationResult } from '@kbn/workflows-yaml';
import {
  collectAllVariables,
  createStepContextResolver,
  validateLiquidYamlScalars,
  validateVariables as validateVariablesInternal,
} from '@kbn/workflows-yaml';
import { validateAwaitExecutionsReferences } from './validate_await_executions_references';
import { validateDeprecatedStepTypes } from './validate_deprecated_step_types';
import { validateIfConditions } from './validate_if_conditions';
import { validateIgnoredFetcherSetting } from './validate_ignored_fetcher_setting';
import { validateIgnoredTimezoneSetting } from './validate_ignored_timezone_setting';
import { validateJsonSchemaDefaults } from './validate_json_schema_defaults';
import { validateParallelFanOut } from './validate_parallel_fan_out';
import { validateParallelMode } from './validate_parallel_mode';
import { validateSectionNesting } from './validate_section_nesting';
import { validateStepNameUniqueness } from './validate_step_name_uniqueness';
import { validateTriggerConditions } from './validate_trigger_conditions';
import { validateWorkflowOutputsInYaml } from './validate_workflow_outputs_in_yaml';
import type { WorkflowLookup } from '../../../entities/workflows/store/workflow_detail/utils/build_workflow_lookup';

export interface RunWorkflowYamlValidationsParams {
  registry: WorkflowContextRegistry;
  yamlString: string;
  model: monaco.editor.ITextModel;
  yamlDocument: Document;
  lineCounter: LineCounter;
  workflowLookup?: WorkflowLookup;
  workflowGraph?: WorkflowGraph;
  workflowDefinition?: WorkflowYaml;
  /** Leaves `secrets.*` to the secret rules, instead of reporting an unknown variable. */
  secretsEnabled?: boolean;
}

/**
 * Structural YAML validators shared by the live editor and change-history preview.
 *
 * Connector IDs, step-property handlers, workflow-input cross-references, graph-build
 * failures, and ES|QL cluster validation are layered on top by
 * `collectFullWorkflowYamlValidationResults`.
 */
export function runWorkflowYamlValidations({
  registry,
  yamlString,
  model,
  yamlDocument,
  lineCounter,
  workflowLookup,
  workflowGraph,
  workflowDefinition,
  secretsEnabled = false,
}: RunWorkflowYamlValidationsParams): YamlValidationResult[] {
  const stepContext =
    workflowGraph && workflowDefinition
      ? createStepContextResolver(registry, workflowDefinition, workflowGraph, yamlDocument)
      : undefined;
  const liquidScalarResults = validateLiquidYamlScalars(
    yamlString,
    yamlDocument,
    lineCounter,
    workflowDefinition && stepContext ? { workflowDefinition, stepContext } : undefined
  );

  const results: YamlValidationResult[] = [
    ...validateStepNameUniqueness(yamlDocument, lineCounter),
    ...validateIgnoredTimezoneSetting(yamlDocument, lineCounter),
    ...liquidScalarResults.filter((result) => result.owner === 'liquid-template-validation'),
    ...validateWorkflowOutputsInYaml(yamlDocument, model, workflowDefinition?.outputs),
  ];

  if (workflowLookup) {
    results.push(
      ...validateDeprecatedStepTypes(workflowLookup, lineCounter),
      ...validateIgnoredFetcherSetting(workflowLookup, lineCounter),
      ...validateIfConditions(workflowLookup, lineCounter),
      ...validateParallelMode(workflowLookup, lineCounter),
      ...validateSectionNesting(workflowLookup, lineCounter),
      ...validateParallelFanOut(workflowLookup, lineCounter),
      ...validateAwaitExecutionsReferences(workflowLookup, lineCounter)
    );
  }

  if (workflowGraph && workflowDefinition && stepContext) {
    const variableItems = collectAllVariables(yamlString, yamlDocument, lineCounter, workflowGraph);
    results.push(
      ...validateTriggerConditions(workflowDefinition, yamlDocument),
      ...validateVariablesInternal(
        stepContext,
        variableItems,
        workflowDefinition,
        yamlDocument,
        yamlString,
        { secretsEnabled }
      ),
      ...liquidScalarResults.filter((result) => result.owner === 'variable-validation'),
      ...validateJsonSchemaDefaults(yamlDocument, workflowDefinition, model)
    );
  }

  return results;
}
