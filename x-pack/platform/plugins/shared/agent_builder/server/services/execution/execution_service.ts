/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { Observable } from 'rxjs';
import { concat, of, shareReplay } from 'rxjs';
import type { Refresh } from '@elastic/elasticsearch/lib/api/types';
import type { Logger } from '@kbn/logging';
import type { ElasticsearchServiceStart } from '@kbn/core-elasticsearch-server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { validateReasoningEffort, type InferenceConnector } from '@kbn/inference-common';
import type {
  ChatEvent,
  ConverseInput,
  ExecutionAbortReason,
  InteractivityConfig,
} from '@kbn/agent-builder-common';
import {
  AgentExecutionMode,
  ChatTriggerMode,
  EventActorType,
  agentBuilderAutoAgentId,
  agentBuilderDefaultAgentId,
  createBadRequestError,
  createForbiddenError,
  createInternalError,
  isBackgroundExecutionAlreadyReportedError,
  isConversationBusyError,
  isConversationPausedError,
  createConversationPausedError,
  isConversationWriteConflictError,
  isExecutionAbortReason,
  isRequestAbortedError,
  roundUserMessageEventId,
  normalizeInteractive,
} from '@kbn/agent-builder-common';
import type { AttachmentInput } from '@kbn/agent-builder-common/attachments';
import { ATTACHMENT_REF_ACTOR } from '@kbn/agent-builder-common/attachments';
import type { SmlTypeDefinition } from '@kbn/agent-builder-sml-plugin/server';
import { decodeSmlLinkId, parseSmlEntryId } from '@kbn/agent-builder-sml-plugin/server';
import { attachmentChangesToEvents } from '@kbn/agent-builder-server/attachments';
import type { OnBeforeNewConversationContext } from '@kbn/agent-builder-server/callbacks';
import type {
  AbortExecutionOptions,
  AbortExecutionResult,
  AgentExecutionService,
  AgentExecution,
  AgentExecutionParams,
  ConversationExecutionParams,
  ExecuteAgentParams,
  ExecuteAgentResult,
  MaybeExecuteAgentResult,
  FollowExecutionOptions,
  FindExecutionsOptions,
} from '@kbn/agent-builder-server/execution';
import { ExecutionStatus, isExecutionTerminalEvent } from '@kbn/agent-builder-common';
import { ABORT_WAIT_FOR_TERMINAL_TIMEOUT_MS, FOLLOW_POLL_INTERVAL_MS } from './constants';
import { getCurrentSpaceId } from '../../utils/spaces';
import { isVersionConflictError } from '../../utils/is_version_conflict_error';
import type { AttachmentServiceStart } from '../attachments';
import { taskTypes } from './task';
import { EventBatchTracker } from './utils/event_batch_tracker';
import { reportToParent } from './utils/wake_parent';
import { apiPrivileges } from '../../../common/features';
import { AGENT_WORKLOAD_TYPE } from '../agents/service_account_binding';
import { createAgentExecutionClient, type AgentExecutionClient } from './persistence';
import {
  handleAgentExecution,
  collectAndWriteEvents,
  type AgentExecutionDeps,
} from './execution_runner';
import {
  getPendingResumeRound,
  resolveAgentBuilderDefaultEndpoint,
  resolveServices,
  serializeExecutionError,
} from './utils';
import { selectAgent } from '../agents/auto';
import { hasPromptResponses, hasStandardInput } from './run_agent/utils/preflight_checks';
import { AbortMonitor } from './task/abort_monitor';
import { HeartbeatReporter } from './task/heartbeat_reporter';
import { followExecution$ } from './execution_follower';
import type { ConversationClient } from '../conversation';
import type { AcquireActiveExecution } from '../conversation/client/types';
import type { CallbackDeliveryService } from './callback';
import {
  getConversation,
  persistUserMessage,
  releaseActiveExecution,
  type ConversationWithOperation,
} from './utils/conversations';
import {
  createConversationCreatedEvent,
  createConversationIdSetEvent,
  createConversationUpdatedEvent,
} from './utils/events';
import { runTimelineExecutionId, userMessageActor } from '../conversation/client/rounds_to_events';

/** The still-recorded parent execution that spawned a sub-agent execution. */
interface ParentExecution {
  agentId: string;
}

/** Looks up an SML type, to know the attachment type its items attach as. */
export type GetSmlTypeDefinition = (
  typeId: string
) => Pick<SmlTypeDefinition, 'attachmentType'> | undefined;

export interface AgentExecutionServiceDeps extends AgentExecutionDeps {
  elasticsearch: ElasticsearchServiceStart;
  taskManager: TaskManagerStartContract;
  spaces?: SpacesPluginStart;
  attachmentsService: AttachmentServiceStart;
  callbackDeliveryService: CallbackDeliveryService;
  getSmlTypeDefinition: GetSmlTypeDefinition;
  securityPlugin?: SecurityPluginStart;
}

// Links to the items picked from the chat input's menu: `[label](sml://<url-encoded entry id>)`.
const SML_LINK_PATTERN = /\]\(sml:\/\/([^)?\s]+)/g;
const MAX_LINK_LABEL_LENGTH = 300;
// Linked items are resolved on every message, so how many are read, and at once, is bounded.
const MAX_LINKED_ITEMS = 30;
const LINKED_ITEMS_CONCURRENCY = 5;

// A character preceded by an odd number of backslashes is escaped: the serializer escapes
// brackets and backslashes in labels, so an escaped `]` is label text, not the end of a link.
const isEscaped = (message: string, index: number): boolean => {
  let backslashes = 0;
  while (message[index - 1 - backslashes] === '\\') backslashes++;
  return backslashes % 2 === 1;
};

// The label of the link whose text ends at `closeIndex`, read back to its unescaped `[`. Reading
// back, and for a bounded length, keeps this linear on text with many brackets.
const getLinkLabel = (message: string, closeIndex: number): string => {
  const earliest = Math.max(0, closeIndex - MAX_LINK_LABEL_LENGTH);
  for (let index = closeIndex - 1; index >= earliest; index--) {
    if (message[index] === '[' && !isEscaped(message, index)) {
      return message.slice(index + 1, closeIndex);
    }
  }
  return '';
};

