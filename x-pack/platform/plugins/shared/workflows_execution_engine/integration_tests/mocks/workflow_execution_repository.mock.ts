/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ConcurrencySettings, EsWorkflowExecution } from '@kbn/workflows';
import {
  ConcurrencySlotOccupyingExecutionStatuses,
  ExecutionStatus,
  TerminalExecutionStatuses,
} from '@kbn/workflows';
import {
  getResumeContextRevert,
  getResumeInputTake,
  type ResumeResponseRef,
  type RevertResumeContextParams,
  type RevertResumeContextResult,
} from '../../server/repositories/resume_context_revert';
import type { WorkflowExecutionRepository as WorkflowExecutionRepositoryType } from '../../server/repositories/workflow_execution_repository';

export class WorkflowExecutionRepositoryMock implements Required<WorkflowExecutionRepositoryType> {
  public workflowExecutions = new Map<string, EsWorkflowExecution>();
  private revisions = new Map<string, number>();

  public countQuotaUsage: WorkflowExecutionRepositoryType['countQuotaUsage'] = async (buckets) =>
    buckets.map(
      ({ spaceId, workflowId, workflowUid, key, start, resetsAt }) =>
        Array.from(this.workflowExecutions.values()).filter(
          (run) =>
            run.spaceId === spaceId &&
            run.workflowId === workflowId &&
            (!workflowUid || run.workflowUid === workflowUid) &&
            run.quotaKey === key &&
            run.status !== ExecutionStatus.SKIPPED &&
            run.createdAt >= start &&
            run.createdAt < resetsAt
        ).length
    );

  public getWorkflowExecutionById(
    workflowExecutionId: string,
    spaceId: string
  ): Promise<EsWorkflowExecution | null> {
    return Promise.resolve(this.workflowExecutions.get(workflowExecutionId) || null);
  }

  public async getWorkflowExecutionsByIds(
    workflowExecutionIds: string[],
    spaceId: string
  ): Promise<Map<string, EsWorkflowExecution>> {
    const executionsById = new Map<string, EsWorkflowExecution>();
    for (const id of workflowExecutionIds) {
      const execution = this.workflowExecutions.get(id);
      if (execution && execution.spaceId === spaceId) {
        executionsById.set(id, execution);
      }
    }
    return executionsById;
  }

  public async getWorkflowExecutionStatusesByIds(
    workflowExecutionIds: string[],
    spaceId: string
  ): Promise<Map<string, ExecutionStatus>> {
    const executions = await this.getWorkflowExecutionsByIds(workflowExecutionIds, spaceId);
    return new Map([...executions].map(([id, { status }]) => [id, status]));
  }

  public async getWorkflowExecutionCancelState(
    workflowExecutionId: string,
    spaceId: string
  ): Promise<Pick<EsWorkflowExecution, 'cancelRequested' | 'cancelledAt' | 'cancelledBy'> | null> {
    const doc = this.workflowExecutions.get(workflowExecutionId);
    if (!doc || doc.spaceId !== spaceId) {
      return null;
    }
    const { cancelRequested, cancelledAt, cancelledBy } = doc;
    return { cancelRequested, cancelledAt, cancelledBy };
  }

  public async getWorkflowExecutionWithVersion(
    workflowExecutionId: string,
    spaceId: string
  ): ReturnType<WorkflowExecutionRepositoryType['getWorkflowExecutionWithVersion']> {
    const execution = this.workflowExecutions.get(workflowExecutionId);
    if (!execution || execution.spaceId !== spaceId) return null;
    return { execution, seqNo: this.revisions.get(workflowExecutionId) ?? 0, primaryTerm: 1 };
  }

  public async tryUpdateWorkflowExecutionWithVersion(
    update: Partial<EsWorkflowExecution> & { id: string },
    revision: { seqNo: number; primaryTerm: number }
  ): Promise<boolean> {
    if (
      !this.workflowExecutions.has(update.id) ||
      revision.primaryTerm !== 1 ||
      revision.seqNo !== (this.revisions.get(update.id) ?? 0)
    )
      return false;
    await this.updateWorkflowExecution(update);
    return true;
  }

