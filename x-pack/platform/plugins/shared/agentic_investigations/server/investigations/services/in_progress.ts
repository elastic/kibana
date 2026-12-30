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
import type { InvestigationRunFailureStatus } from '../../../common';

export type InProgressCandidate = Pick<ConversationWithoutRoundsWithPermissions, 'id' | 'metadata'>;

const toUnsuccessfulRunStatus = (
  status: ExecutionStatus | undefined
): InvestigationRunFailureStatus | undefined => {
  switch (status) {
    case ExecutionStatus.FAILED:
      return 'failed';
    case ExecutionStatus.TIMED_OUT:
      return 'timed_out';
    case ExecutionStatus.CANCELLED:
      return 'cancelled';
    default:
      return undefined;
  }
};

const MAX_FAILURE_REASON_LENGTH = 1_000;

/** `error.type` of a run whose step exceeded its `timeout`. */
const STEP_TIMEOUT_ERROR_TYPE = 'TimeoutError';

/** How an investigation's latest run ended, when it did not finish its work. */
export interface UnsuccessfulRun {
  status: InvestigationRunFailureStatus;
  /** The workflow execution of that run. */
  executionId: string;
  /** The run's error message, when the workflow recorded one. Read by `addRunDetails`. */
  reason?: string;
  /** The `title` input the run started with, for investigations Agent Builder has not titled. Read by `addRunDetails`. */
  title?: string;
  /**
   * For a cancelled run: the run of another registered workflow recorded just before it, when that
   * run failed. A step that runs a workflow cancels it when the step times out, so `addRunDetails`
   * reads this run to report the timeout instead of the cancellation.
   */
  precedingFailedExecutionId?: string;
}

export interface RunState {
  inProgress: boolean;
  /**
   * Set when the investigation is open, not in progress, and the latest run of a registered
   * investigation workflow did not succeed.
   */
  lastUnsuccessfulRun?: UnsuccessfulRun;
}

type WorkflowsManagement = WorkflowsServerPluginSetup['management'];

/** Whether a workflow's runs work on investigations, so a run of it that ends unsuccessfully fails one. */
export type IsInvestigationRun = (workflowId: string, spaceId: string) => boolean;

export interface InProgressResolverDeps {
  getWorkflowsManagement: () => WorkflowsManagement | undefined;
  /** Only the latest run a registered workflow started can make an investigation unsuccessful. */
  isInvestigationRun: IsInvestigationRun;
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
 * Only whether an investigation is in progress, and how its latest run ended when it did not
 * succeed, leave this module. An execution that cannot be read counts as finished, and any other failed lookup is logged and counts as not in progress: reads must not
 * fail on it.
 */
export class InProgressResolver {
  constructor(private readonly deps: InProgressResolverDeps) {}

  /**
   * The run state of the given investigations, by id. Open investigations with workflow
   * executions get an entry; the others are not in progress and have no unsuccessful run.
   * Reads each execution status once. The details of an unsuccessful run (its error and `title`
   * input) take one more read each, so callers that only need the states, such as a filter over
   * many investigations, pass `includeDetails: false` and add them with {@link addRunDetails} for
   * the few they report.
   */
  async findRunStates(
    request: KibanaRequest,
    spaceId: string,
    conversations: InProgressCandidate[],
    { includeDetails = true }: { includeDetails?: boolean } = {}
  ): Promise<Map<string, RunState>> {
    const workflowsManagement = this.deps.getWorkflowsManagement();
    const candidates = conversations
      .filter(({ metadata }) => metadata?.status !== 'closed')
      .map(({ id, metadata }) => ({ id, executionIds: toWorkflowExecutionIds(metadata) }))
      .filter(({ executionIds }) => executionIds.length > 0);
    if (!workflowsManagement || candidates.length === 0) {
      return new Map();
    }

    const executions = await this.readExecutions(
      workflowsManagement,
      request,
      spaceId,
      candidates.flatMap(({ executionIds }) => executionIds)
    );
    const statusById = new Map(executions.map(({ id, status }) => [id, status]));
    const workflowIdById = new Map(executions.map(({ id, workflowId }) => [id, workflowId]));
    const investigationRunIds = new Set(
      executions
        .filter(({ workflowId }) => this.deps.isInvestigationRun(workflowId, spaceId))
        .map(({ id }) => id)
    );
    const running = executions.filter(
      ({ status }) => !isTerminalStatus(status) && status !== ExecutionStatus.WAITING_FOR_INPUT
    );
    const working = await this.findWorkingExecutionIds(
      workflowsManagement,
      request,
      spaceId,
      running
    );

    const states = new Map<string, RunState>();
    for (const { id, executionIds } of candidates) {
      const inProgress = executionIds.some((executionId) => working.has(executionId));
      const state: RunState = { inProgress };
      states.set(id, state);
      if (inProgress) {
        continue;
      }
      const latestExecutionId = [...executionIds]
        .reverse()
        .find((executionId) => investigationRunIds.has(executionId));
      const status = toUnsuccessfulRunStatus(
        latestExecutionId === undefined ? undefined : statusById.get(latestExecutionId)
      );
      if (latestExecutionId !== undefined && status !== undefined) {
        const precedingFailedExecutionId =
          status === 'cancelled'
            ? findPrecedingFailedRun(executionIds, latestExecutionId, {
                isInvestigationRun: (executionId) => investigationRunIds.has(executionId),
                statusById,
                workflowIdById,
              })
            : undefined;
        state.lastUnsuccessfulRun = {
          status,
          executionId: latestExecutionId,
          ...(precedingFailedExecutionId && { precedingFailedExecutionId }),
        };
      }
    }
    return includeDetails ? this.addRunDetails(request, spaceId, states) : states;
  }