export const createAgentExecutionService = (
  deps: AgentExecutionServiceDeps
): AgentExecutionService => {
  return new AgentExecutionServiceImpl(deps);
};

const noop = () => {};

class AgentExecutionServiceImpl implements AgentExecutionService {
  private readonly deps: AgentExecutionServiceDeps;
  private readonly logger: Logger;

  constructor(deps: AgentExecutionServiceDeps) {
    this.deps = deps;
    this.logger = deps.logger;
  }

  /**
   * Runs an agent, and owns the one place a user message is persisted. A conversation request
   * persists its message before anything executes, so it survives a failed run; with
   * `trigger_mode: 'never'` the write is all that happens and no execution is created.
   */
  async executeAgent(args: ExecuteAgentParams): Promise<ExecuteAgentResult> {
    const {
      request,
      mode,
      params,
      executionId: providedExecutionId,
      useTaskManager,
      requestImmediateClaim = false,
      abortSignal,
      metadata,
      interactive,
    } = args;

    // Refused before anything is resolved or written: such a request would otherwise create a
    // conversation and an execution, then fail at the model.
    if (!hasStandardInput(params.nextInput) && !hasPromptResponses(params.nextInput)) {
      throw createBadRequestError(
        'No input was provided: a message, attachments or prompt responses are required'
      );
    }

    const executionId = providedExecutionId ?? uuidv4();
    const spaceId = getCurrentSpaceId({ request });
    const interactivity = normalizeInteractive(interactive, mode);
    const executionClient = this.createExecutionClient();

    // A wake run acts as the owner of the sub-agent it reports; a task's request does not resolve to that user.
    const reportedExecutionId =
      args.mode === AgentExecutionMode.conversation
        ? args.params.reportsBackgroundExecution
        : undefined;
    const {
      conversationClient,
      parentExecution,
      rootExecutionId = executionId,
    } = await this.resolveConversationClient({
      request,
      executionClient,
      parentExecutionId: params.parentExecutionId ?? reportedExecutionId,
    });
    const owner = conversationClient.getUser();

    // Resolving up front keeps conversation creation and the message write on the request node,
    // before a Task Manager run is scheduled.
    const resolvedConversation =
      args.mode === AgentExecutionMode.conversation
        ? await this.resolveConversationRequest({
            params: args.params,
            request,
            conversationClient,
            spaceId,
          })
        : undefined;
    const conversationParams = resolvedConversation?.validatedParams;
    const conversation = resolvedConversation?.conversation;
    const validatedParams = conversationParams ?? (await this.validateAttachments(params, request));
    const receivedAt = resolvedConversation?.receivedAt ?? new Date();
    const agentId = conversationParams?.agentId ?? this.requestedAgentId(params);
    // Resolved once the agent is known, which may be the stored conversation's, and before any
    // write: a caller refused here leaves no execution record, no conversation and no message.
    const runAs = await this.resolveExecutionIdentity({
      request,
      agentId,
      configurationOverrides: params.configurationOverrides,
    });
    // A bound run carries no caller credential to report back with, so it never runs in the
    // background; the tool error sends the parent's model to the foreground.
    if (params.parentTriggerMode && runAs) {
      throw createBadRequestError(
        `Agent "${agentId}" runs as a service account and cannot report back to its parent, so it cannot run in the background: run it in the foreground instead.`
      );
    }

    if (
      params.reasoningLevel !== undefined &&
      !(await this.isIdempotentReplay({ executionClient, executionId, metadata }))
    ) {
      const connector = await this.resolveExecutionConnector({
        agentId,
        connectorId: params.connectorId,
        inferenceFeatureId: params.inferenceFeatureId,
        request,
      });
      if (connector) {
        validateReasoningEffort(connector, params.reasoningLevel);
      }
    }

    // After the caller is authorized, and never for a replayed delivery, which the original already
    // paid for. Given back below whenever the turn writes no conversation.
    const newConversation = resolvedConversation?.newConversation;
    const releaseNewConversation =
      newConversation &&
      !(await this.isIdempotentReplay({ executionClient, executionId, metadata }))
        ? await this.deps.callbackDeliveryService.runOnBeforeNewConversation(newConversation)
        : undefined;

    // Reserved for the round this run opens, so its events are named after it.
    const roundId = uuidv4();

    let execution: AgentExecution;
    try {
      execution = await executionClient.create({
        executionMode: mode,
        executionId,
        agentId,
        spaceId,
        owner: {
          id: owner.id,
          username: owner.username,
          ...(owner.type ? { type: owner.type } : {}),
        },
        ...(runAs ? { runAs } : {}),
        agentParams:
          conversationParams && conversation
            ? {
                ...conversationParams,
                // The conversation is resolved, and created when it was new, before the run is
                // dispatched — so the run reads it rather than resolving it again.
                conversationId: conversation.id,
                autoCreateConversationWithId: true,
                conversationOperation: conversation.operation,
                roundId,
                receivedAt: receivedAt.toISOString(),
              }
            : validatedParams,
        parentExecutionId: params.parentExecutionId,
        rootExecutionId,
        metadata,
        interactivity,
      });
    } catch (err) {
      await releaseNewConversation?.();
      if (isVersionConflictError(err)) {
        if (metadata?.execution_idempotency_key) {
          this.logger.debug(
            `Duplicate idempotency key detected, returning existing execution ${executionId}`
          );

          // Only the original delivery dispatches the run, so a duplicate never starts it before
          // the conversation is written.
          const existing = await executionClient.peek(executionId);

          // The replay's own conversation may be an unwritten placeholder.
          return {
            executionId,
            ...(existing?.conversationId ? { conversationId: existing.conversationId } : {}),
            events$: this.followExecution(executionId),
          };
        }

        throw createBadRequestError(`Execution with id ${executionId} already exists`);
      }

      throw err;
    }

    // After the record, so an idempotency-key replay is recognised before a second message lands
    // or the execution becomes active. A resume continues a round that is already open, so it
    // sets the active execution without writing a new message.
    let activeConversationId: string | undefined;

    if (conversationParams && conversation && conversationParams.storeConversation !== false) {
      const pendingResumeRound = getPendingResumeRound(conversation);
      const activeExecution: AcquireActiveExecution = {
        action: 'acquire',
        executionId,
        timelineExecutionId: runTimelineExecutionId({
          events: conversation.events,
          pausedRoundId: pendingResumeRound?.id,
          roundId,
        }),
      };

      try {
        if (pendingResumeRound) {
          if (conversationParams.reportsBackgroundExecution) {
            throw createConversationPausedError({ conversationId: conversation.id });
          }
          await conversationClient.update(
            { id: conversation.id },
            { source: 'execution', access: 'converse', retryOnConflict: true, activeExecution }
          );
        } else {
          await this.writeUserMessage({
            conversation,
            conversationClient,
            params: conversationParams,
            request,
            receivedAt,
            eventId: roundUserMessageEventId(roundId),
            mergeAttachments: false,
            parentExecution,
            // The run reads the conversation by id (real-time). The conversation is already
            // listed, so a list search before the next scheduled refresh only sees the previous
            // `updated_at`.
            appendRefresh: false,
            activeExecution,
          });
        }

        activeConversationId = conversation.id;
      } catch (err) {
        // A refused run never started, so it leaves no execution record behind: a keyed
        // redelivery then starts afresh instead of replaying the refusal.
        if (
          isConversationBusyError(err) ||
          isConversationWriteConflictError(err) ||
          isBackgroundExecutionAlreadyReportedError(err) ||
          isConversationPausedError(err)
        ) {
          // Only a refusal is known to have written nothing; any other failure may follow a
          // write that landed, so what the hooks took stays taken.
          await releaseNewConversation?.();
          try {
            await executionClient.delete(executionId);
          } catch (deleteErr) {
            this.logger.warn(
              `Failed to delete execution ${executionId} refused by conversation ${conversation.id}: ${deleteErr.message}`
            );
          }
          throw err;
        }

        try {
          await executionClient.updateStatus(executionId, ExecutionStatus.failed, {
            error: serializeExecutionError(err),
          });
        } catch (statusErr) {
          this.logger.error(
            `Failed to record status for execution ${executionId} after a failed message write: ${statusErr.message}`
          );
        }
        throw err;
      }
    }

    // Wire up external abort signal to execution abort. A cascaded abort keeps the original
    // actor (a user aborting the parent execution) so the child records who asked.
    if (abortSignal) {
      const onAbort = () => {
        const cause = isExecutionAbortReason(abortSignal.reason) ? abortSignal.reason : undefined;
        const reason: ExecutionAbortReason = {
          source: 'caller',
          ...(params.parentExecutionId ? { parent_execution_id: params.parentExecutionId } : {}),
          ...(cause?.actor ? { actor: cause.actor } : {}),
        };
        // fire and forget: the caller is winding down itself, nothing waits on the record
        this.abortExecution(executionId, { reason, waitForTerminal: false }).catch(noop);
      };
      if (abortSignal.aborted) {
        onAbort();
      } else {
        abortSignal.addEventListener('abort', onAbort, { once: true });
      }
    }

    let result: ExecuteAgentResult;

    try {
      const useScheduledTask = await this.shouldUseScheduledTask(
        request,
        useTaskManager,
        execution
      );
      result = useScheduledTask
        ? await this.executeWithScheduledTask({ execution, request, requestImmediateClaim })
        : await this.executeLocally({ execution, request, interactivity });
    } catch (err) {
      // A run that never got dispatched would otherwise stay active until it goes stale.
      if (activeConversationId) {
        try {
          await releaseActiveExecution({
            conversationClient,
            conversationId: activeConversationId,
            executionId,
          });
        } catch (releaseErr) {
          this.logger.warn(
            `Failed to release conversation ${activeConversationId} after execution ${executionId} failed to start: ${releaseErr.message}`
          );
        }
      }
      throw err;
    }

    if (!conversation) {
      return result;
    }

    const resolved = { ...result, conversationId: conversation.id };

    // The conversation this request created is already stored, so its id is reported before the
    // run starts — a task-manager run is only queued at this point.
    if (conversation.operation === 'CREATE' && conversationParams?.storeConversation !== false) {
      return {
        ...resolved,
        events$: concat(of(createConversationIdSetEvent(conversation.id)), result.events$),
      };
    }

    return resolved;
  }