  public createWorkflowExecution(
    workflowExecution: Partial<EsWorkflowExecution>,
    _options: { refresh?: boolean | 'wait_for' } = {}
  ): Promise<void> {
    if (!workflowExecution.id) {
      throw new Error('Workflow execution ID is required for creation');
    }

    this.revisions.set(workflowExecution.id, (this.revisions.get(workflowExecution.id) ?? -1) + 1);
    this.workflowExecutions.set(workflowExecution.id, workflowExecution as EsWorkflowExecution);
    return Promise.resolve();
  }

  public async discardUnstartedExecution(id: string, spaceId: string): Promise<void> {
    if (this.workflowExecutions.get(id)?.spaceId === spaceId) {
      this.workflowExecutions.delete(id);
      this.revisions.delete(id);
    }
  }

  public async bulkCreateWorkflowExecutions(
    executions: Array<Partial<EsWorkflowExecution>>,
    _options: { refresh?: boolean | 'wait_for' } = {}
  ): Promise<Array<{ id: string } | { id: string; error: string }>> {
    if (executions.length === 0) {
      return [];
    }

    executions.forEach((execution) => {
      if (!execution.id) {
        throw new Error('Workflow execution ID is required for bulk create');
      }
    });

    return executions.map((execution) => {
      const id = execution.id as string;
      this.revisions.set(id, (this.revisions.get(id) ?? -1) + 1);
      this.workflowExecutions.set(id, execution as EsWorkflowExecution);
      return { id };
    });
  }

  public updateWorkflowExecution(
    workflowExecution: Partial<EsWorkflowExecution>,
    _options?: { refresh?: boolean | 'wait_for' }
  ): Promise<void> {
    if (!workflowExecution.id) {
      throw new Error('Workflow execution ID is required for update');
    }

    if (!this.workflowExecutions.has(workflowExecution.id)) {
      throw new Error(`Workflow execution with ID ${workflowExecution.id} does not exist`);
    }

    this.revisions.set(workflowExecution.id, (this.revisions.get(workflowExecution.id) ?? 0) + 1);
    this.workflowExecutions.set(workflowExecution.id, {
      ...this.workflowExecutions.get(workflowExecution.id),
      ...(workflowExecution as EsWorkflowExecution),
    });
    return Promise.resolve();
  }

  public async searchWorkflowExecutions(
    query: Record<string, unknown>,
    size: number = 10
  ): Promise<Array<{ _source: EsWorkflowExecution; _id: string; _index: string }>> {
    let results = Array.from(this.workflowExecutions.values());

    // Simple query parser for bool queries with term filters
    if (query.bool && typeof query.bool === 'object') {
      const boolQuery = query.bool as {
        must?: Array<{ term?: Record<string, unknown> }>;
        must_not?: Array<{ terms?: Record<string, unknown[]> }>;
      };

      // Apply must clauses (term filters)
      if (boolQuery.must) {
        for (const clause of boolQuery.must) {
          if (clause.term) {
            for (const [field, value] of Object.entries(clause.term)) {
              results = results.filter(
                (exec) => (exec as unknown as Record<string, unknown>)[field] === value
              );
            }
          }
        }
      }

      // Apply must_not clauses (exclusions)
      if (boolQuery.must_not) {
        for (const clause of boolQuery.must_not) {
          if (clause.terms) {
            for (const [field, values] of Object.entries(clause.terms)) {
              results = results.filter(
                (exec) => !values.includes((exec as unknown as Record<string, unknown>)[field])
              );
            }
          }
        }
      }
    }

    // Apply size limit
    results = results.slice(0, size);

    // Return in Elasticsearch hit format
    return results.map((exec) => ({
      _source: exec,
      _id: exec.id,
      _index: 'workflows-executions',
    }));
  }

  public async hasRunningExecution(
    workflowId: string,
    spaceId: string,
    triggeredBy?: string
  ): Promise<boolean> {
    let results = Array.from(this.workflowExecutions.values()).filter(
      (exec) =>
        exec.workflowId === workflowId &&
        exec.spaceId === spaceId &&
        !TerminalExecutionStatuses.includes(exec.status)
    );

    if (triggeredBy) {
      results = results.filter((exec) => exec.triggeredBy === triggeredBy);
    }

    // Return true if there's at least one running execution
    return results.length > 0;
  }

