/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { ConversationWithoutRoundsWithPermissions } from '@kbn/agent-builder-common';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { InvestigationRunStatus } from '../../../common/investigations/investigation';

export type InProgressCandidate = Pick<ConversationWithoutRoundsWithPermissions, 'id' | 'metadata'>;

export interface InProgressResolverDeps {
  getWorkflowsManagement: () => WorkflowsServerPluginSetup['management'] | undefined;
  getProposals: () => ProposalsPluginStart | undefined;
  logger: Logger;
}

/**
 * Whether investigations are being worked on: open, with no proposal awaiting a decision, and with
 * at least one of their `workflow_execution_ids` not in a terminal status. Nothing is stored;
 * every read asks again, and only for the investigations being read, because a workflow execution
 * does not name the investigation it works on.
 *
 * Executions and proposals are read without the caller's Workflows or proposals privileges, so
 * only the ids of the investigations in progress leave this module. An execution that cannot be
 * read counts as finished, and any other failed lookup is logged and counts as not in progress:
 * reads must not fail on it.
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
      const pendingProposals = await this.countPendingProposals(
        candidates.map(({ id }) => id),
        spaceId
      );
      const waitingOnWorkers = candidates.filter(({ id }) => !pendingProposals.get(id));
      const running = await this.findRunningExecutionIds(
        workflowsManagement,
        request,
        spaceId,
        waitingOnWorkers.flatMap(({ executionIds }) => executionIds)
      );
      return new Set(
        waitingOnWorkers
          .filter(({ executionIds }) => executionIds.some((id) => running.has(id)))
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

  /** Same definition as `pending_proposal_count`, but without the caller's proposals privilege. */
  private async countPendingProposals(
    conversationIds: string[],
    spaceId: string
  ): Promise<Map<string, number>> {
    const proposals = this.deps.getProposals();
    if (!proposals) {
      return new Map();
    }
    return proposals.getProposalsService().countPendingByConversationIds(conversationIds, spaceId);
  }

  private async findRunningExecutionIds(
    workflowsManagement: WorkflowsServerPluginSetup['management'],
    request: KibanaRequest,
    spaceId: string,
    executionIds: string[]
  ): Promise<Set<string>> {
    if (executionIds.length === 0) {
      return new Set();
    }
    try {
      const executions = await workflowsManagement.getWorkflowExecutionStatuses(
        [...new Set(executionIds)],
        spaceId,
        { request }
      );
      return new Set(
        executions.filter(({ status }) => !isTerminalStatus(status)).map(({ id }) => id)
      );
    } catch (error) {
      this.deps.logger.debug(`Could not read workflow executions: ${errorMessage(error)}`);
      return new Set();
    }
  }
}

const toWorkflowExecutionIds = (metadata: InProgressCandidate['metadata']): string[] => {
  const ids = metadata?.workflow_execution_ids;
  return Array.isArray(ids) ? ids.filter((id) => id.length > 0) : [];
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
