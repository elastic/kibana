/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { ExecutionStatus, isTerminalStatus, NonTerminalExecutionStatuses } from '@kbn/workflows';
import type {
  WorkflowExecutionListItemDto,
  WorkflowExecutionCollapseField,
  WorkflowExecutionSortField,
  WorkflowExecutionSortOrder,
} from '@kbn/workflows';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import {
  SignificantEventsWorkflowStatus,
  type SignificantEventsWorkflowStatusResult,
} from '@kbn/significant-events-schema';
import { WorkflowNotFoundError } from './workflow_not_found_error';

export interface WorkflowExecutionQueryParams {
  size?: number;
  statuses?: ExecutionStatus[];
  concurrencyGroupKey?: string;
  sortField?: WorkflowExecutionSortField;
  sortOrder?: WorkflowExecutionSortOrder;
  collapse?: WorkflowExecutionCollapseField;
}

interface WorkflowExecutionGetParams {
  request: KibanaRequest;
  id: string;
  spaceId: string;
  options?: Omit<
    Parameters<WorkflowsServerPluginSetup['management']['getWorkflowExecution']>[2],
    'request'
  >;
}

interface WorkflowExecutionCancelParams {
  id: string;
  spaceId: string;
  request: KibanaRequest;
}

/**
 * Generic adapter over the workflow management API.
 * `TInput` types the inputs passed to `execute`; the cast to
 * `Record<string, unknown>` for the underlying API is done internally.
 */
/** Whether the execution started before the given ISO time. */
export const isStartedBefore = (
  execution: Pick<WorkflowExecutionListItemDto, 'startedAt'>,
  isoTime: string
): boolean => Date.parse(execution.startedAt) < Date.parse(isoTime);

export class WorkflowExecutionService<TInput extends object = {}> {
  private readonly managementApi: WorkflowsServerPluginSetup['management'];
  private readonly workflowId: string;
  private readonly workflowSpaceId: string;

  constructor({
    managementApi,
    workflowId,
    workflowSpaceId,
  }: {
    managementApi: WorkflowsServerPluginSetup['management'];
    workflowId: string;
    workflowSpaceId: string;
  }) {
    this.managementApi = managementApi;
    this.workflowId = workflowId;
    this.workflowSpaceId = workflowSpaceId;
  }

  static classifyExecutionStatus(
    status: ExecutionStatus
  ): Exclude<
    SignificantEventsWorkflowStatus,
    SignificantEventsWorkflowStatus.NotStarted | SignificantEventsWorkflowStatus.BeingCanceled
  > {
    switch (status) {
      case ExecutionStatus.PENDING:
      case ExecutionStatus.QUEUED:
      case ExecutionStatus.RUNNING:
      case ExecutionStatus.WAITING:
      case ExecutionStatus.WAITING_FOR_INPUT:
      case ExecutionStatus.WAITING_FOR_CHILD:
        return SignificantEventsWorkflowStatus.InProgress;
      case ExecutionStatus.COMPLETED:
        return SignificantEventsWorkflowStatus.Completed;
      case ExecutionStatus.FAILED:
      case ExecutionStatus.TIMED_OUT:
        return SignificantEventsWorkflowStatus.Failed;
      case ExecutionStatus.CANCELLED:
      case ExecutionStatus.SKIPPED:
        return SignificantEventsWorkflowStatus.Canceled;
      default: {
        const _exhaustiveCheck: never = status;
        throw new Error(`Unhandled ExecutionStatus: ${_exhaustiveCheck}`);
      }
    }
  }

  static getFailureMessage({
    execution,
    workflowId,
  }: {
    execution: Pick<WorkflowExecutionListItemDto, 'status' | 'error'>;
    workflowId: string;
  }): string {
    if (execution.status === ExecutionStatus.TIMED_OUT) {
      return `Workflow ${workflowId} timed out`;
    }
    return execution.error?.message ?? 'Unknown error';
  }

  /**
   * Maps an existing execution to a status result, attaching the failure message
   * for failed runs.
   */
  static toStatusResult({
    execution,
    workflowId,
  }: {
    execution: WorkflowExecutionListItemDto;
    workflowId: string;
  }): SignificantEventsWorkflowStatusResult {
    const status = WorkflowExecutionService.classifyExecutionStatus(execution.status);
    const { id: executionId, finishedAt } = execution;

    if (status === SignificantEventsWorkflowStatus.Failed) {
      return {
        status: SignificantEventsWorkflowStatus.Failed,
        executionId,
        finishedAt,
        error: WorkflowExecutionService.getFailureMessage({ execution, workflowId }),
      };
    }

    if (status === SignificantEventsWorkflowStatus.InProgress) {
      return { status, executionId };
    }

    return { status, executionId, finishedAt };
  }