  public async getRunningExecutionsByWorkflowId(
    workflowId: string,
    spaceId: string,
    triggeredBy?: string
  ): Promise<Array<{ _source: EsWorkflowExecution; _id: string; _index: string }>> {
    let results = Array.from(this.workflowExecutions.values()).filter(
      (exec) =>
        exec.workflowId === workflowId &&
        exec.spaceId === spaceId &&
        !TerminalExecutionStatuses.includes(exec.status)
    );

    if (triggeredBy) {
      results = results.filter((exec) => exec.triggeredBy === triggeredBy);
    }

    // Return in Elasticsearch hit format, limited to 1 as per the real implementation
    return results.slice(0, 1).map((exec) => ({
      _source: exec,
      _id: exec.id,
      _index: 'workflows-executions',
    }));
  }

  public async findNonTerminalExecutionIdsByWorkflowIdPage({
    spaceId,
    workflowId,
    size,
    searchAfter,
  }: {
    spaceId: string;
    workflowId: string;
    size: number;
    searchAfter?: estypes.SortResults;
  }): Promise<{
    results: string[];
    total: number;
    nextSearchAfter?: estypes.SortResults;
  }> {
    const rows = Array.from(this.workflowExecutions.values())
      .filter(
        (exec) =>
          exec.workflowId === workflowId &&
          exec.spaceId === spaceId &&
          !TerminalExecutionStatuses.includes(exec.status)
      )
      .sort((a, b) => {
        const byCreated = a.createdAt.localeCompare(b.createdAt);
        return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
      });

    const total = rows.length;

    let startIndex = 0;
    if (searchAfter && searchAfter.length >= 2) {
      const afterCreatedAt = String(searchAfter[0]);
      const afterId = String(searchAfter[1]);
      startIndex = rows.findIndex(
        (r) => r.createdAt > afterCreatedAt || (r.createdAt === afterCreatedAt && r.id > afterId)
      );
      if (startIndex === -1) {
        return { results: [], total, nextSearchAfter: undefined };
      }
    }

    const page = rows.slice(startIndex, startIndex + size);
    const results = page.map((r) => r.id);

    let nextSearchAfter: estypes.SortResults | undefined;
    if (page.length === size && page.length > 0) {
      const last = page[page.length - 1];
      nextSearchAfter = [last.createdAt, last.id];
    }

    return { results, total, nextSearchAfter };
  }

  public async getRunningExecutionsByConcurrencyGroup(
    concurrencyGroupKey: string,
    spaceId: string,
    excludeExecutionId?: string,
    size: number = 5000
  ): Promise<string[]> {
    const results = Array.from(this.workflowExecutions.values())
      .filter(
        (exec) =>
          exec.concurrencyGroupKey === concurrencyGroupKey &&
          exec.spaceId === spaceId &&
          ConcurrencySlotOccupyingExecutionStatuses.includes(exec.status) &&
          (!excludeExecutionId || exec.id !== excludeExecutionId)
      )
      .sort((a, b) => {
        const aTime = new Date(a.createdAt).getTime();
        const bTime = new Date(b.createdAt).getTime();
        return aTime - bTime !== 0 ? aTime - bTime : a.id.localeCompare(b.id);
      })
      .map((exec) => exec.id)
      .slice(0, Math.min(size, 10000)); // Cap at ES default max_result_window

    return results;
  }

  public async countExecutionsByConcurrencyGroupAndStatuses(
    concurrencyGroupKey: string,
    spaceId: string,
    statuses: readonly ExecutionStatus[],
    excludeExecutionId?: string
  ): Promise<number> {
    return Array.from(this.workflowExecutions.values()).filter(
      (exec) =>
        exec.concurrencyGroupKey === concurrencyGroupKey &&
        exec.spaceId === spaceId &&
        statuses.includes(exec.status) &&
        (!excludeExecutionId || exec.id !== excludeExecutionId)
    ).length;
  }

  public async getOldestQueuedExecutionIdByConcurrencyGroup(
    concurrencyGroupKey: string,
    spaceId: string,
    excludeExecutionIds: string[] = []
  ): Promise<string | null> {
    const sorted = Array.from(this.workflowExecutions.values())
      .filter(
        (exec) =>
          exec.concurrencyGroupKey === concurrencyGroupKey &&
          exec.spaceId === spaceId &&
          exec.status === ExecutionStatus.QUEUED &&
          !excludeExecutionIds.includes(exec.id)
      )
      .sort((a, b) => {
        const byCreated = a.createdAt.localeCompare(b.createdAt);
        return byCreated !== 0 ? byCreated : a.id.localeCompare(b.id);
      });
    return sorted[0]?.id ?? null;
  }

