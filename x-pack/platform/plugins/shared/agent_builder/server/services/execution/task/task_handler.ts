/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { connectable, from, switchMap } from 'rxjs';
import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { RunContext, TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { ElasticsearchServiceStart } from '@kbn/core-elasticsearch-server';
import type { AgentExecution, AgentExecutionService } from '@kbn/agent-builder-server/execution';
import {
  AgentExecutionMode,
  ExecutionStatus,
  isRequestAbortedError,
} from '@kbn/agent-builder-common';
import { createAgentExecutionClient, type AgentExecutionClient } from '../persistence';
import {
  handleAgentExecution,
  collectAndWriteEvents,
  type AgentExecutionDeps,
  type PersistedEventsSummary,
} from '../execution_runner';
import { serializeExecutionError } from '../utils/serialize_execution_error';
import { releaseActiveExecution } from '../utils/conversations';
import { reportToParent, wakeParent } from '../utils/wake_parent';
import { AbortMonitor } from './abort_monitor';
import { HeartbeatReporter } from './heartbeat_reporter';
import type { SurfacesService } from '../../surfaces';
import {
  deliverCallbackEvents,
  deliverFailureCallback,
  type CallbackDeliveryService,
} from '../callback';
import { createAbortedError } from '../utils/handle_cancellation';

type TaskRunAsContext = NonNullable<RunContext['runAs']>;

export interface TaskHandlerDeps extends AgentExecutionDeps {
  elasticsearch: ElasticsearchServiceStart;
  callbackDeliveryService: CallbackDeliveryService;
  surfacesService: SurfacesService;
  taskManager: TaskManagerStartContract;
  getExecutionService: () => AgentExecutionService;
}

export interface WakeParentParams {
  childExecutionId: string;
  fakeRequest: KibanaRequest;
  /** Task Manager's abort signal for the run: cancelled on timeout or when the task is reclaimed. */
  signal: AbortSignal;
}

/**
 * The task handler interface used by the task definition.
 */
export interface TaskHandler {
  /**
   * Runs the execution with `fakeRequest`, or inside `runAs` when the execution runs as a service
   * account. Task Manager provides exactly one of them.
   */
  run(params: {
    executionId: string;
    fakeRequest?: KibanaRequest;
    runAs?: TaskRunAsContext;
  }): Promise<void>;
  cancel(params: { executionId: string }): Promise<void>;
  /** Retries a wake that found the parent busy; `done: false` asks the task to try again later. */
  wakeParent(params: WakeParentParams): Promise<{ done: boolean }>;
}

/**
 * A failure before the run entered its credential is a binding problem (unbound, re-bound, or a
 * deleted account): name the agent and the account so followers of the execution see the cause.
 */
const describeCredentialError = (execution: AgentExecution, error: unknown): Error => {
  const message = error instanceof Error ? error.message : String(error);
  const serviceAccountId = execution.runAs?.serviceAccountId;
  const described = new Error(
    serviceAccountId
      ? `Agent "${execution.agentId}" cannot run as service account "${serviceAccountId}": ${message}`
      : message
  );
  described.cause = error;
  return described;
};

export const createTaskHandler = (deps: TaskHandlerDeps): TaskHandler => {
  return new TaskHandlerImpl(deps);
};

class TaskHandlerImpl implements TaskHandler {
  private readonly deps: TaskHandlerDeps;
  private readonly logger: Logger;

  constructor(deps: TaskHandlerDeps) {
    this.deps = deps;
    this.logger = deps.logger;
  }

  async run({
    executionId,
    fakeRequest,
    runAs,
  }: {
    executionId: string;
    fakeRequest?: KibanaRequest;
    runAs?: TaskRunAsContext;
  }): Promise<void> {
    const executionClient = this.createExecutionClient();

    // 1. Load execution document
    const execution = await executionClient.get(executionId);
    if (!execution) {
      throw new Error(`Execution ${executionId} not found`);
    }

    if (execution.status === ExecutionStatus.aborted) {
      this.logger.info(`Execution ${executionId} was aborted before it started; skipping`);
      await this.releaseAbortedExecution({ execution, fakeRequest, runAs });
      await deliverFailureCallback({
        execution,
        error: createAbortedError(execution.abortReason),
        callbackDeliveryService: this.deps.callbackDeliveryService,
        logger: this.logger,
      });
      await this.reportSettledToParent({ execution, executionClient, fakeRequest });
      return;
    }

    // The record and the task's credential must agree: a bound execution never runs on a caller's
    // key, and an unbound one never runs as a service account.
    if (execution.runAs && !runAs) {
      await this.handleExecutionFailure({
        execution,
        executionClient,
        error: new Error(
          `Execution ${executionId} runs as service account "${execution.runAs.serviceAccountId}" but its task carries no service account credential`
        ),
      });
      return;
    }
    if (!execution.runAs && !fakeRequest) {
      await this.handleExecutionFailure({
        execution,
        executionClient,
        error: new Error(`Execution ${executionId} was scheduled without a request`),
      });
      return;
    }

    // 2. Update status to running. `batchCount` marks the execution as storing its events in
    // batches; writing it can require a mapping update, which can fail like any other write.
    try {
      await executionClient.updateStatus(executionId, ExecutionStatus.running, { batchCount: 0 });
    } catch (error) {
      await this.handleExecutionFailure({ execution, executionClient, error });
      // No event stream was set up, so nothing else delivers the callback of this failure.
      await deliverFailureCallback({
        execution,
        error,
        callbackDeliveryService: this.deps.callbackDeliveryService,
        logger: this.logger,
      });
      await this.reportSettledToParent({ execution, executionClient, fakeRequest });
      return;
    }

    // 3. Set up abort monitoring and heartbeat reporting
    const abortMonitor = new AbortMonitor({
      executionId,
      executionClient,
      logger: this.logger.get('abort-monitor'),
    });
    abortMonitor.start();

    const heartbeatReporter = new HeartbeatReporter({
      executionId,
      executionClient,
      logger: this.logger.get('heartbeat-reporter'),
    });
    heartbeatReporter.start();

    // Kept up to date while the run writes, for the failure path: a run that fails returns no
    // summary, and the batches it created must still be counted on the execution document.
    let createdBatchCount = 0;

    // 4. Build a single multicast event stream; wrapping the async setup makes setup
    // errors surface as stream errors too.
    const runWith = async (request: KibanaRequest): Promise<PersistedEventsSummary> => {
      const events$ = connectable(
        from(
          handleAgentExecution({
            deps: this.deps,
            request,
            execution,
            abortSignal: abortMonitor.getSignal(),
          })
        ).pipe(switchMap((agentEvents$) => agentEvents$))
      );

      // 5. Attach both consumers before connecting, so neither misses events.
      const callbackDeliveryPromise = deliverCallbackEvents({
        execution,
        events$,
        request,
        callbackDeliveryService: this.deps.callbackDeliveryService,
        conversationService: this.deps.conversationService,
        surfacesService: this.deps.surfacesService,
        logger: this.logger,
      });

      const persistencePromise = collectAndWriteEvents({
        events$,
        execution,
        executionClient,
        logger: this.logger,
        onBatchCreated: (batchCount) => {
          createdBatchCount = batchCount;
        },
      });

      events$.connect();

      try {
        return await persistencePromise;
      } finally {
        // 6. Drain callback delivery whether or not persistence succeeded.
        await callbackDeliveryPromise;
      }
    };

    // The service account credential lives for the whole run and is retired once it settles.
    let entered = false;
    try {
      let summary: PersistedEventsSummary | undefined;
      if (execution.runAs && runAs) {
        summary = await runAs.withScopedRequest(
          async (request) => {
            entered = true;
            return runWith(request);
          },
          { expectedServiceAccountId: execution.runAs.serviceAccountId }
        );
      } else if (fakeRequest) {
        entered = true;
        summary = await runWith(fakeRequest);
      }
      // The final batch count goes with the status, so a reader that sees `completed` knows how
      // many batches to read.
      await executionClient.updateStatus(executionId, ExecutionStatus.completed, {
        response: summary?.response,
        batchCount: summary?.batchCount,
      });
    } catch (error) {
      await this.handleExecutionFailure({
        execution,
        executionClient,
        error: entered ? error : describeCredentialError(execution, error),
        batchCount: createdBatchCount,
      });
    } finally {
      abortMonitor.stop();
      heartbeatReporter.stop();
    }

    await this.reportSettledToParent({ execution, executionClient, fakeRequest });
  }

  /**
   * Reports a settled background sub-agent to its parent. A bound execution has no caller
   * credential to wake its parent with; the execution service refuses a background run of a bound
   * agent, so none has a parent to report to.
   */
  private async reportSettledToParent({
    execution,
    executionClient,
    fakeRequest,
  }: {
    execution: AgentExecution;
    executionClient: AgentExecutionClient;
    fakeRequest?: KibanaRequest;
  }): Promise<void> {
    if (!fakeRequest) {
      return;
    }
    await reportToParent({
      execution,
      request: fakeRequest,
      executionClient,
      conversationService: this.deps.conversationService,
      executionService: this.deps.getExecutionService(),
      uiSettings: this.deps.uiSettings,
      savedObjects: this.deps.savedObjects,
      taskManager: this.deps.taskManager,
      logger: this.logger,
    });
  }

  /** Records the execution's failed or aborted status, with the batches its run created if any. */
  private async handleExecutionFailure({
    execution,
    executionClient,
    error,
    batchCount = 0,
  }: {
    execution: AgentExecution;
    executionClient: AgentExecutionClient;
    error?: unknown;
    batchCount?: number;
  }): Promise<void> {
    const { executionId } = execution;
    const message = error instanceof Error ? error.message : String(error);
    this.logger.error(`Execution ${executionId} failed: ${message}`);

    try {
      const serializedError = error ? serializeExecutionError(error) : undefined;

      const status = isRequestAbortedError(error)
        ? ExecutionStatus.aborted
        : ExecutionStatus.failed;

      await executionClient.updateStatus(executionId, status, {
        error: serializedError,
        ...(batchCount > 0 ? { batchCount } : {}),
      });
    } catch (statusError) {
      this.logger.error(
        `Failed to update status for execution ${executionId}: ${statusError.message}`
      );
    }
  }

  /**
   * Releases the conversation an execution aborted before it started still holds: its run never
   * reaches a terminal write, which is where a run releases it.
   */
  private async releaseAbortedExecution({
    execution,
    fakeRequest,
    runAs,
  }: {
    execution: AgentExecution;
    fakeRequest?: KibanaRequest;
    runAs?: TaskRunAsContext;
  }): Promise<void> {
    const { executionId, executionMode, agentParams, owner } = execution;

    if (executionMode !== AgentExecutionMode.conversation || !owner) {
      return;
    }

    const { conversationId, storeConversation } = agentParams;

    if (!conversationId || storeConversation === false) {
      return;
    }

    const release = async (request: KibanaRequest) => {
      const conversationClient = await this.deps.conversationService.getScopedClientAsUser({
        request,
        user: { ...owner, isAdmin: false },
        ...(execution.runAs ? { runAs: execution.runAs.serviceAccountId } : {}),
      });

      await releaseActiveExecution({ conversationClient, conversationId, executionId });
    };

    try {
      // A bound execution has no caller credential to release with: borrow the account's.
      if (execution.runAs && runAs) {
        await runAs.withScopedRequest(release, {
          expectedServiceAccountId: execution.runAs.serviceAccountId,
        });
      } else if (fakeRequest) {
        await release(fakeRequest);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to release conversation ${conversationId} after execution ${executionId} was aborted before it started: ${error.message}`
      );
    }
  }

  async wakeParent({
    childExecutionId,
    fakeRequest,
    signal,
  }: WakeParentParams): Promise<{ done: boolean }> {
    const result = await wakeParent({
      request: fakeRequest,
      childExecutionId,
      executionClient: this.createExecutionClient(),
      conversationService: this.deps.conversationService,
      executionService: this.deps.getExecutionService(),
      uiSettings: this.deps.uiSettings,
      savedObjects: this.deps.savedObjects,
      signal,
    });
    this.logger.debug(`Wake of the parent of background execution ${childExecutionId}: ${result}`);
    return { done: result !== 'busy' };
  }

  /** Task Manager cancelled the task (timeout or Kibana shutdown). */
  async cancel({ executionId }: { executionId: string }): Promise<void> {
    const executionClient = this.createExecutionClient();
    await executionClient.updateStatus(executionId, ExecutionStatus.aborted, {
      abortReason: { source: 'task_manager' },
    });
  }

  private createExecutionClient(): AgentExecutionClient {
    return createAgentExecutionClient({
      logger: this.logger.get('execution-client'),
      esClient: this.deps.elasticsearch.client.asInternalUser,
    });
  }
}
