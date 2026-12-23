/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RootSchema } from '@kbn/core/server';
import type { WellKnownWorkflowTriggerSource, WorkflowTemplateOrigin } from '@kbn/workflows';
import {
  type EventDrivenExecutionSuppressedParams,
  type TriggerEventDispatchedParams,
  type WorkflowExecutionCancelledParams,
  type WorkflowExecutionCompletedParams,
  type WorkflowExecutionFailedParams,
  type WorkflowExecutionRunAs,
  type WorkflowExecutionTaskPerformanceParams,
  WorkflowExecutionTelemetryEventTypes,
} from './types';

/** Shared schema fragment for output size telemetry fields. */
const outputSizeTelemetrySchema = {
  totalOutputSizeBytes: {
    type: 'long' as const,
    _meta: {
      description:
        'Total output size in bytes across all steps with recorded sizes (atomic steps measured by Layer 2 enforcement)',
      optional: true as const,
    },
  },
  averageOutputSizeBytes: {
    type: 'long' as const,
    _meta: {
      description: 'Average output size per step in bytes (only steps with recorded sizes)',
      optional: true as const,
    },
  },
};

export const workflowExecutionEventNames = {
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCompleted]: 'Workflow execution completed',
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionFailed]: 'Workflow execution failed',
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCancelled]: 'Workflow execution cancelled',
  [WorkflowExecutionTelemetryEventTypes.EventDrivenExecutionSuppressed]:
    'Event-driven workflow execution suppressed at runtime',
  [WorkflowExecutionTelemetryEventTypes.TriggerEventDispatched]: 'Trigger event dispatched',
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionTaskPerformance]:
    'Workflow execution task performance',
};

