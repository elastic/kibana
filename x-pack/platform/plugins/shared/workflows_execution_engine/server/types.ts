/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginStartContract as ActionsPluginStartContract } from '@kbn/actions-plugin/server';
import type { CloudSetup, CloudStart } from '@kbn/cloud-plugin/server';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import type { UsageApiSetup } from '@kbn/usage-api-plugin/server';
import type { BulkScheduleWorkflowResult, WorkflowExecutionEngineModel } from '@kbn/workflows';
import type {
  WorkflowsExtensionsServerPluginSetup,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';
import type { ExecutionGuard } from './execution_guards/types';
import type {
  StepExecutionsDataClient,
  WorkflowExecutionsDataClient,
} from './repositories/data_access_layer';
import type {
  SearchTriggerEventLogParams,
  SearchTriggerEventLogResult,
} from './trigger_events/event_logs/trigger_event_log_query';
import type { EmitEvent } from './trigger_events/trigger_event_handler';
import type { IWorkflowLogsQueryService } from './workflow_event_logger';

export type {
  DataClient,
  GetStepExecutionsByIdsOptions,
  GetWorkflowExecutionsByIdsOptions,
  StepExecutionsDataClient,
  WorkflowExecutionsDataClient,
} from './repositories/data_access_layer';

export interface ExecuteWorkflowResponse {
  workflowExecutionId: string;
  /**
   * Set when an execution guard refused the run and it was persisted as `skipped` instead of started.
   * Only runs that nobody waits on interactively (for example a child run) are skipped; a manual or
   * API run is refused with a `WorkflowExecutionNotAdmittedError`.
   */
  skippedReason?: string;
}

export interface ExecuteWorkflowStepResponse {
  workflowExecutionId: string;
}

/** Engine contract for `resumeWorkflowExecution` (same shape as `@kbn/workflows` `ResumeWorkflowExecutionResponseDto`). */
export interface ResumeWorkflowExecutionResponse {
  resumedBy: string;
}

export interface WorkflowsExecutionEnginePluginSetup {
  /**
   * Register an execution guard that can refuse a workflow run before it starts and stop a
   * running foreach or while loop at an iteration boundary. Call during setup.
   *
   * @throws Error if a guard with the same id is already registered
   */
  registerExecutionGuard(guard: ExecutionGuard): void;
}

export interface TriggerEventsContract {
  emitEvent: EmitEvent;
  isEnabled: boolean;
  isLogEventsEnabled: boolean;
  maxEventChainDepth: number;
  searchTriggerEventLog: (
    params: SearchTriggerEventLogParams
  ) => Promise<SearchTriggerEventLogResult>;
}

export interface WorkflowsExecutionEnginePluginStart {
  serviceAccountBindings: Pick<
    CoreStart['security']['serviceAccounts'],
    | 'isEnabled'
    | 'bindWorkload'
    | 'unbindWorkload'
    | 'getWorkloadBinding'
    | 'getWorkloadServiceAccountSummary'
  >;
  __internalStorage: {
    workflowExecutionsDataClient: WorkflowExecutionsDataClient;
    stepExecutionsDataClient: StepExecutionsDataClient;
  };
  executeWorkflow: ExecuteWorkflow;
  executeWorkflowAsServiceAccount: ExecuteWorkflowAsServiceAccount;
  executeWorkflowStep: ExecuteWorkflowStep;
  cancelWorkflowExecution: CancelWorkflowExecution;
  cancelAllActiveWorkflowExecutions: CancelAllActiveWorkflowExecutions;
  resumeWorkflowExecution: ResumeWorkflowExecution;
  workflowEventLoggerService: IWorkflowLogsQueryService;
  scheduleWorkflow: ScheduleWorkflow;
  bulkScheduleWorkflow: BulkScheduleWorkflow;
  triggerEvents: TriggerEventsContract;
}

export interface WorkflowsExecutionEnginePluginSetupDeps {
  taskManager: TaskManagerSetupContract;
  cloud: CloudSetup;
  usageApi?: UsageApiSetup;
  workflowsExtensions: WorkflowsExtensionsServerPluginSetup;
}

export interface WorkflowsExecutionEnginePluginStartDeps {
  taskManager: TaskManagerStartContract;
  actions: ActionsPluginStartContract;
  cloud: CloudStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
  licensing: LicensingPluginStart;
  spaces?: SpacesPluginStart;
}

export type ExecuteWorkflow = (
  workflow: WorkflowExecutionEngineModel,
  context: Record<string, unknown>,
  request: KibanaRequest
) => Promise<ExecuteWorkflowResponse>;

/** Starts a run of a saved workflow as its bound service account, for callers with no identity. */
export type ExecuteWorkflowAsServiceAccount = (
  workflow: WorkflowExecutionEngineModel,
  context: Record<string, unknown> & { spaceId: string }
) => Promise<ExecuteWorkflowResponse>;

export type ExecuteWorkflowStep = (
  workflow: WorkflowExecutionEngineModel,
  stepId: string,
  executionContext: Record<string, unknown> | undefined,
  contextOverride: Record<string, unknown>,
  request: KibanaRequest
) => Promise<ExecuteWorkflowStepResponse>;

export type CancelWorkflowExecution = (
  workflowExecutionId: string,
  spaceId: string,
  schedulingRequest: KibanaRequest
) => Promise<void>;

export type CancelAllActiveWorkflowExecutions = (params: {
  spaceId: string;
  workflowId: string;
  schedulingRequest: KibanaRequest;
  /**
   * Invoked for each successfully cancelled execution as paging proceeds.
   * Prefer this over accumulating ids so callers (e.g. per-execution audit)
   * never retain an unbounded list in memory.
   */
  onCancelled?: (executionId: string) => void;
}) => Promise<void>;

/**
 * Stores the response of an execution waiting for input and hands it to Task Manager. With a
 * request, a handoff that keeps failing is reverted and rejected with
 * `WorkflowResumeNotAppliedError`, as are failures before anything is written, so the caller can
 * release its claim on the waiting step. Any other rejection may have left the response pending.
 */
export type ResumeWorkflowExecution = (
  executionId: string,
  spaceId: string,
  input: Record<string, unknown>,
  request?: KibanaRequest,
  options?: {
    resumedBy?: string;
    /**
     * Requests immediate claims down the resumed chain of a managed execution answered from the
     * Kibana UI. Set it only where a person waits on the outcome; each hop forces a refresh.
     */
    fastResume?: boolean;
  }
) => Promise<ResumeWorkflowExecutionResponse>;

export type InternalResumeWorkflowExecution = (
  executionId: string,
  spaceId: string,
  context: Record<string, unknown> | undefined,
  request?: KibanaRequest,
  options?: { isUserInteractive?: boolean; requestImmediateClaim?: boolean }
) => Promise<void>;

export type ScheduleWorkflow = (
  workflow: WorkflowExecutionEngineModel,
  context: Record<string, unknown>,
  request: KibanaRequest,
  options?: { authenticatedUser?: string }
) => Promise<ExecuteWorkflowResponse>;

export type BulkScheduleWorkflow = (
  items: Array<{ workflow: WorkflowExecutionEngineModel; context: Record<string, unknown> }>,
  request: KibanaRequest
) => Promise<BulkScheduleWorkflowResult>;
