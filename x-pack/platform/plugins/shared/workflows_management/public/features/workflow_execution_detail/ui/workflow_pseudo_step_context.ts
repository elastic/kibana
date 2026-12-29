/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JsonValue } from '@kbn/utility-types';
import type { WorkflowExecutionDto, WorkflowStepExecutionDto } from '@kbn/workflows';
import {
  ExecutionStatus,
  isEventDrivenWorkflowTriggerSource,
  isFailedBeforeSteps,
  isValidWorkflowDocumentVersion,
} from '@kbn/workflows';

export type TriggerType = 'alert' | 'scheduled' | 'manual' | 'document' | 'event';

export interface TriggerContextFromExecution {
  triggerType: TriggerType;
  input: JsonValue;
}

export function buildTriggerContextFromExecution(
  executionContext: Record<string, unknown> | undefined | null,
  triggeredBy?: string
): TriggerContextFromExecution | null {
  if (!executionContext) {
    return null;
  }
  let triggerType: TriggerType = 'manual'; // Default to manual trigger type

  const isScheduled =
    (executionContext.event as { type?: string } | undefined)?.type === 'scheduled';

  if (isScheduled) {
    triggerType = 'scheduled';
  } else if (executionContext.event != null) {
    const event = executionContext.event as Record<string, unknown>;
    if (event.alerts != null || event.type === 'alert') {
      triggerType = 'alert';
    } else if (event.type === 'manual') {
      triggerType = 'manual';
    } else if (
      isEventDrivenWorkflowTriggerSource({
        triggeredBy,
        context: executionContext,
      })
    ) {
      triggerType = 'event';
    } else {
      triggerType = 'document';
    }
  }

  // Manual runs store the payload on context.inputs. Older rows may still have
  // event.type === 'manual'; keep classifying those as manual and show inputs.
  const inputData =
    triggerType === 'manual'
      ? (executionContext as { inputs?: JsonValue }).inputs
      : (executionContext as { event?: JsonValue }).event;

  return {
    triggerType,
    input: inputData as JsonValue,
  };
}

export function buildTriggerStepExecutionFromContext(
  workflowExecution: WorkflowExecutionDto
): WorkflowStepExecutionDto | null {
  const triggerContext = buildTriggerContextFromExecution(
    workflowExecution.context as Record<string, unknown> | undefined | null,
    workflowExecution.triggeredBy
  );

  if (!triggerContext) {
    return null;
  }

  const failedBeforeSteps = isFailedBeforeSteps(
    workflowExecution.status,
    workflowExecution.stepExecutions
  );

  // For non-manual triggers (alert/document/scheduled/event), manual inputs supplied alongside
  // the event are stored in context.inputs and surfaced as the step's output field. The server
  // always persists an `inputs` key (an empty object when no manual inputs were supplied), so we
  // must check for a non-empty object rather than `!== undefined` to avoid surfacing an empty output.
  const ctx = workflowExecution.context as Record<string, unknown> | undefined | null;
  const manualInputs = ctx?.inputs;
  const hasManualInputs =
    manualInputs != null &&
    typeof manualInputs === 'object' &&
    Object.keys(manualInputs).length > 0;
  const triggerOutput: JsonValue | undefined =
    triggerContext.triggerType !== 'manual' && hasManualInputs
      ? (manualInputs as JsonValue)
      : ((workflowExecution.context?.output as JsonValue | undefined) ?? undefined);

  return {
    id: 'trigger',
    stepId: triggerContext.triggerType,
    stepType: `trigger_${triggerContext.triggerType}`,
    status: failedBeforeSteps ? ExecutionStatus.FAILED : ExecutionStatus.COMPLETED,
    input: triggerContext.input,
    output: triggerOutput,
    error: failedBeforeSteps ? (workflowExecution.error ?? undefined) : undefined,
    scopeStack: [],
    workflowRunId: workflowExecution.id,
    workflowId: workflowExecution.workflowId || '',
    startedAt: '',
    globalExecutionIndex: -1,
    stepExecutionIndex: 0,
    topologicalIndex: -1,
  } as WorkflowStepExecutionDto;
}

/**
 * Top-level keys that `buildOverviewStepExecutionFromContext` adds for display only. They are not
 * in the workflow execution context, so they are not valid template paths.
 */
const OVERVIEW_DISPLAY_ONLY_FIELDS: ReadonlySet<string> = new Set([
  'trace',
  'executionError',
  'skipReason',
]);

/** Whether a flattened Overview field path is a template path that exists in the workflow context. */
export const isOverviewContextField = (fieldPath: string): boolean =>
  !OVERVIEW_DISPLAY_ONLY_FIELDS.has(fieldPath.split('.')[0]);