const baseWorkflowExecutionSchema: RootSchema<{
  workflowExecutionId: string;
  workflowId: string;
  spaceId: string;
  triggerType: WellKnownWorkflowTriggerSource | 'event';
  eventTriggerId?: string;
  isTestRun: boolean;
  isManaged: boolean;
  managedBy?: string;
  originManagedWorkflowId?: string;
  managedVersion?: number;
  templateSlug?: string;
  templateVersion?: string;
  templateOrigin?: WorkflowTemplateOrigin;
  runAs: WorkflowExecutionRunAs;
  runAsInherited?: boolean;
  ruleId?: string;
  compositionDepth?: number;
  parentWorkflowId?: string;
  parentWorkflowInvocation?: 'sync' | 'async';
  executionChain?: Array<{
    executionId: string;
    invocation: 'sync' | 'async';
    workflowId: string;
  }>;
  eventChainDepth?: number;
  inputTokensUsed?: number;
  outputTokensUsed?: number;
  cachedTokensUsed?: number;
  totalTokensUsed?: number;
  aiStepsUsage?: Array<{
    stepId: string;
    connectorId?: string;
    inputTokens: number;
    outputTokens: number;
    cachedTokens: number;
    totalTokens: number;
  }>;
}> = {
  workflowExecutionId: {
    type: 'keyword',
    _meta: {
      description: 'The workflow execution ID',
      optional: false,
    },
  },
  workflowId: {
    type: 'keyword',
    _meta: {
      description: 'The workflow ID',
      optional: false,
    },
  },
  spaceId: {
    type: 'keyword',
    _meta: {
      description: 'The space ID',
      optional: false,
    },
  },
  triggerType: {
    type: 'keyword',
    _meta: {
      description:
        'How the workflow was triggered: manual, scheduled, alert, workflow-step (sub-workflow), or event (event-driven trigger)',
      optional: false,
    },
  },
  eventTriggerId: {
    type: 'keyword',
    _meta: {
      description:
        'Event trigger id when triggerType is event (e.g. cases.caseCreated). Omitted for built-in triggers.',
      optional: true,
    },
  },
  isTestRun: {
    type: 'boolean',
    _meta: {
      description: 'Whether this is a test run',
      optional: false,
    },
  },
  isManaged: {
    type: 'boolean',
    _meta: {
      description: 'Whether this execution belongs to a managed workflow',
      optional: false,
    },
  },
  managedBy: {
    type: 'keyword',
    _meta: {
      description: 'Owning plugin for managed workflow executions',
      optional: true,
    },
  },
  originManagedWorkflowId: {
    type: 'keyword',
    _meta: {
      description: 'Registered managed workflow definition ID, when this execution came from one',
      optional: true,
    },
  },
  managedVersion: {
    type: 'long',
    _meta: {
      description:
        'Registered managed workflow definition version, when this execution came from one',
      optional: true,
    },
  },
  templateSlug: {
    type: 'keyword',
    _meta: {
      description:
        'Workflow Template library slug the workflow was created from, or `custom` for a template outside the catalog. Absent for workflows not created from a template.',
      optional: true,
    },
  },
  templateVersion: {
    type: 'keyword',
    _meta: {
      description:
        'Version (semver) of the template the workflow was created from. Absent for `custom` templates.',
      optional: true,
    },
  },
  templateOrigin: {
    type: 'keyword',
    _meta: {
      description:
        'How the workflow was created from the template: catalog (installed from a catalog template), import (installed from a template file), or remix (Remix with AI)',
      optional: true,
    },
  },
  runAs: {
    type: 'keyword',
    _meta: {
      description:
        'Whose credentials the execution runs with: service_account when it is bound to a service account, user when it runs as the user or API key that triggered or scheduled it.',
      optional: false,
    },
  },
  runAsInherited: {
    type: 'boolean',
    _meta: {
      description:
        "Whether the service account came from the parent workflow rather than this workflow's own settings.run_as. Only present when runAs is service_account.",
      optional: true,
    },
  },
  ruleId: {
    type: 'keyword',
    _meta: {
      description:
        'The alert rule ID if triggered by alert. Only present when triggerType is alert.',
      optional: true,
    },
  },
  compositionDepth: {
    type: 'integer',
    _meta: {
      description:
        'Cross-workflow nesting depth for sub-workflow executions (1 = direct child). Only present for sub-workflow executions.',
      optional: true,
    },
  },
  parentWorkflowId: {
    type: 'keyword',
    _meta: {
      description:
        'The workflow ID of the parent workflow that invoked this sub-workflow. Only present for sub-workflow executions.',
      optional: true,
    },
  },
  parentWorkflowInvocation: {
    type: 'keyword',
    _meta: {
      description:
        'Whether the parent started this sub-workflow with workflow.execute (sync) or workflow.executeAsync (async). Only present for sub-workflow executions.',
      optional: true,
    },
  },
  executionChain: {
    type: 'array',
    items: {
      properties: {
        executionId: {
          type: 'keyword',
          _meta: { description: 'The execution ID of this ancestor run.', optional: false },
        },
        invocation: {
          type: 'keyword',
          _meta: {
            description:
              'How this ancestor started the next run down: workflow.execute (sync) or workflow.executeAsync (async).',
            optional: false,
          },
        },
        workflowId: {
          type: 'keyword',
          _meta: { description: 'The workflow ID of this ancestor run.', optional: false },
        },
      },
    },
    _meta: {
      description:
        'Every ancestor of a sub-workflow execution, root first and direct parent last. The last hop matches parentWorkflowId and parentWorkflowInvocation. Omitted for a top-level execution, and for a sub-workflow execution whose chain started before the chain was recorded. Its length is the composition depth.',
      optional: true,
    },
  },
  eventChainDepth: {
    type: 'integer',
    _meta: {
      description:
        'Event-chain depth when this run was scheduled from event-driven emits. Distinct from compositionDepth.',
      optional: true,
    },
  },
  inputTokensUsed: {
    type: 'long',
    _meta: {
      description:
        'Total LLM input (prompt) tokens used by token-reporting steps in this execution.',
      optional: true,
    },
  },
  outputTokensUsed: {
    type: 'long',
    _meta: {
      description:
        'Total LLM output (completion) tokens used by token-reporting steps in this execution.',
      optional: true,
    },
  },
  cachedTokensUsed: {
    type: 'long',
    _meta: {
      description:
        'Total cached input tokens reused by token-reporting steps in this execution. This is a subset of inputTokensUsed.',
      optional: true,
    },
  },
  totalTokensUsed: {
    type: 'long',
    _meta: {
      description:
        'Total LLM tokens used by token-reporting steps in this execution. This is inputTokensUsed + outputTokensUsed.',
      optional: true,
    },
  },
  aiStepsUsage: {
    type: 'array',
    items: {
      type: 'pass_through',
      _meta: {
        description:
          'Per-step LLM usage entry: stepId, connectorId (optional), and inputTokens/outputTokens/cachedTokens/totalTokens.',
      },
    },
    _meta: {
      description:
        'Per-step LLM usage broken down by step and resolved connector, in finish order. Complements the *TokensUsed totals. Omitted when no step reported usage.',
      optional: true,
    },
  },
};