  /**
   * The chat API's entry point: persists the request's user message, then runs the agent unless
   * `trigger_mode: 'never'` asked for the message alone. Callers that always run the agent use
   * {@link executeAgent}.
   */
  async maybeExecuteAgent(args: ExecuteAgentParams): Promise<MaybeExecuteAgentResult> {
    if ('triggerMode' in args.params && args.params.triggerMode === ChatTriggerMode.Never) {
      return this.handleNeverTriggerMode(args);
    }

    return this.executeAgent(args);
  }

  /**
   * The `trigger_mode: 'never'` case: append the request's user message to the conversation,
   * creating it when the request named none, and report it the way a run would. Only a
   * conversation carries user messages, so only a conversation request can ask for this.
   */
  private async handleNeverTriggerMode(args: ExecuteAgentParams): Promise<MaybeExecuteAgentResult> {
    if (args.mode !== AgentExecutionMode.conversation) {
      throw createInternalError('A user message without execution needs a conversation request');
    }

    const { request, params } = args;

    if (params.storeConversation === false) {
      throw createInternalError('A user message without execution has to be stored');
    }

    if (!hasStandardInput(params.nextInput)) {
      throw createBadRequestError('User message requests require input or attachments');
    }

    const { conversationClient } = await this.resolveConversationClient({
      request,
      executionClient: this.createExecutionClient(),
      parentExecutionId: params.reportsBackgroundExecution,
    });
    const { validatedParams, conversation, receivedAt } = await this.resolveConversationRequest({
      params,
      request,
      conversationClient,
      spaceId: getCurrentSpaceId({ request }),
    });

    const created = conversation.operation === 'CREATE';

    await this.writeUserMessage({
      conversation,
      conversationClient,
      params: validatedParams,
      request,
      receivedAt,
      // A uuid, so no round write can claim this message as its own.
      eventId: uuidv4(),
      // With no run to merge them later, the attachments become conversation-level versions here.
      mergeAttachments: true,
    });

    // The conversation events a run would emit, so a caller reads its id the one way whether or
    // not the agent was asked to answer.
    const stored = await conversationClient.get(conversation.id);

    return {
      conversationId: stored.id,
      events$: of(
        ...(created ? [createConversationIdSetEvent(stored.id)] : []),
        created ? createConversationCreatedEvent(stored) : createConversationUpdatedEvent(stored)
      ),
    };
  }