  async getStatus({
    request,
    spaceId,
    queryParams,
    ignoreStartedBefore,
  }: {
    request: KibanaRequest;
    spaceId: string;
    queryParams?: WorkflowExecutionQueryParams;
    /** ISO time; a last execution that started earlier counts as no execution. */
    ignoreStartedBefore?: string;
  }): Promise<SignificantEventsWorkflowStatusResult> {
    const lastExecution = await this.getLastExecution(spaceId, request, queryParams);

    if (
      !lastExecution ||
      (ignoreStartedBefore !== undefined && isStartedBefore(lastExecution, ignoreStartedBefore))
    ) {
      return { status: SignificantEventsWorkflowStatus.NotStarted, executionId: null };
    }

    return WorkflowExecutionService.toStatusResult({
      execution: lastExecution,
      workflowId: this.workflowId,
    });
  }

  /**
   * `TInput` is cast to `Record<string, unknown>` at the wire boundary — it
   * enforces the input shape for callers but not the underlying management API call.
   */
  async execute({
    executionSpaceId,
    inputs,
    request,
  }: {
    executionSpaceId: string;
    inputs?: TInput;
    request: KibanaRequest;
  }): Promise<string> {
    const workflow = await this.managementApi
      .getClient(request)
      .getWorkflow(this.workflowId, this.workflowSpaceId);

    if (!workflow || !workflow.definition) {
      throw new WorkflowNotFoundError(this.workflowId);
    }

    return this.managementApi.runWorkflow(
      { ...workflow, definition: workflow.definition },
      executionSpaceId,
      inputs ?? {},
      request
    );
  }

  /** Cancels all active executions, including runs hidden behind newer skipped duplicates. */
  async cancelActive(args: {
    spaceId: string;
    request: KibanaRequest;
    concurrencyGroupKey: string;
  }): Promise<string | null> {
    const { executions, failures } = await this.cancelActiveExecutions(args);
    if (failures.length > 0) {
      throw failures[0];
    }
    return executions[0]?.id ?? null;
  }

  /**
   * Like {@link cancelActive}, and returns the executions it asked to stop together with the cancel
   * failures instead of throwing. A cancel can throw after the engine already marked the run (the
   * wake task of a run that is mid-step is busy, say), so the caller needs the executions to act on
   * them before it rethrows.
   */
  async cancelActiveExecutions({
    spaceId,
    request,
    concurrencyGroupKey,
  }: {
    spaceId: string;
    request: KibanaRequest;
    concurrencyGroupKey: string;
  }): Promise<{ executions: WorkflowExecutionListItemDto[]; failures: unknown[] }> {
    const { results } = await this.getExecutions(
      {
        concurrencyGroupKey,
        statuses: [...NonTerminalExecutionStatuses],
        size: 10_000,
      },
      spaceId,
      request
    );
    const active = results.filter((execution) => !isTerminalStatus(execution.status));
    const outcomes = await Promise.allSettled(
      active.map(({ id }) => this.cancelExecution({ id, spaceId, request }))
    );
    return {
      executions: active,
      failures: outcomes.flatMap((outcome) =>
        outcome.status === 'rejected' ? [outcome.reason] : []
      ),
    };
  }

  async cancelLatest({
    spaceId,
    request,
    concurrencyGroupKey,
  }: {
    spaceId: string;
    request: KibanaRequest;
    concurrencyGroupKey?: string;
  }): Promise<string | null> {
    const lastExecution = await this.getLastExecution(
      spaceId,
      request,
      concurrencyGroupKey !== undefined ? { concurrencyGroupKey } : undefined
    );

    if (lastExecution && !isTerminalStatus(lastExecution.status)) {
      await this.managementApi.cancelWorkflowExecution(lastExecution.id, spaceId, request);
      return lastExecution.id;
    }

    return null;
  }

  async getExecutions(
    params: WorkflowExecutionQueryParams,
    spaceId: string,
    request: KibanaRequest
  ) {
    return this.managementApi
      .getClient(request)
      .getWorkflowExecutions({ workflowId: this.workflowId, ...params }, spaceId);
  }

  async getLastExecution(
    spaceId: string,
    request: KibanaRequest,
    queryParams?: WorkflowExecutionQueryParams
  ): Promise<WorkflowExecutionListItemDto | null> {
    const { results } = await this.getExecutions(
      { sortField: 'createdAt', sortOrder: 'desc', ...queryParams, size: 1 },
      spaceId,
      request
    );
    return results[0] ?? null;
  }

  async getExecution({ id, spaceId, options, request }: WorkflowExecutionGetParams) {
    return this.managementApi.getWorkflowExecution(id, spaceId, { ...options, request });
  }

  async cancelExecution({ id, spaceId, request }: WorkflowExecutionCancelParams): Promise<void> {
    return this.managementApi.cancelWorkflowExecution(id, spaceId, request);
  }
}
