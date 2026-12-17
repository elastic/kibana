/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isDeepStrictEqual } from 'node:util';
import type { CoreStart, Logger } from '@kbn/core/server';
import {
  evaluatesProvidedInputExpressions,
  ExecutionStatus,
  PAGE_TRIGGER_SOURCE,
} from '@kbn/workflows';
import { buildFieldsZodValidator } from '@kbn/workflows/spec/lib/build_fields_zod_validator';
import {
  getAllConditionalFields,
  hasConditionalRules,
  resolveConditionalSchema,
} from '@kbn/workflows/spec/lib/conditional_inputs';
import {
  applyInputDefaults,
  getInputsFromDefinition,
} from '@kbn/workflows/spec/lib/field_conversion';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { WorkflowTemplatingEngine } from '../templating_engine';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import {
  buildInputDefaultRenderContext,
  type WorkflowExecutionForInputRendering,
} from '../workflow_context_manager/build_workflow_context';
import type { ContextDependencies } from '../workflow_context_manager/types';

const hasInputChanges = (
  currentInputs: Record<string, unknown> | undefined,
  nextInputs: Record<string, unknown> | undefined
): boolean => !isDeepStrictEqual(currentInputs, nextInputs);

/**
 * Validates workflow inputs against the workflow's input schema.
 * On failure, marks the execution as FAILED with an InputValidationError.
 *
 * @returns true if inputs are valid and execution can proceed, false if validation failed
 */
export const validateWorkflowInputs = async (
  workflowExecution: WorkflowExecutionForInputRendering,
  workflowExecutionRepository: WorkflowExecutionRepository,
  logger: Logger,
  coreStart?: CoreStart,
  dependencies?: ContextDependencies
): Promise<boolean> => {
  // A page run provides `page.inputs`, not `inputs`. The page route validated them against the
  // page trigger's schema, so the workflow inputs do not apply.
  if (
    !workflowExecution.workflowDefinition ||
    workflowExecution.triggeredBy === PAGE_TRIGGER_SOURCE
  ) {
    return true;
  }
  const normalizedSchema = getInputsFromDefinition(workflowExecution.workflowDefinition);
  const validator = buildFieldsZodValidator(normalizedSchema);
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

  const markInputValidationFailed = async (message: string): Promise<void> => {
    const error = {
      type: 'InputValidationError',
      message,
    };
    const finishedAt = new Date().toISOString();
    const update = {
      id: workflowExecution.id,
      status: ExecutionStatus.FAILED,
      error,
      finishedAt,
    };
    if (workflowExecution.concurrencyGroupKey) {
      await workflowExecutionRepository.updateWorkflowExecution(update, { refresh: true });
    } else {
      await workflowExecutionRepository.updateWorkflowExecution(update);
    }
    await publishFinishedWorkflowExecution(workflowExecution, {
      status: ExecutionStatus.FAILED,
      error,
      finishedAt,
    });
  };

  const failValidation = async (message: string): Promise<false> => {
    try {
      await markInputValidationFailed(`Workflow input validation failed: ${message}`);
    } catch (updateError) {
      logger.error(
        `Failed to mark execution ${workflowExecution.id} as FAILED after input validation error: ${updateError}`
      );
    }
    return false;
  };

  // Applies the defaults of `schema` to the submitted values, and renders both.
  const applyRenderedDefaults = (
    schema: typeof normalizedSchema
  ): Record<string, unknown> | undefined =>
    applyInputDefaults(renderContext.inputs, schema, (value, source) =>
      source === 'default'
        ? templateEngine.render(value, renderContext)
        : renderProvidedValue(value)
    );
  // The values of the fields that only an inactive branch declares are dropped, as the validator
  // drops them.
  const dropInactiveFields = (
    values: Record<string, unknown> | undefined,
    resolved: typeof normalizedSchema
  ): Record<string, unknown> | undefined => {
    const active = resolved?.properties ?? {};
    const inactive = Object.keys(
      getAllConditionalFields(normalizedSchema)?.properties ?? {}
    ).filter((name) => !Object.hasOwn(active, name));
    return (
      values &&
      Object.fromEntries(Object.entries(values).filter(([name]) => !inactive.includes(name)))
    );
  };
  const hasRules = hasConditionalRules(normalizedSchema);

  let inputsWithDefaults: Record<string, unknown> | undefined;
  let resolvedSchema = normalizedSchema;
  try {
    inputsWithDefaults = applyRenderedDefaults(normalizedSchema);
    // The branches are picked from the rendered values with the root defaults. The defaults are
    // then applied again to the submitted values, so a branch default replaces a root default.
    if (hasRules) {
      resolvedSchema = resolveConditionalSchema(normalizedSchema, inputsWithDefaults);
      inputsWithDefaults = applyRenderedDefaults(resolvedSchema);
    }
  } catch (error) {
    return failValidation(error instanceof Error ? error.message : String(error));
  }
  const result = validator.safeParse(inputsWithDefaults ?? {});
  if (!result.success) {
    return failValidation(
      result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
    );
  }
  if (hasRules) {
    // The validator can pick other branches after it fills nested defaults. The steps get the
    // defaults of the final branches.
    const finalSchema = resolveConditionalSchema(normalizedSchema, result.data);
    if (!isDeepStrictEqual(finalSchema, resolvedSchema)) {
      try {
        inputsWithDefaults = applyRenderedDefaults(finalSchema);
      } catch (error) {
        return failValidation(error instanceof Error ? error.message : String(error));
      }
    }
    inputsWithDefaults = dropInactiveFields(inputsWithDefaults, finalSchema);
  }

  if (hasInputChanges(renderContext.inputs, inputsWithDefaults)) {
    const context = {
      ...(workflowExecution.context ?? {}),
      ...(inputsWithDefaults !== undefined ? { inputs: inputsWithDefaults } : {}),
    };
    workflowExecution.context = context;
    await workflowExecutionRepository.updateWorkflowExecution({
      id: workflowExecution.id,
      context,
    });
  }

  return true;
};