  /**
   * The given states with the error and `title` input of each unsuccessful run, one read per
   * run. A read that fails leaves its details out: reads must not fail on it.
   */
  async addRunDetails(
    request: KibanaRequest,
    spaceId: string,
    states: Map<string, RunState>
  ): Promise<Map<string, RunState>> {
    const workflowsManagement = this.deps.getWorkflowsManagement();
    const withDetails = new Map(states);
    if (!workflowsManagement) {
      return withDetails;
    }
    await Promise.all(
      [...states].map(async ([id, { inProgress, lastUnsuccessfulRun }]) => {
        if (!lastUnsuccessfulRun) {
          return;
        }
        const { precedingFailedExecutionId } = lastUnsuccessfulRun;
        const [{ errorType, ...details }, preceding] = await Promise.all([
          this.readRunDetails(
            workflowsManagement,
            request,
            spaceId,
            lastUnsuccessfulRun.executionId
          ),
          precedingFailedExecutionId
            ? this.readRunDetails(workflowsManagement, request, spaceId, precedingFailedExecutionId)
            : undefined,
        ]);
        const timedOut = preceding?.errorType === STEP_TIMEOUT_ERROR_TYPE;
        withDetails.set(id, {
          inProgress,
          lastUnsuccessfulRun: timedOut
            ? {
                ...lastUnsuccessfulRun,
                ...details,
                status: 'timed_out',
                ...(preceding.reason !== undefined && { reason: preceding.reason }),
              }
            : { ...lastUnsuccessfulRun, ...details },
        });
      })
    );
    return withDetails;
  }

  /**
   * The given running executions that are not parked. A failed lookup is logged and counts as
   * nothing working: reads must not fail on it.
   */
  private async findWorkingExecutionIds(
    workflowsManagement: WorkflowsManagement,
    request: KibanaRequest,
    spaceId: string,
    running: Array<{ id: string }>
  ): Promise<Set<string>> {
    if (running.length === 0) {
      return new Set();
    }
    try {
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
    } catch (error) {
      this.deps.logger.warn(`Could not resolve investigations in progress: ${errorMessage(error)}`);
      return new Set();
    }
  }

  /** The statuses of the given executions. One that cannot be read is left out. */
  private async readExecutions(
    workflowsManagement: WorkflowsManagement,
    request: KibanaRequest,
    spaceId: string,
    executionIds: string[]
  ): Promise<Array<{ id: string; workflowId: string; status: ExecutionStatus }>> {
    try {
      return await workflowsManagement.getWorkflowExecutionStatuses(
        [...new Set(executionIds)],
        spaceId,
        { request }
      );
    } catch (error) {
      this.deps.logger.debug(`Could not read workflow executions: ${errorMessage(error)}`);
      return [];
    }
  }

  /** The error and `title` input of an execution. A failed read leaves them out. */
  private async readRunDetails(
    workflowsManagement: WorkflowsManagement,
    request: KibanaRequest,
    spaceId: string,
    executionId: string
  ): Promise<Pick<UnsuccessfulRun, 'reason' | 'title'> & { errorType?: string }> {
    try {
      const execution = await workflowsManagement.getWorkflowExecution(executionId, spaceId, {
        omitStepExecutions: true,
        request,
      });
      const reason = execution?.error?.message?.trim();
      const title = readTitleInput(execution?.context?.inputs);
      const errorType = execution?.error?.type;
      return {
        ...(reason && { reason: reason.slice(0, MAX_FAILURE_REASON_LENGTH) }),
        ...(title !== undefined && { title }),
        ...(errorType && { errorType }),
      };
    } catch (error) {
      this.deps.logger.debug(`Could not read workflow execution details: ${errorMessage(error)}`);
      return {};
    }
  }
}

/**
 * The run of another registered workflow recorded just before the given one, when it failed. A
 * workflow that runs another as a step is recorded before it, so this is the run that started it.
 */
const findPrecedingFailedRun = (
  executionIds: string[],
  executionId: string,
  {
    isInvestigationRun,
    statusById,
    workflowIdById,
  }: {
    isInvestigationRun: (executionId: string) => boolean;
    statusById: Map<string, ExecutionStatus>;
    workflowIdById: Map<string, string>;
  }
): string | undefined => {
  const preceding = executionIds
    .slice(0, executionIds.indexOf(executionId))
    .reverse()
    .find(isInvestigationRun);
  return preceding !== undefined &&
    workflowIdById.get(preceding) !== workflowIdById.get(executionId) &&
    statusById.get(preceding) === ExecutionStatus.FAILED
    ? preceding
    : undefined;
};

const readTitleInput = (inputs: unknown): string | undefined => {
  const title =
    typeof inputs === 'object' && inputs !== null && 'title' in inputs ? inputs.title : undefined;
  return typeof title === 'string' && title.trim().length > 0 ? title.trim() : undefined;
};

const toWorkflowExecutionIds = (metadata: InProgressCandidate['metadata']): string[] => {
  const ids = metadata?.workflow_execution_ids;
  return Array.isArray(ids) ? ids.filter((id) => id.length > 0) : [];
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