  public async getQueuedConcurrencyGroups(): Promise<
    Array<{
      spaceId: string;
      concurrencyGroupKey: string;
      concurrencySettings: ConcurrencySettings;
    }>
  > {
    const oldestByGroup = new Map<string, EsWorkflowExecution>();
    for (const exec of this.workflowExecutions.values()) {
      if (exec.status === ExecutionStatus.QUEUED && exec.concurrencyGroupKey) {
        const groupId = `${exec.spaceId}\0${exec.concurrencyGroupKey}`;
        const oldest = oldestByGroup.get(groupId);
        if (!oldest || exec.createdAt < oldest.createdAt) {
          oldestByGroup.set(groupId, exec);
        }
      }
    }
    return [...oldestByGroup.values()].flatMap(
      ({ spaceId, concurrencyGroupKey, workflowDefinition }) => {
        const concurrencySettings = workflowDefinition?.settings?.concurrency;
        return concurrencyGroupKey && concurrencySettings
          ? [{ spaceId, concurrencyGroupKey, concurrencySettings }]
          : [];
      }
    );
  }

  public async tryCasPromoteQueuedWorkflowExecutionToPending(params: {
    workflowExecutionId: string;
    spaceId: string;
  }): Promise<boolean> {
    const existing = this.workflowExecutions.get(params.workflowExecutionId);
    if (
      !existing ||
      existing.spaceId !== params.spaceId ||
      existing.status !== ExecutionStatus.QUEUED
    ) {
      return false;
    }
    this.revisions.set(
      params.workflowExecutionId,
      (this.revisions.get(params.workflowExecutionId) ?? 0) + 1
    );
    this.workflowExecutions.set(params.workflowExecutionId, {
      ...existing,
      status: ExecutionStatus.PENDING,
    });
    return true;
  }

  public async tryRevertResumeContext(
    params: RevertResumeContextParams
  ): Promise<RevertResumeContextResult> {
    const existing = this.workflowExecutions.get(params.workflowExecutionId);
    if (!existing) {
      return 'not_found';
    }
    const revert = getResumeContextRevert(existing, params);
    if ('skip' in revert) {
      return revert.skip;
    }
    // Elasticsearch merges a partial `context`; this in-memory update replaces it, so merge here.
    await this.updateWorkflowExecution({
      id: existing.id,
      context: { ...existing.context, ...revert.context },
    });
    return 'reverted';
  }

  public async tryTakeResumeInput(ref: ResumeResponseRef): Promise<boolean> {
    const existing = this.workflowExecutions.get(ref.workflowExecutionId);
    if (!existing) {
      return false;
    }
    const take = getResumeInputTake(existing, ref);
    if (take.context) {
      // Elasticsearch merges a partial `context`; this in-memory update replaces it, so merge here.
      await this.updateWorkflowExecution({
        id: existing.id,
        context: { ...existing.context, ...take.context },
      });
    }
    return take.outcome === 'taken';
  }

  public async bulkUpdateWorkflowExecutions(
    updates: Array<Partial<EsWorkflowExecution>>
  ): Promise<void> {
    if (updates.length === 0) {
      return;
    }

    // Validate all IDs are present
    for (const update of updates) {
      if (!update.id) {
        throw new Error('Workflow execution ID is required for bulk update');
      }
    }

    // Validate all executions exist (matching Elasticsearch document_missing_exception behavior)
    const missingIds: string[] = [];
    for (const update of updates) {
      if (!this.workflowExecutions.has(update.id!)) {
        missingIds.push(update.id!);
      }
    }

    if (missingIds.length > 0) {
      throw new Error(
        `Failed to update ${missingIds.length} workflow executions: ${JSON.stringify(
          missingIds.map((id) => ({
            id,
            error: { type: 'document_missing_exception', reason: 'document missing' },
            status: 404,
          }))
        )}`
      );
    }

    // Perform updates
    for (const update of updates) {
      await this.updateWorkflowExecution(update);
    }
  }
}