const {
  compositionDepth: _compositionDepth,
  parentWorkflowId: _parentWorkflowId,
  parentWorkflowInvocation: _parentWorkflowInvocation,
  executionChain: _executionChain,
  ...eventDrivenExecutionSuppressedBaseSchema
} = baseWorkflowExecutionSchema;

const eventNameSchema: RootSchema<{ eventName: string }> = {
  eventName: {
    type: 'keyword',
    _meta: {
      description: 'The event name/description',
      optional: false,
    },
  },
};

const workflowExecutionCompletedSchema: RootSchema<WorkflowExecutionCompletedParams> = {
  ...baseWorkflowExecutionSchema,
  ...eventNameSchema,
  startedAt: {
    type: 'date',
    _meta: {
      description: 'Timestamp when the execution started (ISO string)',
      optional: false,
    },
  },
  completedAt: {
    type: 'date',
    _meta: {
      description: 'Timestamp when the execution completed (ISO string)',
      optional: false,
    },
  },
  duration: {
    type: 'long',
    _meta: {
      description: 'Total execution duration in milliseconds',
      optional: false,
    },
  },
  timeToFirstStep: {
    type: 'long',
    _meta: {
      description:
        'Time to first step (TTFS) in milliseconds - time from start to first step execution',
      optional: true,
    },
  },
  stepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps in the workflow',
      optional: false,
    },
  },
  stepTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Step type',
      },
    },
    _meta: {
      description: 'Array of step types in the workflow',
      optional: false,
    },
  },
  connectorTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Connector type',
      },
    },
    _meta: {
      description: 'Array of connector types used in the workflow',
      optional: false,
    },
  },
  hasScheduledTriggers: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has scheduled triggers',
      optional: false,
    },
  },
  hasAlertTriggers: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has alert triggers',
      optional: false,
    },
  },
  hasTimeout: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has timeout configured',
      optional: false,
    },
  },
  hasConcurrency: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has concurrency configured',
      optional: false,
    },
  },
  hasOnFailure: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has on-failure handlers',
      optional: false,
    },
  },
  executedStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that were executed',
      optional: false,
    },
  },
  successfulStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that completed successfully',
      optional: false,
    },
  },
  failedStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that failed',
      optional: false,
    },
  },
  skippedStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that were skipped',
      optional: false,
    },
  },
  executedConnectorTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Connector type that was used',
      },
    },
    _meta: {
      description: 'Array of connector types that were actually used in execution',
      optional: false,
    },
  },
  maxExecutionDepth: {
    type: 'integer',
    _meta: {
      description: 'Maximum execution depth (nested scopes)',
      optional: false,
    },
  },
  hasRetries: {
    type: 'boolean',
    _meta: {
      description: 'Whether any steps were retried',
      optional: false,
    },
  },
  hasErrorHandling: {
    type: 'boolean',
    _meta: {
      description: 'Whether any steps used on-failure handlers (fallback, continue)',
      optional: false,
    },
  },
  uniqueStepIdsExecuted: {
    type: 'integer',
    _meta: {
      description: 'Number of unique step IDs that were executed (accounts for loops/retries)',
      optional: false,
    },
  },
  queueDelayMs: {
    type: 'long',
    _meta: {
      description:
        'Queue delay in milliseconds - time from when workflow was queued/scheduled to when it started executing. Only present when workflow was queued due to concurrency limits or scheduling.',
      optional: true,
    },
  },
  emitToStartMs: {
    type: 'long',
    _meta: {
      description:
        'Time from event dispatch to workflow execution start in milliseconds. Only present for event-driven executions when dispatch metadata is available.',
      optional: true,
    },
  },
  timedOut: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow execution timed out',
      optional: false,
    },
  },
  timeoutMs: {
    type: 'long',
    _meta: {
      description: 'Configured timeout in milliseconds. Only present when timeout is configured.',
      optional: true,
    },
  },
  timeoutExceededByMs: {
    type: 'long',
    _meta: {
      description:
        'How much the timeout was exceeded by in milliseconds. Only present when workflow timed out.',
      optional: true,
    },
  },
  stepDurations: {
    type: 'array',
    items: {
      type: 'pass_through',
      _meta: {
        description: 'Step duration entry with stepId, stepType (optional), and duration',
      },
    },
    _meta: {
      description:
        'Array of step durations with step identification. Only includes steps that have completed (have both startedAt and finishedAt).',
      optional: true,
    },
  },
  stepAvgDurationsByType: {
    type: 'pass_through',
    _meta: {
      description:
        'Average duration per step type (dictionary with sanitized step type as key). Step types with dots are sanitized (dots replaced with underscores) for proper ES field indexing. E.g., { "if": 100, "console": 40, "elasticsearch_search": 250 }',
      optional: true,
    },
  },
  ...outputSizeTelemetrySchema,
};

