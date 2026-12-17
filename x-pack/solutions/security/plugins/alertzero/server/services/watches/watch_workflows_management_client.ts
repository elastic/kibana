/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import dateMath from '@kbn/datemath';
import { ExecutionStatus } from '@kbn/workflows';
import { ALERTZERO_ACTION_WORKFLOW_IDS } from '@kbn/workflows/managed';
import type {
  UpdatedWorkflowResponseDto,
  WorkflowDetailDto,
  WorkflowExecutionDto,
  WorkflowExecutionListDto,
  WorkflowListDto,
  WorkflowStepExecutionDto,
} from '@kbn/workflows';
import { InvalidStartedAfterError } from './invalid_started_after_error';

/** `managedBy` stamped on AlertZero managed workflow executions. */
const ALERTZERO_MANAGED_BY = 'alertzero';

/** Fields `getStepOutputs` always reads back, so an output can be keyed to its execution. */
const STEP_OUTPUT_REQUIRED_SOURCE_FIELDS = ['workflowRunId', 'stepId'] as const;
/**
 * Step documents per execution read when a step id is shared (one carries the output). A step with
 * a retry and a fallback writes one document per attempt plus wrapper documents: the shipped
 * `classify_alerts` step uses `max-attempts: 2` plus a fallback, so 5 leaves headroom. A larger
 * `max-attempts` would silently truncate the oldest runs of a page, which then read as having no
 * output; raise this together with it.
 */
const STEP_DOCUMENTS_PER_EXECUTION = 5;
const MAX_STEP_DOCUMENTS = 10000;
/** Records of one `workflow.execute` step read to find its child id: the step plus retry/fallback wrappers. */
const CHILD_EXECUTION_RECORDS = 5;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Structural subset of WorkflowsManagementApi used by AlertZero Worker enablement and recent runs.
 * Typed locally to avoid a tsconfig project-reference cycle.
 */
export interface WatchWorkflowsManagementClient {
  getWorkflows(
    params: {
      tags?: string[];
      size?: number;
      page?: number;
      enabled?: boolean[];
      managedFilter?: 'all' | 'managed' | 'unmanaged';
      visibilityContext?: string[];
    },
    spaceId: string,
    request: KibanaRequest,
    options?: { includeExecutionHistory?: boolean; includeManagedExecutionHistory?: boolean }
  ): Promise<WorkflowListDto>;