  getExecution(
    executionId: string,
    options: { includeEvents: true }
  ): Promise<(AgentExecution & { events: ChatEvent[] }) | undefined>;
  getExecution(
    executionId: string,
    options?: { includeEvents?: boolean }
  ): Promise<AgentExecution | undefined>;
  async getExecution(
    executionId: string,
    options?: { includeEvents?: boolean }
  ): Promise<AgentExecution | undefined> {
    return this.createExecutionClient().get(executionId, options);
  }

  async abortExecution(
    executionId: string,
    { reason = { source: 'api' }, waitForTerminal = true }: AbortExecutionOptions = {}
  ): Promise<AbortExecutionResult> {
    const executionClient = this.createExecutionClient();
    const execution = await executionClient.peek(executionId);

    if (!execution) {
      this.logger.warn(`Ignoring abort for unknown execution ${executionId}`);
      return { acknowledged: false, terminalPersisted: false };
    }

    const { status, cursor } = execution;
    if (status !== ExecutionStatus.scheduled && status !== ExecutionStatus.running) {
      this.logger.debug(
        `Ignoring abort for execution ${executionId} with terminal status ${status}`
      );
      return { acknowledged: false, terminalPersisted: false };
    }

    await executionClient.updateStatus(executionId, ExecutionStatus.aborted, {
      abortReason: reason,
    });
    this.logger.debug(`Aborted execution ${executionId} (${reason.source})`);

    // A scheduled execution never starts (the task handler sees `aborted` and skips it), so there
    // is no record to wait for. A running one is wound down by the executing node, which writes
    // the interruption to the conversation and then flushes the terminal event to the stored
    // events of the execution: that flush is the signal the record has landed.
    if (!waitForTerminal || status !== ExecutionStatus.running) {
      return { acknowledged: true, terminalPersisted: false };
    }
    const terminalPersisted = await this.waitForTerminalEvent({
      executionClient,
      executionId,
      from: cursor,
    });
    if (!terminalPersisted) {
      this.logger.warn(
        `Execution ${executionId} did not record its interruption within ${ABORT_WAIT_FOR_TERMINAL_TIMEOUT_MS}ms of the abort`
      );
    }
    return { acknowledged: true, terminalPersisted };
  }