const workflowExecutionFailedSchema: RootSchema<WorkflowExecutionFailedParams> = {
  ...baseWorkflowExecutionSchema,
  ...eventNameSchema,
  startedAt: {
    type: 'date',
    _meta: {
      description: 'Timestamp when the execution started (ISO string)',
      optional: false,
    },
  },
  failedAt: {
    type: 'date',
    _meta: {
      description: 'Timestamp when the execution failed (ISO string)',
      optional: false,
    },
  },
  duration: {
    type: 'long',
    _meta: {
      description: 'Total execution duration in milliseconds before failure',
      optional: false,
    },
  },
  timeToFirstStep: {
    type: 'long',
    _meta: {
      description: 'Time to first step (TTFS) in milliseconds',
      optional: true,
    },
  },
  stepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps in the workflow',
      optional: false,
    },
  },
  stepTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Step type',
      },
    },
    _meta: {
      description: 'Array of step types in the workflow',
      optional: false,
    },
  },
  connectorTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Connector type',
      },
    },
    _meta: {
      description: 'Array of connector types used in the workflow',
      optional: false,
    },
  },
  hasScheduledTriggers: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has scheduled triggers',
      optional: false,
    },
  },
  hasAlertTriggers: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has alert triggers',
      optional: false,
    },
  },
  hasTimeout: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has timeout configured',
      optional: false,
    },
  },
  hasConcurrency: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has concurrency configured',
      optional: false,
    },
  },
  hasOnFailure: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has on-failure handlers',
      optional: false,
    },
  },
  errorMessage: {
    type: 'text',
    _meta: {
      description: 'The error message',
      optional: false,
    },
  },
  errorType: {
    type: 'keyword',
    _meta: {
      description:
        'The error type/category (e.g., ExecutionError, TimeoutError, CancellationError)',
      optional: false,
    },
  },
  failedStepId: {
    type: 'keyword',
    _meta: {
      description: 'The step ID where the error occurred (if applicable)',
      optional: true,
    },
  },
  failedStepType: {
    type: 'keyword',
    _meta: {
      description: 'The step type where the error occurred (if applicable)',
      optional: true,
    },
  },
  executedStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that were executed before failure',
      optional: false,
    },
  },
  successfulStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that completed successfully before failure',
      optional: false,
    },
  },
  errorHandled: {
    type: 'boolean',
    _meta: {
      description: 'Whether the error was handled by an on-failure handler',
      optional: false,
    },
  },
  executedConnectorTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Connector type that was used',
      },
    },
    _meta: {
      description: 'Array of connector types that were actually used in execution',
      optional: false,
    },
  },
  maxExecutionDepth: {
    type: 'integer',
    _meta: {
      description: 'Maximum execution depth (nested scopes)',
      optional: false,
    },
  },
  hasRetries: {
    type: 'boolean',
    _meta: {
      description: 'Whether any steps were retried',
      optional: false,
    },
  },
  hasErrorHandling: {
    type: 'boolean',
    _meta: {
      description: 'Whether any steps used on-failure handlers (fallback, continue)',
      optional: false,
    },
  },
  uniqueStepIdsExecuted: {
    type: 'integer',
    _meta: {
      description: 'Number of unique step IDs that were executed (accounts for loops/retries)',
      optional: false,
    },
  },
  queueDelayMs: {
    type: 'long',
    _meta: {
      description:
        'Queue delay in milliseconds - time from when workflow was queued/scheduled to when it started executing. Only present when workflow was queued due to concurrency limits or scheduling.',
      optional: true,
    },
  },
  emitToStartMs: {
    type: 'long',
    _meta: {
      description:
        'Time from event dispatch to workflow execution start in milliseconds. Only present for event-driven executions when dispatch metadata is available.',
      optional: true,
    },
  },
  timedOut: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow execution timed out',
      optional: false,
    },
  },
  timeoutMs: {
    type: 'long',
    _meta: {
      description: 'Configured timeout in milliseconds. Only present when timeout is configured.',
      optional: true,
    },
  },
  timeoutExceededByMs: {
    type: 'long',
    _meta: {
      description:
        'How much the timeout was exceeded by in milliseconds. Only present when workflow timed out.',
      optional: true,
    },
  },
  stepDurations: {
    type: 'array',
    items: {
      type: 'pass_through',
      _meta: {
        description: 'Step duration entry with stepId, stepType (optional), and duration',
      },
    },
    _meta: {
      description:
        'Array of step durations with step identification. Only includes steps that have completed (have both startedAt and finishedAt).',
      optional: true,
    },
  },
  stepAvgDurationsByType: {
    type: 'pass_through',
    _meta: {
      description:
        'Average duration per step type (dictionary with sanitized step type as key). Step types with dots are sanitized (dots replaced with underscores) for proper ES field indexing. E.g., { "if": 100, "console": 40, "elasticsearch_search": 250 }',
      optional: true,
    },
  },
  ...outputSizeTelemetrySchema,
};

