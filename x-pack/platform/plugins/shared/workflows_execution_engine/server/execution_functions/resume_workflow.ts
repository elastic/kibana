/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  type EsWorkflowExecution,
  type EsWorkflowStepExecution,
  ExecutionStatus,
  isTerminalStatus,
  WorkflowRepository,
} from '@kbn/workflows';
import {
  type EnterParallelNode,
  type GraphNodeUnion,
  isEnterParallel,
  isGraphBuildError,
  WorkflowGraph,
} from '@kbn/workflows/graph';
import { completeStartFailureCleanup } from './complete_start_failure_cleanup';
import { finalizeOrphanedCancellation } from './finalize_workflow_start_failure';
import { handlePostExecutionLoop } from './handle_post_execution_loop';
import {
  handleWorkflowIdentityFailure,
  ownerVerificationOptions,
  type WorkflowExecutionParams,
} from './handle_workflow_identity_failure';
import { setupDependencies } from './setup_dependencies';
import { isWorkflowGraphSetupError } from './workflow_graph_setup_error';
import { defaultWorkflowSettings } from '../default_workflow_settings';
import { emitWorkflowExecutionFailedEventIfFailed } from '../lib/emit_workflow_execution_failed_event';
import { assertInitiatorRequest, isInitiatorRun } from '../lib/resolve_initiator_request';
import { isOwnerRun } from '../lib/resolve_owner_request';
import { withOwnerResumeRequest } from '../lib/resolve_resume_request';
import { discardedResumeInput, hasStaleResumeInput } from '../repositories/resume_context_revert';
import { withWorkflowExecutionIdentity } from '../service_account_execution';
import {
  buildParallelBranchScope,
  hasRunnableBranch,
} from '../step/parallel_step/parallel_scheduling';
import type { ParallelStepState } from '../step/parallel_step/types';
import { buildStepExecutionId } from '../utils/build_step_execution_id/build_step_execution_id';
import { WorkflowExecutionState } from '../workflow_context_manager/workflow_execution_state';
import { WorkflowRuntimeGraph } from '../workflow_context_manager/workflow_runtime_graph';
import { workflowExecutionLoop } from '../workflow_execution_loop';
import {
  ensureWorkflowIdleTimeoutResumeAfterLoop,
  getIdleTimeoutResumeDeadlineMs,
} from '../workflow_execution_loop/handle_execution_delay';
import { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

/** Delay before re-reading an execution whose loaded resume response was taken back. */
const LOST_RESUME_INPUT_RETRY_MS = 1_000;

// Give the owner time to observe cancellation and flush its final updates.
const CANCEL_GRACE_MS = 30_000;

const isIdleWait = (execution: EsWorkflowExecution): boolean =>
  !execution.cancelRequested &&
  (execution.status === ExecutionStatus.WAITING ||
    execution.status === ExecutionStatus.WAITING_FOR_CHILD ||
    (execution.status === ExecutionStatus.WAITING_FOR_INPUT &&
      (execution.context?.resumeInput == null || hasStaleResumeInput(execution.id, execution))));

async function allChildrenRunning(
  repository: WorkflowExecutionParams['workflowExecutionRepository'],
  spaceId: string,
  ids: string[]
): Promise<boolean> {
  if (!ids.length) return true;
  const statuses = await repository.getWorkflowExecutionStatusesByIds(ids, spaceId);
  return ids.every((id) => {
    const status = statuses.get(id);
    return status != null && !isTerminalStatus(status);
  });
}

// A synchronous child has no timer. Its completion must wake the branch before its timeout.
function getParallelChildIds(
  node: EnterParallelNode,
  stepState: EsWorkflowStepExecution['state'],
  graph: WorkflowRuntimeGraph,
  executionState: WorkflowExecutionState
): string[] | undefined {
  const state = stepState as ParallelStepState | undefined;
  if (!Array.isArray(state?.branches) || hasRunnableBranch(node, state)) return;
  const execution = executionState.getWorkflowExecution();
  const ids: string[] = [];
  const waiting = state.branches.filter((branch) => branch.waiting && branch.status === 'running');
  for (const branch of waiting) {
    const current = branch.currentNodeId && graph.getNode(branch.currentNodeId);
    if (!current) return;
    if (current.type === 'workflow.execute') {
      const scope = buildParallelBranchScope(node, execution.scopeStack ?? [], branch.index);
      const step = executionState.getStepExecution(
        buildStepExecutionId(execution.id, current.stepId, scope)
      );
      const id = step?.state?.executionId;
      if (typeof id !== 'string' || !id) return;
      ids.push(id);
    }
  }
  return ids;
}

function getChildIds(state: EsWorkflowStepExecution['state']): string[] | undefined {
  const id = state?.executionId;
  return typeof id === 'string' && id ? [id] : undefined;
}

function getWaitDeadline(
  ignoresTimer: boolean,
  state: EsWorkflowStepExecution['state'],
  deadline?: number
): { retryAt?: Date } | undefined {
  const resumeAt = state?.resumeAt;
  if (!ignoresTimer && typeof resumeAt !== 'string') return;
  const timer = !ignoresTimer && typeof resumeAt === 'string' ? Date.parse(resumeAt) : Infinity;
  const nextRunAt = Math.min(timer, deadline ?? Infinity);
  if (nextRunAt > Date.now()) {
    return Number.isFinite(nextRunAt) ? { retryAt: new Date(nextRunAt) } : {};
  }
}

async function getParkedResume(
  loadedExecution: EsWorkflowExecution,
  workflowExecutionGraph: WorkflowRuntimeGraph,
  workflowExecutionState: WorkflowExecutionState,
  node: GraphNodeUnion | null | undefined,
  repository?: WorkflowExecutionParams['workflowExecutionRepository']
): Promise<{ retryAt?: Date } | undefined> {
  const waitingForInput = loadedExecution.status === ExecutionStatus.WAITING_FOR_INPUT;
  const childWait = loadedExecution.status === ExecutionStatus.WAITING_FOR_CHILD;
  // Only the pre-verification check needs to inspect branch or child readiness.
  if (!repository && (childWait || node?.type === 'enter-parallel')) return;
  if (!isIdleWait(loadedExecution) || !node?.stepId) return;
  // resume() is what loads step documents, and it also marks the run RUNNING.
  // The deadline has to be read first, from the persisted step (resumeAt,
  // startedAt, dynamicTimeout). Without this load the index is empty and a
  // notification is parked on the workflow timeout instead of the step's.
  await workflowExecutionState.load();
  const stepExecution = workflowExecutionState.getLatestStepExecution(node.stepId);
  const state = stepExecution?.state;
  const deadline = getIdleTimeoutResumeDeadlineMs(
    { workflowExecutionGraph, workflowExecutionState },
    loadedExecution,
    loadedExecution.scopeStack ?? [],
    { node, startedAt: stepExecution?.startedAt, state }
  );
  if (deadline !== undefined && deadline <= Date.now()) return;
  const parked = getWaitDeadline(waitingForInput || childWait, state, deadline);
  if (!parked || !repository) return parked;
  let ids: string[] | undefined;
  if (isEnterParallel(node)) {
    ids = getParallelChildIds(node, state, workflowExecutionGraph, workflowExecutionState);
  } else if (childWait) {
    ids = getChildIds(state);
  } else {
    return parked;
  }
  if (ids && (await allChildrenRunning(repository, loadedExecution.spaceId, ids))) return parked;
}

// Polling a parked task needs only the graph and persisted steps, never a scoped client.
async function checkUserModeWait(execution: EsWorkflowExecution, params: WorkflowExecutionParams) {
  if (!execution.currentNodeId || !isIdleWait(execution)) {
    return;
  }
  let graph: WorkflowGraph;
  try {
    graph = WorkflowGraph.fromWorkflowDefinition(
      execution.workflowDefinition,
      defaultWorkflowSettings
    );
  } catch (error) {
    if (isGraphBuildError(error)) return; // setupDependencies records the graph failure.
    throw error;
  }
  const runtimeGraph = new WorkflowRuntimeGraph(graph, execution.scopeStack ?? []);
  const state = new WorkflowExecutionState(
    execution,
    params.workflowExecutionRepository,
    params.stepExecutionRepository,
    params.logger
  );
  return getParkedResume(
    execution,
    runtimeGraph,
    state,
    runtimeGraph.getNode(execution.currentNodeId),
    params.workflowExecutionRepository
  );
}

async function resumeWorkflowWithRequest({
  workflowRunId,
  spaceId,
  signal,
  dependencies,
  logger,
  config,
  fakeRequest,
  workflowsExecutionEngine,
  meteringService,
  internalResumeWorkflowExecution,
  workflowExecutionRepository,
  stepExecutionRepository,
}: WorkflowExecutionParams): Promise<{ retryAt?: Date }> {
  let setupResult: Awaited<ReturnType<typeof setupDependencies>>;
  try {
    setupResult = await setupDependencies(
      workflowRunId,
      spaceId,
      logger,
      config,
      dependencies,
      workflowExecutionRepository,
      stepExecutionRepository,
      fakeRequest,
      workflowsExecutionEngine
    );
  } catch (error) {
    // The graph could not be built — a permanent author error (the parallel
    // branch-body constraints, normally caught in the editor by validateGraphBuild
    // but reachable here for API/imported/legacy workflows that bypass the UI).
    // setupDependencies has already persisted the execution as FAILED with the
    // graph-build reason; return cleanly so the resume task does not surface an
    // opaque TaskRecoveryError.
    if (isWorkflowGraphSetupError(error)) {
      return {};
    }
    throw error;
  }

  const {
    workflowRuntime,
    stepExecutionRuntimeFactory,
    workflowExecutionState,
    stepIoService,
    workflowLogger,
    eventQueue,
    nodesFactory,
    workflowExecutionGraph,
    esClient,
    workflowTaskManager,
    workflowExecutionCursor,
    loadSecrets,
  } = setupResult;

  const loadedExecution = workflowExecutionState.getWorkflowExecution();
  if (isTerminalStatus(loadedExecution.status)) {
    logger.info(
      `Resume skipped for ${workflowRunId}: already in terminal status ${loadedExecution.status}`
    );
    return {};
  }

  const waitingForInput = loadedExecution.status === ExecutionStatus.WAITING_FOR_INPUT;
  const staleInput = hasStaleResumeInput(workflowRunId, loadedExecution);
  const hasResumeInput = !staleInput && loadedExecution.context?.resumeInput != null;
  const node = loadedExecution.currentNodeId ? workflowRuntime.getCurrentNode() : undefined;
  const { resumedBy, resumedAt } = loadedExecution.context ?? {};
  if (
    !loadedExecution.cancelRequested &&
    waitingForInput &&
    hasResumeInput &&
    typeof resumedBy === 'string' &&
    typeof resumedAt === 'string'
  ) {
    // The request that stored the response may take it back if handing it off failed, so it is only
    // applied once marked as taken. If it is gone, run again on a fresh read rather than apply it.
    const taken = await workflowExecutionRepository.tryTakeResumeInput({
      workflowExecutionId: workflowRunId,
      spaceId,
      resumedBy,
      resumedAt,
    });
    if (!taken) {
      logger.debug(`Resume input of ${workflowRunId} was taken back before it could be applied`);
      return { retryAt: new Date(Date.now() + LOST_RESUME_INPUT_RETRY_MS) };
    }
  }
  const parked = await getParkedResume(
    loadedExecution,
    workflowExecutionGraph,
    workflowExecutionState,
    node
  );
  if (parked) return parked;
  if (staleInput) {
    logger.warn(
      `Discarding stale resume input from a previous step of workflow execution ${workflowRunId}`
    );
    // A timeout can have loaded its checkpoint before the response landed. Never pass that
    // response to a later step, even when its own deadline is now due.
    workflowExecutionState.updateWorkflowExecution({
      context: {
        ...loadedExecution.context,
        ...discardedResumeInput,
      },
    });
  }

  // If the run cannot use its secrets, `loadSecrets` has already ended the execution (failed,
  // or cancelled when a cancel was requested). Run the clean-up of a finished run.
  if (!(await loadSecrets())) {
    await handlePostExecutionLoop({
      workflowRunId,
      spaceId,
      logger,
      workflowExecutionRepository,
      stepExecutionRepository,
      internalResumeWorkflowExecution,
      workflowTaskManager,
      meteringService,
      cloudSetup: dependencies.cloudSetup,
    });
    return {};
  }

  await workflowRuntime.resume();

  const workflowExecutionLoopParams = {
    workflowRuntime,
    workflowExecutionCursor,
    stepExecutionRuntimeFactory,
    workflowExecutionState,
    stepIoService,
    workflowExecutionRepository,
    workflowLogger,
    eventQueue,
    nodesFactory,
    workflowExecutionGraph,
    esClient,
    fakeRequest,
    coreStart: dependencies.coreStart,
    signal,
    workflowTaskManager,
  };

  try {
    await workflowExecutionLoop(workflowExecutionLoopParams);
    await ensureWorkflowIdleTimeoutResumeAfterLoop(workflowExecutionLoopParams);
  } finally {
    await emitWorkflowExecutionFailedEventIfFailed({
      workflowRuntime,
      workflowExecutionState,
      emitEvent: workflowsExecutionEngine.triggerEvents.emitEvent,
      request: fakeRequest,
      logger,
      workflowRunId,
    });
  }

  await handlePostExecutionLoop({
    workflowRunId,
    spaceId,
    logger,
    workflowExecutionRepository,
    stepExecutionRepository,
    internalResumeWorkflowExecution,
    workflowTaskManager,
    meteringService,
    cloudSetup: dependencies.cloudSetup,
  });

  return {};
}

export const resumeWorkflow = async (
  params: WorkflowExecutionParams
): Promise<{ retryAt?: Date; retryIdentityVerification?: boolean }> => {
  const execution = await params.workflowExecutionRepository.getWorkflowExecutionById(
    params.workflowRunId,
    params.spaceId
  );
  if (!execution) {
    throw new Error('Workflow execution not found.');
  }
  if (execution.status === ExecutionStatus.RUNNING && execution.cancelRequested) {
    const retryAt = Date.parse(execution.cancelledAt ?? '') + CANCEL_GRACE_MS;
    if (retryAt > Date.now()) return { retryAt: new Date(retryAt) };

    const workflowTaskManager = new WorkflowTaskManager(params.dependencies.taskManager);
    if (await workflowTaskManager.hasActiveInitialRunner(execution)) {
      return { retryAt: new Date(Date.now() + 1000) };
    }
    // The owner may have disappeared before it wrote even the first checkpoint.
    const cancelled = await finalizeOrphanedCancellation(params);
    if (!cancelled) return { retryAt: new Date(Date.now() + 1000) };
    await handlePostExecutionLoop({
      ...params,
      workflowTaskManager,
      cloudSetup: params.dependencies.cloudSetup,
    });
    return {};
  }
  if (isTerminalStatus(execution.status)) {
    await completeStartFailureCleanup(execution, {
      ...params,
      workflowTaskManager: new WorkflowTaskManager(params.dependencies.taskManager),
      cloudSetup: params.dependencies.cloudSetup,
    });
    return {};
  }
  let enteredExecution = false;
  const ownerRun = isOwnerRun(execution);
  const initiatorRun = isInitiatorRun(execution);
  if (ownerRun || initiatorRun) {
    throwIfWorkflowTaskAborted(params.signal);
    const parked = await checkUserModeWait(execution, params);
    throwIfWorkflowTaskAborted(params.signal);
    if (parked) return parked;
  }
  try {
    if (ownerRun) {
      const { dependencies, spaceId, logger } = params;
      const workflows = new WorkflowRepository({
        esClient: dependencies.coreStart.elasticsearch.client.asInternalUser,
        logger,
      });
      return await withOwnerResumeRequest(
        execution,
        spaceId,
        workflows,
        dependencies,
        (runRequest) => {
          enteredExecution = true;
          return resumeWorkflowWithRequest({ ...params, fakeRequest: runRequest });
        },
        ownerVerificationOptions(params)
      );
    }
    if (initiatorRun) {
      const { dependencies, fakeRequest } = params;
      await assertInitiatorRequest(execution, fakeRequest, dependencies, params.signal);
      throwIfWorkflowTaskAborted(params.signal);
      enteredExecution = true;
      return await resumeWorkflowWithRequest(params);
    }
    return await withWorkflowExecutionIdentity(
      params.dependencies.coreStart,
      execution,
      params.fakeRequest,
      (fakeRequest) => {
        enteredExecution = true;
        return resumeWorkflowWithRequest({ ...params, fakeRequest });
      }
    );
  } catch (error) {
    if (enteredExecution) throw error;
    return (
      (await handleWorkflowIdentityFailure({ error, execution, ownerRun, initiatorRun, params })) ??
      {}
    );
  }
};