const overviewExecutedByProfiles = new WeakMap<
  WorkflowStepExecutionDto,
  WorkflowExecutionDto['executedByProfile']
>();

/** Returns the resolved `executedByProfile` attached to an overview pseudo-step without polluting its displayed input tree. */
export const getOverviewExecutedByProfile = (
  stepExecution: WorkflowStepExecutionDto
): WorkflowExecutionDto['executedByProfile'] => overviewExecutedByProfiles.get(stepExecution);

/** Omits user identity fields from the overview context tree when executor visibility is disabled. */
export const redactOverviewStepExecution = (
  stepExecution: WorkflowStepExecutionDto,
  showExecutor: boolean
): WorkflowStepExecutionDto => {
  if (showExecutor || !stepExecution.input || typeof stepExecution.input !== 'object') {
    return stepExecution;
  }
  const input = stepExecution.input as Record<string, unknown>;
  const execution = input.execution;
  if (!execution || typeof execution !== 'object') {
    return stepExecution;
  }
  const {
    executedBy: _executedBy,
    effectiveIdentity,
    ...restExecution
  } = execution as {
    executedBy?: unknown;
    effectiveIdentity?: WorkflowExecutionDto['effectiveIdentity'];
    [key: string]: unknown;
  };
  const redactedIdentity =
    effectiveIdentity?.type === 'user'
      ? { type: effectiveIdentity.type, mode: effectiveIdentity.mode }
      : effectiveIdentity;
  return {
    ...stepExecution,
    input: {
      ...input,
      execution: {
        ...restExecution,
        ...(redactedIdentity ? { effectiveIdentity: redactedIdentity } : {}),
      },
    },
  };
};

export function buildOverviewStepExecutionFromContext(
  workflowExecution: WorkflowExecutionDto
): WorkflowStepExecutionDto {
  let contextData: Record<string, unknown> = {};
  if (workflowExecution.context) {
    const { inputs, event, ...context } = workflowExecution.context;
    contextData = context as Record<string, unknown>;
  }

  if (workflowExecution.effectiveIdentity) {
    const executionContext =
      contextData.execution && typeof contextData.execution === 'object'
        ? contextData.execution
        : {};
    contextData.execution = {
      ...executionContext,
      effectiveIdentity: workflowExecution.effectiveIdentity,
      executedBy: workflowExecution.executedBy,
      ...(workflowExecution.triggeredBy && { triggeredBy: workflowExecution.triggeredBy }),
    };
  }

  if (isValidWorkflowDocumentVersion(workflowExecution.version)) {
    const workflowContext =
      contextData.workflow != null && typeof contextData.workflow === 'object'
        ? (contextData.workflow as Record<string, unknown>)
        : {};

    if (!isValidWorkflowDocumentVersion(workflowContext.version)) {
      contextData = {
        ...contextData,
        workflow: {
          ...workflowContext,
          version: workflowExecution.version,
        },
      };
    }
  }

  // Add trace information to the context data for display in the Overview table
  if (workflowExecution.traceId) {
    contextData = {
      ...contextData,
      trace: {
        traceId: workflowExecution.traceId,
        entryTransactionId: workflowExecution.entryTransactionId,
      },
    };
  }

  // Surface document-level error on Overview kv tree when the trigger row does not
  // already attach the same execution.error (failed-before-steps → trigger pseudo-step only).
  const failedBeforeSteps = isFailedBeforeSteps(
    workflowExecution.status,
    workflowExecution.stepExecutions
  );
  if (workflowExecution.error && !failedBeforeSteps) {
    contextData = {
      ...contextData,
      executionError: {
        type: workflowExecution.error.type,
        message: workflowExecution.error.message,
      },
    };
  }

  const cancellationReason = (workflowExecution as { cancellationReason?: string })
    .cancellationReason;
  if (workflowExecution.status === ExecutionStatus.SKIPPED && cancellationReason) {
    contextData = {
      ...contextData,
      skipReason: cancellationReason,
    };
  }

  const overviewStepExecution: WorkflowStepExecutionDto = {
    id: '__overview',
    stepId: 'Overview',
    stepType: '__overview',
    status: workflowExecution.status,
    stepExecutionIndex: 0,
    startedAt: workflowExecution.startedAt,
    finishedAt: workflowExecution.finishedAt,
    input: contextData as JsonValue,
    scopeStack: [],
    workflowRunId: workflowExecution.id,
    workflowId: workflowExecution.workflowId ?? '',
    topologicalIndex: -1,
    globalExecutionIndex: -1,
  };

  if (workflowExecution.executedByProfile) {
    overviewExecutedByProfiles.set(overviewStepExecution, workflowExecution.executedByProfile);
  }

  return overviewStepExecution;
}