const workflowExecutionCancelledSchema: RootSchema<WorkflowExecutionCancelledParams> = {
  ...baseWorkflowExecutionSchema,
  ...eventNameSchema,
  startedAt: {
    type: 'date',
    _meta: {
      description: 'Timestamp when the execution started (ISO string)',
      optional: false,
    },
  },
  cancelledAt: {
    type: 'date',
    _meta: {
      description: 'Timestamp when the execution was cancelled (ISO string)',
      optional: false,
    },
  },
  duration: {
    type: 'long',
    _meta: {
      description: 'Total execution duration in milliseconds before cancellation',
      optional: false,
    },
  },
  timeToFirstStep: {
    type: 'long',
    _meta: {
      description: 'Time to first step (TTFS) in milliseconds',
      optional: true,
    },
  },
  stepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps in the workflow',
      optional: false,
    },
  },
  stepTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Step type',
      },
    },
    _meta: {
      description: 'Array of step types in the workflow',
      optional: false,
    },
  },
  connectorTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Connector type',
      },
    },
    _meta: {
      description: 'Array of connector types used in the workflow',
      optional: false,
    },
  },
  hasScheduledTriggers: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has scheduled triggers',
      optional: false,
    },
  },
  hasAlertTriggers: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has alert triggers',
      optional: false,
    },
  },
  hasTimeout: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has timeout configured',
      optional: false,
    },
  },
  hasConcurrency: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has concurrency configured',
      optional: false,
    },
  },
  hasOnFailure: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow has on-failure handlers',
      optional: false,
    },
  },
  cancellationReason: {
    type: 'text',
    _meta: {
      description: 'The cancellation reason',
      optional: true,
    },
  },
  cancelledBy: {
    type: 'keyword',
    _meta: {
      description: 'Who cancelled the workflow',
      optional: true,
    },
  },
  executedStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that were executed before cancellation',
      optional: false,
    },
  },
  successfulStepCount: {
    type: 'integer',
    _meta: {
      description: 'Number of steps that completed successfully before cancellation',
      optional: false,
    },
  },
  executedConnectorTypes: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Connector type that was used',
      },
    },
    _meta: {
      description: 'Array of connector types that were actually used in execution',
      optional: false,
    },
  },
  maxExecutionDepth: {
    type: 'integer',
    _meta: {
      description: 'Maximum execution depth (nested scopes)',
      optional: false,
    },
  },
  hasRetries: {
    type: 'boolean',
    _meta: {
      description: 'Whether any steps were retried',
      optional: false,
    },
  },
  hasErrorHandling: {
    type: 'boolean',
    _meta: {
      description: 'Whether any steps used on-failure handlers (fallback, continue)',
      optional: false,
    },
  },
  uniqueStepIdsExecuted: {
    type: 'integer',
    _meta: {
      description: 'Number of unique step IDs that were executed (accounts for loops/retries)',
      optional: false,
    },
  },
  queueDelayMs: {
    type: 'long',
    _meta: {
      description:
        'Queue delay in milliseconds - time from when workflow was queued/scheduled to when it started executing. Only present when workflow was queued due to concurrency limits or scheduling.',
      optional: true,
    },
  },
  emitToStartMs: {
    type: 'long',
    _meta: {
      description:
        'Time from event dispatch to workflow execution start in milliseconds. Only present for event-driven executions when dispatch metadata is available.',
      optional: true,
    },
  },
  timedOut: {
    type: 'boolean',
    _meta: {
      description: 'Whether the workflow execution timed out',
      optional: false,
    },
  },
  timeoutMs: {
    type: 'long',
    _meta: {
      description: 'Configured timeout in milliseconds. Only present when timeout is configured.',
      optional: true,
    },
  },
  timeoutExceededByMs: {
    type: 'long',
    _meta: {
      description:
        'How much the timeout was exceeded by in milliseconds. Only present when workflow timed out.',
      optional: true,
    },
  },
  stepDurations: {
    type: 'array',
    items: {
      type: 'pass_through',
      _meta: {
        description: 'Step duration entry with stepId, stepType (optional), and duration',
      },
    },
    _meta: {
      description:
        'Array of step durations with step identification. Only includes steps that have completed (have both startedAt and finishedAt).',
      optional: true,
    },
  },
  stepAvgDurationsByType: {
    type: 'pass_through',
    _meta: {
      description:
        'Average duration per step type (dictionary with sanitized step type as key). Step types with dots are sanitized (dots replaced with underscores) for proper ES field indexing. E.g., { "if": 100, "console": 40, "elasticsearch_search": 250 }',
      optional: true,
    },
  },
  ...outputSizeTelemetrySchema,
};

