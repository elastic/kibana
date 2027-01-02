/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { ConversationWithoutRoundsWithPermissions } from '@kbn/agent-builder-common';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { InvestigationRunStatus } from '../../../common/investigations/investigation';

export type InProgressCandidate = Pick<ConversationWithoutRoundsWithPermissions, 'id' | 'metadata'>;

type WorkflowsManagement = WorkflowsServerPluginSetup['management'];

export interface InProgressResolverDeps {
  getWorkflowsManagement: () => WorkflowsManagement | undefined;
  logger: Logger;
}

/**
 * Whether investigations are being worked on: open, with at least one of their
 * `workflow_execution_ids` running and not parked. A run is parked when it, or a run below it in
 * its sub-workflow chain, waits for input, such as a proposal gate it started. Runs that are not
 * part of the chain, such as a gate an agent started on its own or a proposal left by an earlier
 * run, do not park it. Neither do runs below it that the caller cannot read, or that started
 * before the chain was recorded, so they err towards in progress. Nothing is stored; every read asks again, and only for the investigations being read, because a
 * workflow execution does not name the investigation it works on.
 *
 * Only the ids of the investigations in progress leave this module. An execution that cannot be read counts as
 * finished, and any other failed lookup is logged and counts as not in progress: reads must not
 * fail on it.
 */
export class InProgressResolver {
  constructor(private readonly deps: InProgressResolverDeps) {}

  /** The ids of the given investigations that are in progress. */
  async findInProgressIds(
    request: KibanaRequest,
    spaceId: string,
    conversations: InProgressCandidate[]
  ): Promise<Set<string>> {
    const workflowsManagement = this.deps.getWorkflowsManagement();
    const candidates = conversations
      .filter(({ metadata }) => metadata?.status !== 'closed')
      .map(({ id, metadata }) => ({ id, executionIds: toWorkflowExecutionIds(metadata) }))
      .filter(({ executionIds }) => executionIds.length > 0);
    if (!workflowsManagement || candidates.length === 0) {
      return new Set();
    }

    try {
      const working = await this.findWorkingExecutionIds(
        workflowsManagement,
        request,
        spaceId,
        candidates.flatMap(({ executionIds }) => executionIds)
      );
      return new Set(
        candidates
          .filter(({ executionIds }) => executionIds.some((id) => working.has(id)))
          .map(({ id }) => id)
      );
    } catch (error) {
      this.deps.logger.warn(`Could not resolve investigations in progress: ${errorMessage(error)}`);
      return new Set();
    }
  }

  /**
   * Which of the given open investigations have a run that ended without finishing. The latest
   * workflow execution decides: failed or timed out is `failed`, or `incomplete` when the
   * investigation already has a summary to show. A cancelled run is a choice, not a failure. Reads
   * that fail count as no failure.
   */
  async findRunStatuses(
    request: KibanaRequest,
    spaceId: string,
    conversations: InProgressCandidate[]
  ): Promise<Map<string, InvestigationRunStatus>> {
    const workflowsManagement = this.deps.getWorkflowsManagement();
    const candidates = conversations
      .filter(({ metadata }) => metadata?.status !== 'closed')
      .map(({ id, metadata }) => ({
        id,
        latestExecutionId: toWorkflowExecutionIds(metadata).at(-1),
        hasResults: typeof metadata?.summary === 'string' && metadata.summary.length > 0,
      }))
      .filter(
        (candidate): candidate is typeof candidate & { latestExecutionId: string } =>
          candidate.latestExecutionId !== undefined
      );
    if (!workflowsManagement || candidates.length === 0) {
      return new Map();
    }
    try {
      const executions = await workflowsManagement.getWorkflowExecutionStatuses(
        [...new Set(candidates.map(({ latestExecutionId }) => latestExecutionId))],
        spaceId,
        { request }
      );
      const statusById = new Map(executions.map(({ id, status }) => [id, status]));
      const result = new Map<string, InvestigationRunStatus>();
      for (const { id, latestExecutionId, hasResults } of candidates) {
        const status = statusById.get(latestExecutionId);
        if (status === ExecutionStatus.FAILED || status === ExecutionStatus.TIMED_OUT) {
          result.set(id, hasResults ? 'incomplete' : 'failed');
        }
      }
      return result;
    } catch (error) {
      this.deps.logger.debug(`Could not read workflow executions: ${errorMessage(error)}`);
      return new Map();
    }
  }

  /** Whether one investigation is in progress. */
  async isInProgress(
    request: KibanaRequest,
    spaceId: string,
    conversation: InProgressCandidate
  ): Promise<boolean> {
    const ids = await this.findInProgressIds(request, spaceId, [conversation]);
    return ids.has(conversation.id);
  }

  /** The given executions that are running and not parked. */
  private async findWorkingExecutionIds(
    workflowsManagement: WorkflowsManagement,
    request: KibanaRequest,
    spaceId: string,
    executionIds: string[]
  ): Promise<Set<string>> {
    const running = await this.readRunningExecutions(
      workflowsManagement,
      request,
      spaceId,
      executionIds
    );
    if (running.length === 0) {
      return new Set();
    }

    const counts = await workflowsManagement.getDescendantExecutionStatusCounts(
      {
        executionIds: running.map(({ id }) => id),
        statuses: [ExecutionStatus.WAITING_FOR_INPUT],
        request,
      },
      spaceId
    );
    const isParked = (id: string) => (counts[id]?.[ExecutionStatus.WAITING_FOR_INPUT] ?? 0) > 0;

    return new Set(running.map(({ id }) => id).filter((id) => !isParked(id)));
  }

  /** The given executions that are neither finished nor waiting for input themselves. */
  private async readRunningExecutions(
    workflowsManagement: WorkflowsManagement,
    request: KibanaRequest,
    spaceId: string,
    executionIds: string[]
  ): Promise<Array<{ id: string; status: ExecutionStatus }>> {
    try {
      const executions = await workflowsManagement.getWorkflowExecutionStatuses(
        [...new Set(executionIds)],
        spaceId,
        { request }
      );
      return executions.filter(
        ({ status }) => !isTerminalStatus(status) && status !== ExecutionStatus.WAITING_FOR_INPUT
      );
    } catch (error) {
      this.deps.logger.debug(`Could not read workflow executions: ${errorMessage(error)}`);
      return [];
    }
  }
}

const toWorkflowExecutionIds = (metadata: InProgressCandidate['metadata']): string[] => {
  const ids = metadata?.workflow_execution_ids;
  return Array.isArray(ids) ? ids.filter((id) => id.length > 0) : [];
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
