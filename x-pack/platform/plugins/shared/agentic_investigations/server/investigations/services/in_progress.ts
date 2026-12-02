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

export type InProgressCandidate = Pick<ConversationWithoutRoundsWithPermissions, 'id' | 'metadata'>;

export interface InProgressResolverDeps {
  getWorkflowsManagement: () => WorkflowsServerPluginSetup['management'] | undefined;
  logger: Logger;
}

type WorkflowsManagement = WorkflowsServerPluginSetup['management'];

/**
 * Whether investigations are being worked on: open, with at least one of their
 * `workflow_execution_ids` running and not parked. A run is parked when a run below it in its
 * sub-workflow chain waits for input, such as a proposal gate it started. Runs that are not part
 * of the chain, such as a gate an agent started on its own or a proposal left by an earlier run,
 * do not park it. A run that waits for children none of which records the chain started them
 * before the chain existed, so whether they are parked is unknown and it counts as parked too.
 * Nothing is stored; every read asks again, and only for the investigations being read, because a
 * workflow execution does not name the investigation it works on.
 *
 * Executions are read without the caller's Workflows privileges, so only the ids of the
 * investigations in progress leave this module. An execution that cannot be read counts as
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

    const descendants = await workflowsManagement.getActiveDescendantExecutions(
      running.map(({ id }) => id),
      spaceId,
      { request }
    );
    const withDescendants = new Set<string>();
    const parked = new Set<string>();
    for (const { status, executionChain } of descendants) {
      for (const { executionId } of executionChain) {
        withDescendants.add(executionId);
        if (status === ExecutionStatus.WAITING_FOR_INPUT) {
          parked.add(executionId);
        }
      }
    }
    // Children started before the chain existed are not found, so a run waiting only on such
    // children cannot be told apart from a parked one.
    const waitingOnUnknownChildren = ({ id, status }: { id: string; status: ExecutionStatus }) =>
      status === ExecutionStatus.WAITING_FOR_CHILD && !withDescendants.has(id);

    return new Set(
      running
        .filter((execution) => !parked.has(execution.id) && !waitingOnUnknownChildren(execution))
        .map(({ id }) => id)
    );
  }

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
      return executions.filter(({ status }) => !isTerminalStatus(status));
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