const eventDrivenExecutionSuppressedSchema: RootSchema<EventDrivenExecutionSuppressedParams> = {
  ...eventDrivenExecutionSuppressedBaseSchema,
  ...eventNameSchema,
  logTriggerEventsEnabled: {
    type: 'boolean',
    _meta: {
      description: 'Whether trigger-event audit logging is enabled when suppression ran',
      optional: false,
    },
  },
};

const triggerEventDispatchedSchema: RootSchema<TriggerEventDispatchedParams> = {
  eventName: {
    type: 'keyword',
    _meta: { description: 'Human-readable name of this telemetry event', optional: false },
  },
  triggerId: {
    type: 'keyword',
    _meta: {
      description: 'Event trigger id handled by workflows trigger event handler',
      optional: false,
    },
  },
  executionEnabled: {
    type: 'boolean',
    _meta: { description: 'Whether event-driven execution is enabled', optional: false },
  },
  logEventsEnabled: {
    type: 'boolean',
    _meta: { description: 'Whether trigger event audit logging is enabled', optional: false },
  },
  eventChainDepth: {
    type: 'integer',
    _meta: {
      description: 'Event-chain depth at this emit (from request chain context; 0 for root emits)',
      optional: false,
    },
  },
  eventId: {
    type: 'keyword',
    _meta: {
      description:
        'UUID for this trigger dispatch; correlates with trigger-events audit, context.metadata.eventId, and execution dispatchEventId',
      optional: false,
    },
  },
  sourceExecutionId: {
    type: 'keyword',
    _meta: {
      description: 'Workflow execution id of the chain hop that emitted this event, when set',
      optional: true,
    },
  },
  auditOnly: {
    type: 'boolean',
    _meta: {
      description:
        'True when event-driven execution is disabled but trigger event logging still ran (audit path)',
      optional: false,
    },
  },
  subscriberResolutionMs: {
    type: 'long',
    _meta: {
      description:
        'Elapsed milliseconds spent resolving/filtering subscribed workflows for this trigger dispatch',
      optional: true,
    },
  },
  subscribedCount: {
    type: 'integer',
    _meta: { description: 'Number of subscribed workflows returned from storage', optional: false },
  },
  disabledCount: {
    type: 'integer',
    _meta: {
      description: 'Number of subscribed workflows skipped because disabled',
      optional: false,
    },
  },
  connectorIdMismatchCount: {
    type: 'integer',
    _meta: {
      description: 'Number of workflows filtered out because connector-id did not match',
      optional: false,
    },
  },
  kqlFalseCount: {
    type: 'integer',
    _meta: { description: 'Number of workflows filtered out by KQL false result', optional: false },
  },
  kqlErrorCount: {
    type: 'integer',
    _meta: {
      description: 'Number of workflows filtered out by KQL evaluation error',
      optional: false,
    },
  },
  matchedCount: {
    type: 'integer',
    _meta: {
      description: 'Number of workflows matched after enabled, connector-id, and KQL checks',
      optional: false,
    },
  },
  depthSkippedCount: {
    type: 'integer',
    _meta: {
      description: 'Number of matched workflows skipped by max event chain depth',
      optional: false,
    },
  },
  workflowEventsIgnoreSkippedCount: {
    type: 'integer',
    _meta: {
      description:
        'Number of matched workflows skipped because on.workflowEvents is ignore and the emit was workflow-attributed',
      optional: false,
    },
  },
  workflowEventsCycleSkippedCount: {
    type: 'integer',
    _meta: {
      description:
        'Number of matched workflows skipped by the event-chain cycle guard (avoid-loop default)',
      optional: false,
    },
  },
  scheduledAttemptCount: {
    type: 'integer',
    _meta: { description: 'Number of schedule attempts sent to execution engine', optional: false },
  },
  scheduledSuccessCount: {
    type: 'integer',
    _meta: { description: 'Number of successful schedule calls', optional: false },
  },
  scheduledFailureCount: {
    type: 'integer',
    _meta: { description: 'Number of failed schedule calls', optional: false },
  },
};