  getWorkflow(
    id: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowDetailDto | null>;

  getWorkflowExecutions(
    params: { workflowId: string; page?: number; size?: number },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto>;

  /**
   * Failed AlertZero managed executions in the trailing 24 hours, across workflows.
   * Test runs are included: the Workflows editor Run button records one.
   */
  searchFailedManagedExecutions(
    params: { page: number; size: number },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto>;

  /** The newest execution of one workflow in any status, so a later success can be told from a failure. */
  getLatestWorkflowExecution(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto['results'][number] | undefined>;

  /**
   * The newest execution of one workflow that reached a final status. `skipped` (dropped by the
   * concurrency rule) and in-progress executions never count, so this is "the last sweep".
   */
  getLatestFinishedWorkflowExecution(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto['results'][number] | undefined>;

  getWorkflowExecution(
    workflowExecutionId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionDto | null>;

  /**
   * The executions with the given ids (managed ones included) in one search, as list items: no
   * `context`, definition or steps. An id that does not exist, or that the caller may not read, is
   * absent from the result.
   */
  getExecutionsByIds(
    workflowExecutionIds: string[],
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto['results']>;

  /**
   * Executions of one workflow started at or after `startedAfter` (ISO date or date math such as
   * `now-7d`), by start time. Managed executions are included. List items carry no `context`, so
   * an execution's inputs come from `getExecutionInputs`. Throws `InvalidStartedAfterError` for a
   * value that does not parse, because the Workflows API silently drops such a bound.
   */
  searchExecutions(
    params: {
      workflowId: string;
      startedAfter: string;
      sortOrder: 'asc' | 'desc';
      page: number;
      size: number;
    },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto>;

  /**
   * The output of one step across many executions of a workflow, keyed by `workflowExecutionId`.
   * An execution with no such step, or whose step has no output, is absent from the map.
   */
  getStepOutputs(
    params: {
      workflowId: string;
      stepId: string;
      workflowExecutionIds: string[];
      sourceIncludes?: string[];
    },
    spaceId: string,
    request: KibanaRequest
  ): Promise<Map<string, unknown>>;

  /**
   * The inputs one execution was started with (`context.inputs`), without loading its steps.
   * `undefined` when the execution is not found or has no object inputs.
   */
  getExecutionInputs(
    workflowExecutionId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<Record<string, unknown> | undefined>;

  /**
   * One step of one execution with its output, read without loading the output of every other
   * step in the run. Returns the document that carries the step's result when the id is shared.
   */
  getStepExecution(
    params: { workflowId: string; workflowExecutionId: string; stepId: string },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowStepExecutionDto | undefined>;

  /**
   * The id of the execution a `workflow.execute` step started (`state.executionId` of its record),
   * read without loading the step's output. `undefined` when the step has no such record or no
   * record carries a string id; retry/fallback wrapper records, whose `state` has no id, are skipped.
   */
  getChildExecutionId(
    params: { workflowId: string; workflowExecutionId: string; stepId: string },
    spaceId: string,
    request: KibanaRequest
  ): Promise<string | undefined>;

  /**
   * Every step record of one execution under the given step ids, as many per id as the engine
   * wrote (wrapper records included), limited to `sourceIncludes` and at most `size` records.
   */
  getStepRecords(
    params: {
      workflowId: string;
      workflowExecutionId: string;
      stepIds: string[];
      sourceIncludes: string[];
      size: number;
    },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowStepExecutionDto[]>;

  cancelAllActiveWorkflowExecutions(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<void>;

  /**
   * Only `{ enabled }` is safe to send for a managed workflow — the Workflows API treats an
   * enablement-only update as permitted and throws `ManagedWorkflowUpdateForbiddenError` for
   * anything else unless `allowManagedWorkflowMutation` is set. After a settings install this
   * call also resynchronizes Task Manager.
   */
  updateWorkflow(
    id: string,
    workflow: { enabled: boolean },
    spaceId: string,
    request: KibanaRequest
  ): Promise<UpdatedWorkflowResponseDto>;
}

export class WatchWorkflowsManagementClientImpl implements WatchWorkflowsManagementClient {
  constructor(private readonly management: NonNullable<WorkflowsServerPluginSetup['management']>) {}

  getWorkflows(
    params: {
      tags?: string[];
      size?: number;
      page?: number;
      enabled?: boolean[];
      managedFilter?: 'all' | 'managed' | 'unmanaged';
      visibilityContext?: string[];
    },
    spaceId: string,
    request: KibanaRequest,
    options?: { includeExecutionHistory?: boolean; includeManagedExecutionHistory?: boolean }
  ): Promise<WorkflowListDto> {
    return this.management.getClient(request).getWorkflows(
      {
        ...params,
        size: params.size ?? 100,
        page: params.page ?? 1,
      },
      spaceId,
      options
    );
  }

  getWorkflow(
    id: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowDetailDto | null> {
    return this.management.getClient(request).getWorkflow(id, spaceId);
  }

  getWorkflowExecutions(
    params: { workflowId: string; page?: number; size?: number },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto> {
    return this.management.getClient(request).getWorkflowExecutions(params, spaceId);
  }

  searchFailedManagedExecutions(
    params: { page: number; size: number },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto> {
    return this.management.searchExecutionsView(
      {
        request,
        statuses: [ExecutionStatus.FAILED],
        finishedAfter: 'now-24h',
        includeManagedExecutions: true,
        query: {
          bool: {
            filter: [{ term: { managedBy: ALERTZERO_MANAGED_BY } }],
            must_not: [{ terms: { originManagedWorkflowId: [...ALERTZERO_ACTION_WORKFLOW_IDS] } }],
          },
        },
        sortField: 'finishedAt',
        sortOrder: 'desc',
        page: params.page,
        size: params.size,
      },
      spaceId
    );
  }

  async getLatestWorkflowExecution(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto['results'][number] | undefined> {
    const { results } = await this.management.searchExecutionsView(
      {
        request,
        includeManagedExecutions: true,
        query: { bool: { filter: [{ term: { workflowId } }] } },
        sortField: 'createdAt',
        sortOrder: 'desc',
        page: 1,
        size: 1,
      },
      spaceId
    );
    return results[0];
  }

  async getLatestFinishedWorkflowExecution(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto['results'][number] | undefined> {
    const { results } = await this.management.searchExecutionsView(
      {
        request,
        includeManagedExecutions: true,
        statuses: [
          ExecutionStatus.COMPLETED,
          ExecutionStatus.FAILED,
          ExecutionStatus.CANCELLED,
          ExecutionStatus.TIMED_OUT,
        ],
        query: { bool: { filter: [{ term: { workflowId } }] } },
        sortField: 'createdAt',
        sortOrder: 'desc',
        page: 1,
        size: 1,
      },
      spaceId
    );
    return results[0];
  }

  getWorkflowExecution(
    workflowExecutionId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionDto | null> {
    return this.management.getClient(request).getWorkflowExecution(workflowExecutionId, spaceId);
  }

  async getExecutionsByIds(
    workflowExecutionIds: string[],
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto['results']> {
    const ids = [...new Set(workflowExecutionIds)];
    if (ids.length === 0) return [];

    const { results } = await this.management.searchExecutionsView(
      {
        request,
        includeManagedExecutions: true,
        query: { ids: { values: ids } },
        page: 1,
        size: ids.length,
      },
      spaceId
    );
    return results;
  }

  async searchExecutions(
    {
      workflowId,
      startedAfter,
      sortOrder,
      page,
      size,
    }: {
      workflowId: string;
      startedAfter: string;
      sortOrder: 'asc' | 'desc';
      page: number;
      size: number;
    },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowExecutionListDto> {
    if (!dateMath.parse(startedAfter)?.isValid()) {
      throw new InvalidStartedAfterError(startedAfter);
    }
    return this.management.searchExecutionsView(
      {
        request,
        query: { term: { workflowId } },
        startedAfter,
        includeManagedExecutions: true,
        trackTotalHits: true,
        sortField: 'startedAt',
        sortOrder,
        page,
        size,
      },
      spaceId
    );
  }

  async getStepOutputs(
    {
      workflowId,
      stepId,
      workflowExecutionIds,
      sourceIncludes = ['output'],
    }: {
      workflowId: string;
      stepId: string;
      workflowExecutionIds: string[];
      sourceIncludes?: string[];
    },
    spaceId: string,
    request: KibanaRequest
  ): Promise<Map<string, unknown>> {
    const outputs = new Map<string, unknown>();
    if (workflowExecutionIds.length === 0) return outputs;

    const { results } = await this.management.searchStepExecutions(
      {
        request,
        workflowId,
        stepId,
        workflowExecutionIds,
        includeOutput: true,
        sourceIncludes: [...new Set([...sourceIncludes, ...STEP_OUTPUT_REQUIRED_SOURCE_FIELDS])],
        page: 1,
        size: Math.min(
          workflowExecutionIds.length * STEP_DOCUMENTS_PER_EXECUTION,
          MAX_STEP_DOCUMENTS
        ),
      },
      spaceId
    );
    for (const { workflowRunId, output } of results) {
      // A step wrapped in retry/fallback has wrapper documents under the same step id that store
      // `output: null`; skipping both `undefined` and `null` keeps them from overwriting the
      // document that carries the output.
      if (output !== undefined && output !== null) outputs.set(workflowRunId, output);
    }
    return outputs;
  }

  async getExecutionInputs(
    workflowExecutionId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<Record<string, unknown> | undefined> {
    const execution = await this.management.getWorkflowExecution(workflowExecutionId, spaceId, {
      omitStepExecutions: true,
      includeInput: true,
      request,
    });
    const inputs = execution?.context?.inputs;
    return isPlainObject(inputs) ? inputs : undefined;
  }

  async getStepExecution(
    {
      workflowId,
      workflowExecutionId,
      stepId,
    }: { workflowId: string; workflowExecutionId: string; stepId: string },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowStepExecutionDto | undefined> {
    const { results } = await this.management.searchStepExecutions(
      {
        request,
        workflowId,
        stepId,
        workflowExecutionIds: [workflowExecutionId],
        includeOutput: true,
        sourceIncludes: ['stepId', 'startedAt', 'finishedAt', 'output'],
        page: 1,
        size: 5,
      },
      spaceId
    );
    // Latent only: this skips `undefined` but not `null`, unlike `getStepOutputs` (see its handling
    // of retry/fallback wrapper documents), so a wrapper with `output: null` could be returned for
    // a step that has them. Its one caller reads a plain gate step.
    return results.find(({ output }) => output !== undefined) ?? results[0];
  }

  async getChildExecutionId(
    {
      workflowId,
      workflowExecutionId,
      stepId,
    }: { workflowId: string; workflowExecutionId: string; stepId: string },
    spaceId: string,
    request: KibanaRequest
  ): Promise<string | undefined> {
    const { results } = await this.management.searchStepExecutions(
      {
        request,
        workflowId,
        stepId,
        stepType: 'workflow.execute',
        workflowExecutionIds: [workflowExecutionId],
        sourceIncludes: ['stepId', 'stepType', 'state'],
        page: 1,
        size: CHILD_EXECUTION_RECORDS,
      },
      spaceId
    );
    for (const { state } of results) {
      const executionId = state?.executionId;
      if (typeof executionId === 'string' && executionId.length > 0) return executionId;
    }
    return undefined;
  }

  async getStepRecords(
    {
      workflowId,
      workflowExecutionId,
      stepIds,
      sourceIncludes,
      size,
    }: {
      workflowId: string;
      workflowExecutionId: string;
      stepIds: string[];
      sourceIncludes: string[];
      size: number;
    },
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowStepExecutionDto[]> {
    const { results } = await this.management.searchStepExecutions(
      {
        request,
        workflowId,
        stepId: stepIds,
        workflowExecutionIds: [workflowExecutionId],
        sourceIncludes,
        page: 1,
        size,
      },
      spaceId
    );
    return results;
  }

  cancelAllActiveWorkflowExecutions(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<void> {
    return this.management.cancelAllActiveWorkflowExecutions(workflowId, spaceId, request);
  }

  updateWorkflow(
    id: string,
    workflow: { enabled: boolean },
    spaceId: string,
    request: KibanaRequest
  ): Promise<UpdatedWorkflowResponseDto> {
    return this.management.updateWorkflow(id, workflow, spaceId, request);
  }
}
