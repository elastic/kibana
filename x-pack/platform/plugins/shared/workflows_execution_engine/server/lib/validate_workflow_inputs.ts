/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isDeepStrictEqual } from 'node:util';
import type { CoreStart } from '@kbn/core/server';
import {
  evaluatesProvidedInputExpressions,
  ExecutionStatus,
  FORM_TRIGGER_SOURCE,
} from '@kbn/workflows';
import type { InputValuesResult } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import { resolveInputValues } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import { hasConditionalRules } from '@kbn/workflows/spec/lib/conditional_inputs';
import { getInputsFromDefinition } from '@kbn/workflows/spec/lib/field_conversion';
import { WorkflowTemplatingEngine } from '../templating_engine';
import {
  buildInputDefaultRenderContext,
  type WorkflowExecutionForInputRendering,
} from '../workflow_context_manager/build_workflow_context';
import type { ContextDependencies } from '../workflow_context_manager/types';

const toErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const hasInputChanges = (
  currentInputs: Record<string, unknown> | undefined,
  nextInputs: Record<string, unknown> | undefined
): boolean => !isDeepStrictEqual(currentInputs, nextInputs);

/**
 * Validates the inputs of a new execution in memory, before the execution is first saved, and
 * sets the final inputs. On failure, marks the execution as FAILED with an InputValidationError.
 *
 * @returns true if inputs are valid and execution can proceed, false if validation failed
 */
export const validateWorkflowInputs = (
  workflowExecution: WorkflowExecutionForInputRendering,
  coreStart?: CoreStart,
  dependencies?: ContextDependencies
): boolean => {
  // A form run provides `form.inputs`, not `inputs`. The form route validated them against the
  // form trigger's schema, so the workflow inputs do not apply.
  if (
    !workflowExecution.workflowDefinition ||
    workflowExecution.triggeredBy === FORM_TRIGGER_SOURCE
  ) {
    return true;
  }
  const normalizedSchema = getInputsFromDefinition(workflowExecution.workflowDefinition);
  const additionalProperties = normalizedSchema?.additionalProperties;
  // A typed `additionalProperties` alone still checks undeclared inputs and the keys it requires.
  const hasTypedAdditionalProperties =
    typeof additionalProperties === 'object' &&
    additionalProperties !== null &&
    !Array.isArray(additionalProperties);
  if (
    !normalizedSchema?.properties &&
    !hasTypedAdditionalProperties &&
    !hasConditionalRules(normalizedSchema)
  ) {
    return true;
  }
  const renderContext = buildInputDefaultRenderContext(workflowExecution, coreStart, dependencies);
  const templateEngine = new WorkflowTemplatingEngine({
    liquidSettings: workflowExecution.workflowDefinition.settings?.liquid,
  });

  // Caller-provided values are data. Evaluate only the explicit whole-expression
  // form, and only for a run a person or API caller started directly. Preserve
  // ordinary strings that happen to resemble Liquid templates.
  const evaluatesExpressions = evaluatesProvidedInputExpressions(workflowExecution.triggeredBy);
  const renderProvidedValue = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return evaluatesExpressions && value.startsWith('${{') && value.endsWith('}}')
        ? templateEngine.render(value, renderContext)
        : value;
    }

    if (Array.isArray(value)) {
      return value.map(renderProvidedValue);
    }

    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value).map(([key, nestedValue]) => [key, renderProvidedValue(nestedValue)])
      );
    }

    return value;
  };

  const failValidation = (message: string): false => {
    workflowExecution.status = ExecutionStatus.FAILED;
    workflowExecution.error = {
      type: 'InputValidationError',
      message: `Workflow input validation failed: ${message}`,
    };
    workflowExecution.finishedAt = new Date().toISOString();
    return false;
  };

  let result: InputValuesResult;
  try {
    // The caller is authenticated, so a pattern that RE2 can't compile matches with `RegExp`.
    result = resolveInputValues(
      normalizedSchema,
      renderContext.inputs,
      (value, source) =>
        source === 'default'
          ? templateEngine.render(value, renderContext)
          : renderProvidedValue(value),
      { unsupportedPattern: 'native' }
    );
  } catch (error) {
    return failValidation(toErrorMessage(error));
  }
  if (!result.success) {
    return failValidation(
      result.error.issues
        .map(({ path, message }) => (path.length > 0 ? `${path.join('.')}: ${message}` : message))
        .join('; ')
    );
  }
  const inputsWithDefaults = result.values;

  if (
    inputsWithDefaults !== undefined &&
    hasInputChanges(renderContext.inputs, inputsWithDefaults)
  ) {
    workflowExecution.context = { ...workflowExecution.context, inputs: inputsWithDefaults };
  }

  return true;
};