const workflowExecutionTaskPerformanceSchema: RootSchema<WorkflowExecutionTaskPerformanceParams> = {
  ...eventNameSchema,
  workflowExecutionId: {
    type: 'keyword',
    _meta: { description: 'The workflow execution ID', optional: false },
  },
  workflowId: {
    type: 'keyword',
    _meta: { description: 'The workflow ID', optional: false },
  },
  spaceId: {
    type: 'keyword',
    _meta: { description: 'The space ID', optional: false },
  },
  isTestRun: {
    type: 'boolean',
    _meta: { description: 'Whether this is a test run', optional: false },
  },
  taskType: {
    type: 'keyword',
    _meta: {
      description: 'Task entrypoint that owned this metrics lifetime: run or resume',
      optional: false,
    },
  },
  executionStatus: {
    type: 'keyword',
    _meta: { description: 'Execution status when the task ended', optional: false },
  },
  writes: {
    type: 'long',
    _meta: { description: 'Number of step IO writes in this task', optional: false },
  },
  reads: {
    type: 'long',
    _meta: { description: 'Number of step IO reads in this task', optional: false },
  },
  liveHits: {
    type: 'long',
    _meta: {
      description: 'Reads satisfied from pending/in-flight IO (not yet left the write pipeline)',
      optional: false,
    },
  },
  cacheHits: {
    type: 'long',
    _meta: { description: 'Reads satisfied from the step IO LRU', optional: false },
  },
  hitRate: {
    type: 'float',
    _meta: {
      description: 'Memory hit rate: (liveHits + cacheHits) / reads; 0 when no reads',
      optional: false,
    },
  },
  esFetches: {
    type: 'long',
    _meta: {
      description: 'IO document ids requested from Elasticsearch while rehydrating',
      optional: false,
    },
  },
  esFetchCalls: {
    type: 'long',
    _meta: { description: 'getByIds round trips used for rehydration', optional: false },
  },
  esFetchTotalMs: {
    type: 'long',
    _meta: { description: 'Sum of getByIds wall times in milliseconds', optional: false },
  },
  esFetchMaxMs: {
    type: 'long',
    _meta: {
      description: 'Slowest getByIds wall time in milliseconds; 0 when none ran',
      optional: false,
    },
  },
  esFetchAverageMs: {
    type: 'float',
    _meta: {
      description: 'Mean getByIds wall time in milliseconds; 0 when none ran',
      optional: false,
    },
  },
  rehydrationTotalMs: {
    type: 'long',
    _meta: {
      description:
        'Milliseconds the task spent blocked on step IO rehydration. Sum of each synchronous rehydration.',
      optional: false,
    },
  },
  cacheEvictions: {
    type: 'long',
    _meta: {
      description: 'LRU entries removed by byte-budget pressure during this task',
      optional: false,
    },
  },
  admitRejected: {
    type: 'long',
    _meta: {
      description:
        'Sized payloads refused by the admit ceiling or cache budget (never entered the LRU)',
      optional: false,
    },
  },
  largestPayloadBytes: {
    type: 'long',
    _meta: {
      description: 'Largest single input/output payload observed in this task; 0 when none sized',
      optional: false,
    },
  },
  cachePeakBytes: {
    type: 'long',
    _meta: { description: 'Peak LRU resident bytes during this task', optional: false },
  },
  cachePeakEntries: {
    type: 'long',
    _meta: { description: 'Peak LRU entry count during this task', optional: false },
  },
  livePeakBytes: {
    type: 'long',
    _meta: {
      description: 'Peak pending + in-flight write-pipeline bytes during this task',
      optional: false,
    },
  },
  livePeakEntries: {
    type: 'long',
    _meta: {
      description: 'Peak pending + in-flight write-pipeline entry count during this task',
      optional: false,
    },
  },
  residentPeakBytes: {
    type: 'long',
    _meta: {
      description: 'Peak unique payload bytes across live + cache (by IO document id)',
      optional: false,
    },
  },
  residentPeakEntries: {
    type: 'long',
    _meta: {
      description: 'Peak unique payload count across live + cache (by IO document id)',
      optional: false,
    },
  },
  limitMaxCacheBytes: {
    type: 'long',
    _meta: {
      description: 'Configured LRU byte budget (eviction.maxCacheSize); omitted when unbounded',
      optional: true,
    },
  },
  limitMaxAdmitBytes: {
    type: 'long',
    _meta: {
      description:
        'Configured per-entry admit ceiling (eviction.minPayloadSize); omitted when unbounded',
      optional: true,
    },
  },
};

export const workflowExecutionEventSchemas = {
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCompleted]:
    workflowExecutionCompletedSchema,
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionFailed]: workflowExecutionFailedSchema,
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionCancelled]:
    workflowExecutionCancelledSchema,
  [WorkflowExecutionTelemetryEventTypes.EventDrivenExecutionSuppressed]:
    eventDrivenExecutionSuppressedSchema,
  [WorkflowExecutionTelemetryEventTypes.TriggerEventDispatched]: triggerEventDispatchedSchema,
  [WorkflowExecutionTelemetryEventTypes.WorkflowExecutionTaskPerformance]:
    workflowExecutionTaskPerformanceSchema,
};