  /**
   * Polls the stored events of the execution, from the given cursor, until a terminal timeline
   * event lands or the bound elapses.
   */
  private async waitForTerminalEvent({
    executionClient,
    executionId,
    from,
  }: {
    executionClient: AgentExecutionClient;
    executionId: string;
    from: number;
  }): Promise<boolean> {
    const deadline = Date.now() + ABORT_WAIT_FOR_TERMINAL_TIMEOUT_MS;
    let cursor = from;
    while (true) {
      const peek = await executionClient.peek(executionId);
      if (peek && peek.cursor > cursor) {
        const { events, cursor: nextCursor } = await executionClient.readEvents(
          executionId,
          cursor
        );
        cursor = nextCursor;
        if (events.some(isExecutionTerminalEvent)) {
          return true;
        }
      }
      if (Date.now() >= deadline) {
        return false;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, FOLLOW_POLL_INTERVAL_MS));
    }
  }

  followExecution(executionId: string, options?: FollowExecutionOptions): Observable<ChatEvent> {
    return followExecution$({
      executionId,
      executionClient: this.createExecutionClient(),
      since: options?.since,
    });
  }

  /**
   * Execute on a TM node: schedule the task and return the followExecution polling observable.
   */
  private buildRunAgentTask({
    executionId,
    agentId,
    spaceId,
    runAs,
  }: Pick<AgentExecution, 'executionId' | 'agentId' | 'spaceId' | 'runAs'>) {
    return {
      id: `agent-${executionId}`,
      taskType: taskTypes.runAgent,
      params: { executionId },
      // A bound execution runs with the service account's credential minted by Task Manager at
      // run time, pinned to the account the agent was bound to when it was dispatched.
      ...(runAs
        ? {
            runAs: {
              workloadType: AGENT_WORKLOAD_TYPE,
              workloadId: agentId,
              spaceId,
              expectedServiceAccountId: runAs.serviceAccountId,
            },
          }
        : {}),
      scope: ['agent-builder'],
      enabled: true,
      state: {},
    };
  }

  private async executeWithScheduledTask({
    execution,
    request,
    requestImmediateClaim,
  }: {
    execution: AgentExecution;
    request: ExecuteAgentParams['request'];
    requestImmediateClaim: boolean;
  }): Promise<ExecuteAgentResult> {
    const { executionId, agentId } = execution;
    const task = this.buildRunAgentTask(execution);

    try {
      // A bound execution carries no caller credential: Task Manager mints the service account's.
      await this.deps.taskManager.schedule(
        task,
        execution.runAs ? undefined : { request, cloneApiKey: true }
      );
    } catch (err) {
      // No task will ever run this execution: a keyed redelivery, which only follows it, then sees
      // it failed instead of waiting on it.
      try {
        await this.createExecutionClient().updateStatus(executionId, ExecutionStatus.failed, {
          error: serializeExecutionError(err),
        });
      } catch (statusErr) {
        this.logger.error(
          `Failed to record status for execution ${executionId} after it failed to schedule: ${statusErr.message}`
        );
      }

      throw err;
    }

    this.logger.debug(`Scheduled remote agent execution ${executionId} for agent ${agentId}`);

    if (requestImmediateClaim) {
      this.requestImmediateClaim(task.id);
    }

    return {
      executionId,
      events$: this.followExecution(executionId),
    };
  }

  private requestImmediateClaim(taskId: string): void {
    // Not awaited: regular polling still picks the task up when this fails, including when a
    // poll claimed the task first and runSoon rejects it as already running.
    this.deps.taskManager.runSoon(taskId, { requestImmediateClaim: true }).catch((error) => {
      this.logger.debug(
        `Could not request an immediate claim for task ${taskId}: ${error.message}`
      );
    });
  }

  /**
   * Execute on the current node: build the event stream, multicast it,
   * and set up a side-effect subscription that writes events to ES and updates status.
   */
  private async executeLocally({
    execution,
    request,
    interactivity,
  }: {
    execution: AgentExecution;
    request: ExecuteAgentParams['request'];
    interactivity: InteractivityConfig;
  }): Promise<ExecuteAgentResult> {
    const { executionId } = execution;
    if (execution.runAs && !this.requestRunsAs(request, execution.runAs)) {
      throw createInternalError(
        `Execution ${executionId} runs as a service account and must run through Task Manager`
      );
    }
    const executionClient = this.createExecutionClient();

    // Set up abort monitoring and heartbeat reporting (same mechanism as TM path)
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

    try {
      // Update status to running. `batchCount` marks the execution as storing its events in
      // batches; writing it can require a mapping update, which can fail like any other write.
      await executionClient.updateStatus(executionId, ExecutionStatus.running, { batchCount: 0 });

      // Build the live event stream
      const rawEvents$ = await handleAgentExecution({
        deps: this.deps,
        request,
        execution,
        interactivity,
        abortSignal: abortMonitor.getSignal(),
      });

      // Multicast the stream so multiple subscribers share the same source
      const events$ = rawEvents$.pipe(shareReplay());

      // Side-effect subscription: write events to ES and update execution status.
      // The abortMonitor and heartbeatReporter are stopped in the .finally() of this subscription.
      this.subscribeForPersistence({
        events$,
        execution,
        executionClient,
        abortMonitor,
        heartbeatReporter,
        request,
      });

      this.logger.debug(
        `Started local agent execution ${executionId} for agent ${execution.agentId}`
      );

      return {
        executionId,
        events$,
      };
    } catch (e) {
      abortMonitor.stop();
      heartbeatReporter.stop();
      // The stream never existed, so the stream-based status writers never ran: record the
      // terminal status here instead of leaving the document `running` forever.
      const status = isRequestAbortedError(e) ? ExecutionStatus.aborted : ExecutionStatus.failed;
      try {
        await executionClient.updateStatus(executionId, status, {
          error: serializeExecutionError(e),
        });
      } catch (statusErr) {
        this.logger.error(
          `Failed to update status for local execution ${executionId}: ${statusErr.message}`
        );
      }
      throw e;
    }
  }

  /**
   * Subscribe to the events observable to persist events to ES and update execution status.
   * This runs in the background - errors are logged but don't affect the live observable.
   */
  private subscribeForPersistence({
    events$,
    execution,
    executionClient,
    abortMonitor,
    heartbeatReporter,
    request,
  }: {
    events$: Observable<ChatEvent>;
    execution: AgentExecution;
    executionClient: AgentExecutionClient;
    abortMonitor: AbortMonitor;
    heartbeatReporter: HeartbeatReporter;
    request: KibanaRequest;
  }): void {
    const { executionId } = execution;
    const batchTracker = new EventBatchTracker();

    collectAndWriteEvents({
      events$,
      execution,
      executionClient,
      logger: this.logger,
      onBatchCreated: batchTracker.onBatchCreated,
    })
      .then(async ({ response, batchCount }) => {
        await executionClient.updateStatus(executionId, ExecutionStatus.completed, {
          response,
          batchCount,
        });
        this.logger.debug(`Local execution ${executionId} completed`);
      })
      .catch(async (error) => {
        this.logger.error(`Local execution ${executionId} failed: ${error.message}`);

        // Same classification as the Task Manager handler: an abort is recorded as `aborted`.
        const status = isRequestAbortedError(error)
          ? ExecutionStatus.aborted
          : ExecutionStatus.failed;
        try {
          await executionClient.updateStatus(executionId, status, {
            error: serializeExecutionError(error),
            ...batchTracker.failureOptions,
          });
        } catch (statusErr) {
          this.logger.error(
            `Failed to update status for local execution ${executionId}: ${statusErr.message}`
          );
        }
      })
      .finally(() => {
        abortMonitor.stop();
        heartbeatReporter.stop();
        void reportToParent({
          execution,
          request,
          executionClient,
          conversationService: this.deps.conversationService,
          executionService: this,
          uiSettings: this.deps.uiSettings,
          savedObjects: this.deps.savedObjects,
          taskManager: this.deps.taskManager,
          logger: this.logger,
        });
      });
  }

  /**
   * Determine whether execution should run on a Task Manager node.
   *
   * 1. A bound execution runs on Task Manager, which mints its service account credential, unless
   *    the request already runs as that account (a workflow or parent run under the same account),
   *    in which case the usual rules apply so it is not nested in a second blocking task.
   * 2. If `useTaskManager` is explicitly provided, honour it.
   * 3. If the request is a fakeRequest (already running on TM), run locally.
   * 4. Otherwise, run on task manager.
   */
  private async shouldUseScheduledTask(
    request: KibanaRequest,
    useTaskManager: boolean | undefined,
    execution: AgentExecution
  ): Promise<boolean> {
    if (execution.runAs && !this.requestRunsAs(request, execution.runAs)) {
      if (useTaskManager === false) {
        this.logger.debug(
          `Execution ${execution.executionId} runs as a service account: ignoring the local execution mode`
        );
      }
      return true;
    }
    if (useTaskManager !== undefined) {
      return useTaskManager;
    }
    if (request.isFakeRequest) {
      return false;
    }
    return true;
  }

  /**
   * Find executions matching the given filters. Defaults to the current space derived from request.
   * Callers that override spaceId are responsible for their own authorization when querying cross-space.
   */
  async findExecutions(
    request: KibanaRequest,
    options?: FindExecutionsOptions
  ): Promise<AgentExecution[]> {
    const defaultSpaceId = getCurrentSpaceId({ request });
    const executionClient = this.createExecutionClient();
    return executionClient.find({
      ...options,
      spaceId: options?.spaceId || defaultSpaceId,
    });
  }

  /**
   * A sub-agent acts as its parent execution's owner: a Task Manager parent's request resolves to
   * the task's API key, which does not match the owner's id. Trusts `parentExecutionId` to name
   * the running parent that spawned it. The same lookup identifies the parent execution, so the
   * conversations this execution creates can be attributed to it. The attribution names the
   * parent agent only: the record id is not a conversation `execution_id`, and the parent round
   * already points at the child conversation through its sub-agent entry. It also gives the root
   * execution this one inherits, so a sub-agent or a wake joins its parent's run tree.
   */
  private async resolveConversationClient({
    request,
    executionClient,
    parentExecutionId,
  }: {
    request: KibanaRequest;
    executionClient: AgentExecutionClient;
    parentExecutionId?: string;
  }): Promise<{
    conversationClient: ConversationClient;
    parentExecution?: ParentExecution;
    rootExecutionId?: string;
  }> {
    const { conversationService } = this.deps;

    const requestClient = await conversationService.getScopedClient({ request });

    if (!parentExecutionId) {
      return { conversationClient: requestClient };
    }

    const parent = await executionClient.peek(parentExecutionId);
    const parentExecution = parent?.agentId ? { agentId: parent.agentId } : undefined;
    const rootExecutionId = parent?.rootExecutionId;

    if (!parent?.owner) {
      return { conversationClient: requestClient, parentExecution, rootExecutionId };
    }

    return {
      conversationClient: await conversationService.getScopedClientAsUser({
        request,
        user: { ...requestClient.getUser(), ...parent.owner },
      }),
      parentExecution,
      rootExecutionId,
    };
  }

  async assertCanRunAgent({
    request,
    agentId,
  }: {
    request: KibanaRequest;
    agentId: string;
  }): Promise<void> {
    await this.resolveExecutionIdentity({ request, agentId });
  }

  /** Whether the request's credential already is the service account the execution runs as. */
  private requestRunsAs(request: KibanaRequest, runAs: NonNullable<AgentExecution['runAs']>) {
    const principal = this.deps.security.authc.getPrincipal(request);
    return (
      principal?.type === 'service_account' && principal.serviceAccountId === runAs.serviceAccountId
    );
  }

  /**
   * Resolves the identity a run of `agentId` executes under for this caller.
   *
   * The caller's own `use` access to the agent is checked first. A bound agent then requires
   * service accounts to be enabled and the caller to hold the invoke privilege; a caller that
   * fails either is refused rather than run under their own credentials. Runtime configuration
   * overrides would let such a caller change what the account executes, so on a bound agent they
   * are only accepted from a request that already runs as that account.
   */
  private async resolveExecutionIdentity({
    request,
    agentId,
    configurationOverrides,
  }: {
    request: KibanaRequest;
    agentId: string;
    configurationOverrides?: AgentExecutionParams['configurationOverrides'];
  }): Promise<AgentExecution['runAs']> {
    const agentRegistry = await this.deps.agentService.getRegistry({ request });
    const agent = await agentRegistry.get(agentId, { access: 'use' });
    const serviceAccountId = agent.service_account_id;
    if (!serviceAccountId) {
      return undefined;
    }
    if (!this.deps.security.serviceAccounts.isEnabled()) {
      throw createForbiddenError(
        `Agent "${agentId}" is bound to service account "${serviceAccountId}" but service accounts are disabled on this Kibana.`
      );
    }
    const { securityPlugin } = this.deps;
    if (!securityPlugin) {
      throw createForbiddenError(
        `Agent "${agentId}" runs as service account "${serviceAccountId}", which requires the security plugin.`
      );
    }
    const { hasAllRequested } = await securityPlugin.authz.checkPrivilegesDynamicallyWithRequest(
      request
    )({ kibana: [securityPlugin.authz.actions.api.get(apiPrivileges.invokeBoundAgents)] });
    if (!hasAllRequested) {
      throw createForbiddenError(
        `You are not allowed to start conversations with agent "${agentId}", which runs as service account "${serviceAccountId}". The Agent Builder privilege "Chat with agents that run as a service account" is required.`
      );
    }
    const runAs = { type: 'service_account' as const, serviceAccountId };
    if (
      configurationOverrides &&
      Object.keys(configurationOverrides).length > 0 &&
      !this.requestRunsAs(request, runAs)
    ) {
      throw createForbiddenError(
        `Runtime configuration overrides are not allowed on agent "${agentId}", which runs as service account "${serviceAccountId}": changing what it runs requires editing the agent, which needs the manage_security privilege.`
      );
    }
    return runAs;
  }

  private async isIdempotentReplay({
    executionClient,
    executionId,
    metadata,
  }: {
    executionClient: AgentExecutionClient;
    executionId: string;
    metadata?: Record<string, string>;
  }): Promise<boolean> {
    if (!metadata?.execution_idempotency_key) {
      return false;
    }
    return (await executionClient.peek(executionId)) !== undefined;
  }

  /**
   * The connector a run is known to use before it starts, for up-front validation.
   * A feature-sourced run resolves nothing here, the inference plugin handles it.
   */
  private async resolveExecutionConnector({
    agentId,
    connectorId,
    inferenceFeatureId,
    request,
  }: {
    agentId: string;
    connectorId?: string;
    inferenceFeatureId?: string;
    request: KibanaRequest;
  }): Promise<InferenceConnector | undefined> {
    const { inference, searchInferenceEndpoints, agentService } = this.deps;
    const resolve = async (): Promise<InferenceConnector | undefined> => {
      if (connectorId !== undefined) {
        return inference.getConnectorById(connectorId, request);
      }
      if (inferenceFeatureId !== undefined) {
        return undefined;
      }
      const agentRegistry = await agentService.getRegistry({ request });
      const { inference_feature_id: agentInferenceFeatureId } = (await agentRegistry.get(agentId))
        .configuration;
      if (agentInferenceFeatureId !== undefined) {
        return undefined;
      }
      return resolveAgentBuilderDefaultEndpoint({ request, searchInferenceEndpoints });
    };
    // Leaves resolution failures to the runner, which records them against the execution
    return resolve().catch(() => undefined);
  }

  /**
   * Resolves the conversation a request writes to. A request with an origin and no conversation id
   * continues the conversation its origin resolves to, if any; otherwise the conversation is the
   * one it names, or a new one.
   */
  private async resolveConversationRequest({
    params,
    request,
    conversationClient,
    spaceId,
  }: {
    params: ConversationExecutionParams;
    request: KibanaRequest;
    conversationClient: ConversationClient;
    spaceId: string;
  }): Promise<{
    validatedParams: ConversationExecutionParams;
    conversation: ConversationWithOperation;
    receivedAt: Date;
    newConversation?: OnBeforeNewConversationContext;
  }> {
    const validatedParams = await this.validateAttachments(params, request);
    const receivedAt = new Date();
    const { origin } = validatedParams;

    const resolved = await this.resolveConversation({
      params: validatedParams,
      spaceId,
      request,
      conversationClient,
    });
    // A new conversation in auto mode is created on the agent picked for its first message.
    const requestedAgentId =
      resolved.agentId === agentBuilderAutoAgentId && !resolved.conversationId
        ? await this.selectAgentForMessage({ params: validatedParams, request })
        : resolved.agentId;

    const resolvedConversation = await getConversation({
      agentId: requestedAgentId,
      conversationId: resolved.conversationId,
      autoCreateConversationWithId: validatedParams.autoCreateConversationWithId,
      conversationClient,
      accessControl: validatedParams.accessControl,
      readOnly: validatedParams.readOnly,
      origin: origin ? { external_conversation_id: origin.external_conversation_id } : undefined,
      subagentCreation: validatedParams.subagentCreation,
    });
    const conversation = await this.resolveAutoConversation({
      conversation: resolvedConversation,
      params: validatedParams,
      request,
      conversationClient,
    });
    // An auto request on a conversation that already has its agent continues with that agent.
    const resolvedParams = {
      ...validatedParams,
      agentId:
        requestedAgentId === agentBuilderAutoAgentId ? conversation.agent_id : requestedAgentId,
    };

    return {
      validatedParams: resolvedParams,
      conversation,
      receivedAt,
      newConversation: resolved.newConversation,
    };
  }

  /**
   * The conversation an execution continues and the agent it runs on: the ones it names, else the
   * ones its origin resolves to. No conversation id starts a new conversation; for an origin's
   * execution, `newConversation` is what the on-before-new-conversation hooks run with before it is
   * written.
   */
  private async resolveConversation({
    params,
    spaceId,
    request,
    conversationClient,
  }: {
    params: ConversationExecutionParams;
    spaceId: string;
    request: KibanaRequest;
    conversationClient: ConversationClient;
  }): Promise<{
    conversationId?: string;
    agentId: string;
    newConversation?: OnBeforeNewConversationContext;
  }> {
    const { conversationId, origin } = params;
    const agentId = this.requestedAgentId(params);

    if (conversationId || !origin) {
      return { conversationId, agentId };
    }

    const resolution = await this.deps.callbackDeliveryService.resolveConversation(
      { origin, spaceId, request },
      conversationClient
    );

    if (!resolution) {
      return { agentId, newConversation: { origin, spaceId, request, agentId } };
    }

    return {
      conversationId: resolution.conversationId,
      agentId: resolution.agentId ?? agentId,
    };
  }

  private async writeUserMessage({
    conversation,
    conversationClient,
    params,
    request,
    receivedAt,
    eventId,
    mergeAttachments,
    parentExecution,
    appendRefresh,
    activeExecution,
  }: {
    conversation: ConversationWithOperation;
    conversationClient: ConversationClient;
    params: ConversationExecutionParams;
    request: KibanaRequest;
    receivedAt: Date;
    eventId: string;
    mergeAttachments: boolean;
    parentExecution?: ParentExecution;
    appendRefresh?: Refresh;
    activeExecution?: AcquireActiveExecution;
  }): Promise<string> {
    const {
      nextInput,
      origin: requestOrigin,
      author: requestAuthor,
      actor,
      reportsBackgroundExecution,
    } = params;
    const author = conversationClient.getAuthor(requestOrigin?.author, requestAuthor);
    const origin = requestOrigin ? { type: requestOrigin.type } : undefined;
    const base = {
      conversation,
      conversationClient,
      receivedAt,
      eventId,
      author,
      appendRefresh,
      ...(activeExecution ? { activeExecution } : {}),
      ...(origin ? { origin } : {}),
      ...(actor ? { actor } : {}),
      ...(reportsBackgroundExecution
        ? { consumeBackgroundExecution: reportsBackgroundExecution }
        : {}),
      ...(parentExecution
        ? {
            activity: {
              actor: { type: EventActorType.agent, id: parentExecution.agentId },
            },
          }
        : {}),
    };

    // The round rewrite falls back to the conversation owner, not the requester.
    if (!mergeAttachments) {
      return persistUserMessage({ ...base, input: nextInput });
    }

    const user = conversationClient.getUser();
    const snapshot = conversation.attachments ?? [];
    const stateManager = this.deps.attachmentsService.createStateManager(snapshot);

    await this.deps.attachmentsService.mergeAttachmentInputs({
      stateManager,
      inputs: nextInput.attachments ?? [],
      request,
      actor: ATTACHMENT_REF_ACTOR.user,
    });

    return persistUserMessage({
      ...base,
      user,
      input: { message: nextInput.message },
      additionalEvents: attachmentChangesToEvents(stateManager.drainChanges(), {
        source: 'chat_input',
        actor: userMessageActor({ ...conversation, user }, { author, origin }),
        trigger_event_id: eventId,
        created_at: receivedAt.toISOString(),
      }),
      attachments: { snapshot, produced: stateManager.getAll() },
    });
  }

  private async validateAttachments<T extends { nextInput: ConverseInput }>(
    params: T,
    request: KibanaRequest
  ): Promise<T> {
    const { attachmentsService } = this.deps;
    const attached = await attachmentsService.validateAttachmentInputs(
      params.nextInput.attachments,
      request
    );

    // Linked items are best effort: one that no longer resolves, for example a deleted dashboard,
    // is left out so the message still sends.
    const linked = this.getReferencedAttachments(params.nextInput.message);
    const referenced: AttachmentInput[] = [];
    for (let start = 0; start < linked.length; start += LINKED_ITEMS_CONCURRENCY) {
      const batch = linked.slice(start, start + LINKED_ITEMS_CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map((input) => attachmentsService.validateAttachmentInputs([input], request))
      );
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          referenced.push(...(result.value ?? []));
          return;
        }
        const { type, origin } = batch[index];
        this.logger.debug(`Skipping linked ${type} '${origin}': ${result.reason?.message}`);
      });
    }
    const validated =
      attached || referenced.length > 0 ? [...(attached ?? []), ...referenced] : undefined;

    // Trimmed once here so the receipt-time write and the round the completed run rewrites agree
    // on the text; `undefined` stays `undefined` for a purely attachment-driven message.
    const message =
      params.nextInput.message !== undefined ? params.nextInput.message.trim() : undefined;

    return {
      ...params,
      nextInput: {
        ...params.nextInput,
        message,
        ...(validated ? { attachments: validated } : {}),
      },
    };
  }

  /** The items linked in the message that can be attached, as by-reference attachment inputs. */
  private getReferencedAttachments(message: string | undefined): AttachmentInput[] {
    const inputs = new Map<string, AttachmentInput>();
    for (const match of (message ?? '').matchAll(SML_LINK_PATTERN)) {
      if (inputs.size >= MAX_LINKED_ITEMS) break;
      const [, encodedId] = match;
      // A `]` inside a label is escaped; text that looks like a link there was not picked.
      if (isEscaped(message ?? '', match.index ?? 0)) continue;
      const entry = parseSmlEntryId(decodeSmlLinkId(encodedId));
      const type = entry && this.deps.getSmlTypeDefinition(entry.type)?.attachmentType;
      const key = entry && `${type}:${entry.originId}`;
      if (entry && type && key && !inputs.has(key)) {
        // The label, without its trigger, tells the agent which attachment a link in the message is.
        const label = getLinkLabel(message ?? '', match.index ?? 0);
        const description = label.replace(/\\([\\[\]])/g, '$1').replace(/^[#@]/, '');
        inputs.set(key, {
          type,
          origin: entry.originId,
          ...(description ? { description } : {}),
        });
      }
    }
    return Array.from(inputs.values());
  }

  private createExecutionClient(): AgentExecutionClient {
    return createAgentExecutionClient({
      logger: this.logger.get('execution-client'),
      esClient: this.deps.elasticsearch.client.asInternalUser,
    });
  }

  /**
   * A conversation created in auto mode, before its first message, is moved to the agent picked
   * for that message. Every later turn runs on the stored agent.
   */
  private async resolveAutoConversation({
    conversation,
    params,
    request,
    conversationClient,
  }: {
    conversation: ConversationWithOperation;
    params: ConversationExecutionParams;
    request: KibanaRequest;
    conversationClient: ConversationClient;
  }): Promise<ConversationWithOperation> {
    if (conversation.agent_id !== agentBuilderAutoAgentId) {
      return conversation;
    }
    const agentId = await this.selectAgentForMessage({ params, request });
    if (conversation.operation === 'CREATE') {
      return { ...conversation, agent_id: agentId };
    }
    const updated = await conversationClient.update(
      { id: conversation.id, agent_id: agentId },
      { source: 'execution', access: 'converse', retryOnConflict: true }
    );
    return { ...conversation, ...updated, operation: conversation.operation };
  }

  /** Picks the agent for a conversation started in auto mode, from its first message. */
  private async selectAgentForMessage({
    params,
    request,
  }: {
    params: ConversationExecutionParams;
    request: KibanaRequest;
  }): Promise<string> {
    const agentRegistry = await this.deps.agentService.getRegistry({ request });
    const candidates = (await agentRegistry.list())
      .filter(({ id }) => id !== agentBuilderAutoAgentId)
      .map(({ id, name, description }) => ({ id, name, description }));
    const { modelProvider } = await resolveServices({
      ...this.deps,
      agentId: agentBuilderDefaultAgentId,
      connectorId: params.connectorId,
      inferenceFeatureId: params.inferenceFeatureId,
      request,
    });
    const { chatModel } = await modelProvider.selectModel({ effortLevel: 'low' });
    const selection = await selectAgent({
      message: params.nextInput?.message ?? '',
      candidates,
      chatModel,
      logger: this.logger,
    });
    this.logger.info(
      `Auto agent selection picked "${selection.agentId}" out of ${candidates.length} agents: ${selection.reason}`
    );
    return selection.agentId;
  }

  /** The agent a request asks for, or the default agent when it names none. */
  private requestedAgentId({ agentId }: { agentId?: string }): string {
    return agentId ?? agentBuilderDefaultAgentId;
  }
}
