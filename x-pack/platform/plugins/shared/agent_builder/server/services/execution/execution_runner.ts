/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  merge,
  of,
  from,
  concat,
  filter,
  identity,
  map,
  tap,
  catchError,
  throwError,
  EMPTY,
  shareReplay,
  ignoreElements,
  concatMap,
  take,
} from 'rxjs';
import type { Observable } from 'rxjs';
import type { Logger } from '@kbn/logging';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { UiSettingsServiceStart } from '@kbn/core-ui-settings-server';
import type { SavedObjectsServiceStart } from '@kbn/core-saved-objects-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import type { UserProfileServiceStart } from '@kbn/core-user-profile-server';
import type { ElasticsearchServiceStart } from '@kbn/core-elasticsearch-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import type { ExecutionConversationAccess } from '@kbn/agent-builder-server';
import type { ConversationOperation } from '@kbn/agent-builder-server/execution';
import type {
  AssistantResponse,
  ChatEvent,
  ConverseInput,
  ConversationRoundAuthor,
} from '@kbn/agent-builder-common';
import {
  agentBuilderDefaultAgentId,
  isRoundCompleteEvent,
  isRoundStartedEvent,
  isRoundInterruptedEvent,
  isAgentBuilderError,
  AgentExecutionMode,
  createInternalError,
  normalizeInteractive,
  DEFAULT_CONVERSATION_TITLE,
} from '@kbn/agent-builder-common';
import type { InteractivityConfig } from '@kbn/agent-builder-common';
import { getConnectorProvider } from '@kbn/inference-common';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type {
  AgentExecution,
  ConversationAgentExecution,
  StandaloneAgentExecution,
} from '@kbn/agent-builder-server/execution';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import { ElasticGenAIAttributes, UserAttributes } from '@kbn/inference-tracing';
import type { Span } from '@opentelemetry/api';
import type { InternalRunAgentFn } from './runner/types';
import type { ConversationService, ConversationClient } from '../conversation';
import type { AgentsServiceStart } from '../agents';
import {
  generateTitle,
  handleCancellation,
  createAbortedError,
  executeAgent$,
  appendRoundTerminated$,
  appendResumeExecution$,
  executionStartedEvents$,
  getConversation,
  resolveServices,
  convertErrors,
  toClientError,
  isPendingResumeConversation,
  isPlaceholderUser,
  resolveTelemetryOrigin,
  persistExecutionInterruption,
  trackExecutionInterruption,
  mergeAdjacentChunkEvents,
  type ConversationWithOperation,
} from './utils';
import type { OnExecutionPersisted } from './utils/conversations';
import { reportConversationSnapshot } from './utils/report_conversation_snapshot';
import { reportRoundTelemetry } from './utils/report_round_telemetry';
import { buildExecutionTelemetryMetadata } from './utils/build_execution_telemetry_metadata';
import type { AnalyticsService, TrackingService } from '../../telemetry';
import {
  getCurrentTraceId,
  loadTracedUserProfile,
  loadTracingPrivacySettings,
  withConverseSpan,
} from '../../tracing';
import { getCurrentSpaceId } from '../../utils/spaces';
import type { MeteringService } from '../metering';
import type { AgentExecutionClient, EventBatch } from './persistence';

import {
  EVENT_BATCH_INTERVAL_MS,
  EVENT_BATCH_MAX_EVENTS,
  EVENT_BATCH_RETRY_INITIAL_MS,
  EVENT_BATCH_RETRY_MAX_MS,
  FINAL_FLUSH_MAX_ATTEMPTS,
  FINAL_FLUSH_RETRY_DELAY_MS,
} from './constants';

/**
 * Dependencies needed to build and run an agent event stream.
 * Shared between the Task Manager handler and the local execution path.
 */
export interface AgentExecutionDeps {
  logger: Logger;
  inference: InferenceServerStart;
  conversationService: ConversationService;
  agentService: AgentsServiceStart;
  runAgent: InternalRunAgentFn;
  uiSettings: UiSettingsServiceStart;
  savedObjects: SavedObjectsServiceStart;
  spaces?: SpacesPluginStart;
  security: SecurityServiceStart;
  userProfile: UserProfileServiceStart;
  elasticsearch: ElasticsearchServiceStart;
  meteringService: MeteringService;
  trackingService?: TrackingService;
  analyticsService?: AnalyticsService;
  searchInferenceEndpoints: SearchInferenceEndpointsPluginStart;
}

export const setUserAttributes = (
  span: Span | undefined,
  user: { id?: string; username?: string; email?: string; fullName?: string }
): void => {
  if (!span) {
    return;
  }
  if (user.id) {
    span.setAttribute(UserAttributes.UserId, user.id);
  }
  if (user.username) {
    span.setAttribute(UserAttributes.UserName, user.username);
  }
  if (user.email) {
    span.setAttribute(UserAttributes.UserEmail, user.email);
  }
  if (user.fullName) {
    span.setAttribute(UserAttributes.UserFullName, user.fullName);
  }
};
/**
 * Unified entry point for agent execution. Dispatches to the appropriate handler
 * based on the execution mode.
 */
export const handleAgentExecution = async ({
  execution,
  deps,
  request,
  abortSignal,
  interactivity,
}: {
  execution: AgentExecution;
  deps: AgentExecutionDeps;
  request: KibanaRequest;
  abortSignal: AbortSignal;
  interactivity?: InteractivityConfig;
}): Promise<Observable<ChatEvent>> => {
  const resolvedInteractivity: InteractivityConfig =
    interactivity ??
    execution.interactivity ??
    normalizeInteractive(undefined, execution.executionMode);
  if (execution.executionMode === AgentExecutionMode.standalone) {
    return handleStandaloneExecution({
      execution,
      deps,
      request,
      abortSignal,
      interactivity: resolvedInteractivity,
    });
  }
  return handleConversationExecution({
    execution,
    deps,
    request,
    abortSignal,
    interactivity: resolvedInteractivity,
  });
};

/**
 * Handles conversation-mode execution — resolves/creates conversation, generates title,
 * persists round, reports metering and telemetry.
 */
const handleConversationExecution = async ({
  execution,
  deps,
  request,
  abortSignal,
  interactivity,
}: {
  execution: ConversationAgentExecution;
  deps: AgentExecutionDeps;
  request: KibanaRequest;
  abortSignal: AbortSignal;
  interactivity: InteractivityConfig;
}): Promise<Observable<ChatEvent>> => {
  const {
    agentId = agentBuilderDefaultAgentId,
    connectorId,
    inferenceFeatureId,
    conversationId,
    structuredOutput,
    outputSchema,
    storeConversation = true,
    accessControl,
    readOnly,
    origin,
    author: requestAuthor,
    actor,
    nextInput,
    browserApiTools,
    configurationOverrides,
    telemetryMetadata,
    workflowExecutionId,
    maxContentLength,
    reasoningLevel,
    subagentCreation,
    projectRouting,
    roundId,
    conversationOperation,
    receivedAt: receivedAtIso,
  } = execution.agentParams;

  const { owner } = execution;

  // A record written before the execution service resolved all of these cannot be run.
  if (!conversationId || !roundId || !conversationOperation || !owner || !receivedAtIso) {
    throw createInternalError('Execution is missing required conversation parameters');
  }

  const { logger, runAgent, trackingService, analyticsService, meteringService, agentService } =
    deps;

  const conversationClient = await deps.conversationService.getScopedClientAsUser({
    request,
    user: { ...owner, isAdmin: false },
    runAs: execution.runAs?.serviceAccountId,
  });

  const author = conversationClient.getAuthor(origin?.author, requestAuthor);

  // The execution service resolved the conversation, created it when it was new and wrote the
  // opening user message before this run was dispatched: the run reads the stored document and is
  // told how the request resolved it, since its own read only ever sees an update. An existing
  // conversation is read even when the run stores nothing, so a deleted one fails the run instead of
  // being replaced by an empty placeholder; only a non-storing new conversation resolves the
  // placeholder here, as nothing was written for it.
  const conversation: ConversationWithOperation =
    storeConversation || conversationOperation === 'UPDATE'
      ? { ...(await conversationClient.get(conversationId)), operation: conversationOperation }
      : await getConversation({
          agentId,
          conversationId,
          autoCreateConversationWithId: true,
          conversationClient,
          accessControl,
          readOnly,
          origin: origin
            ? { external_conversation_id: origin.external_conversation_id }
            : undefined,
          subagentCreation,
        });
  const conversationAccess = toConversationAccess({ storeConversation, conversationOperation });

  // Matches the receipt-time write's timestamp, so a rebuilt interruption event lands with the
  // same created_at rather than moving to when this run picked the record up.
  const receivedAt = new Date(receivedAtIso);

  const roundOrigin = origin ? { type: origin.type } : undefined;
  const telemetryOrigin = resolveTelemetryOrigin({ conversation, requestOrigin: origin?.type });

  let snapshotReported = false;
  const onPersisted: OnExecutionPersisted = (persisted, outcome) => {
    // A cancelled run can be saved twice: a save cut by the abort deadline still finishes.
    if (snapshotReported) {
      return;
    }
    snapshotReported = true;
    reportConversationSnapshot({
      conversation: persisted,
      agentId,
      executionId: execution.executionId,
      outcome,
      analyticsService,
      logger,
    });
  };

  // From here on the receipt-time `user_message` is stored (fresh round) or a pending round is
  // being resumed: any rejection before the stream exists would leave it dangling, so the setup
  // window is guarded and its failure recorded as an interrupted execution. Service/connector
  // resolution moved inside this guard too, so a run that fails to resolve one still gets a
  // terminal recorded next to the message that was already persisted.
  try {
    // Captured once, before the first model call, so every EIS call in this round (including
    // the title-generation and default-connector lookups below, which run ahead of the
    // `invoke_agent` span) reports the same trace id rather than whichever span happened to be
    // active when the model-provider's (memoized) telemetry metadata was first resolved.
    // `workflowExecutionId` is the single source of the workflow run: the same id goes on the
    // round events and, as `interactionId`, on every EIS call of this round, unless this round
    // belongs to a sub-agent (only the main agent's loop sends it to EIS).
    const roundTelemetryMetadata = buildExecutionTelemetryMetadata({
      parentExecutionId: execution.parentExecutionId,
      telemetryMetadata,
      traceId: getCurrentTraceId(),
      workflowExecutionId,
    });

    const { modelProvider, defaultModel } = await resolveServices({
      agentId,
      connectorId,
      inferenceFeatureId,
      telemetryMetadata: roundTelemetryMetadata,
      runAs: execution.runAs?.serviceAccountId,
      request,
      ...deps,
    });

    // Execute agent
    const agentEvents$ = executeAgent$({
      agentId,
      executionId: execution.executionId,
      request,
      nextInput,
      origin,
      author,
      actor,
      structuredOutput,
      outputSchema,
      abortSignal,
      conversation,
      // Only a bound run swaps credentials; an unbound run's request already is the owner.
      ...(execution.runAs ? { owner, runAs: execution.runAs } : {}),
      defaultModel,
      telemetryMetadata: roundTelemetryMetadata,
      maxContentLength,
      reasoningLevel,
      runAgent,
      browserApiTools,
      configurationOverrides,
      interactivity,
      parentExecutionId: execution.parentExecutionId,
      projectRouting,
      workflowExecutionId,
      rootExecutionId: execution.rootExecutionId,
      roundId,
      conversationAccess,
    });

    // Generate title when creating a new conversation
    // OR when the conversation still carries the default placeholder title
    const needsTitle =
      storeConversation && conversationNeedsTitle(conversation) && !subagentCreation;
    const spaceId = getCurrentSpaceId({ request });

    // The conversation is stored by now, so its owner is known — except for a run that does
    // not store one, whose placeholder owner is nobody and stays unreported.
    const tracedUser =
      author || !isPlaceholderUser(conversation.user)
        ? {
            id: author?.id ?? conversation.user.id,
            username: author?.username ?? conversation.user.username,
            // Only a service account or an external author carries one; a user's comes from their profile.
            fullName: author?.full_name,
          }
        : undefined;

    const loadTracingContext = async () => {
      const privacySettings = await loadTracingPrivacySettings({
        uiSettingsClient: deps.uiSettings.asScopedToClient(
          deps.savedObjects.getScopedClient(request)
        ),
        logger,
        spaceId,
      });
      // An external author's id belongs to another system: only a Kibana user has a profile.
      const tracedUserProfile = await loadTracedUserProfile({
        userId: origin?.author ? undefined : tracedUser?.id,
        privacySettings,
        userProfile: deps.userProfile,
        logger,
      });
      return { privacySettings, tracedUserProfile };
    };

    const [
      titleChatModel,
      { chatModel },
      { name: agentName },
      { privacySettings, tracedUserProfile },
    ] = await Promise.all([
      needsTitle
        ? modelProvider.selectModel({ effortLevel: 'low' }).then((model) => model.chatModel)
        : undefined,
      modelProvider.getDefaultModel(),
      agentService
        .getRegistry({ request })
        .then((registry) =>
          registry.get(
            agentId,
            execution.runAs ? { runAs: execution.runAs.serviceAccountId } : undefined
          )
        ),
      loadTracingContext(),
    ]);
    const connectorProvider = getConnectorProvider(chatModel.getConnector());

    const title$ = (
      titleChatModel
        ? generateTitle({ chatModel: titleChatModel, conversation, nextInput })
        : of(conversation.title)
    ).pipe(shareReplay(1));

    // Persist conversation (optional)
    const persistenceEvents$ = storeConversation
      ? buildPersistenceEvents({
          conversation,
          conversationClient,
          title$,
          agentEvents$,
          nextInput,
          author,
          releaseExecutionId: execution.executionId,
          onPersisted,
        })
      : EMPTY;

    const startedEvents$ = storeConversation
      ? executionStartedEvents$({ conversation, agentEvents$ })
      : EMPTY;

    const { headers } = request;
    const opikTraceId = headers.opik_trace_id as string | undefined;
    const opikParentSpanId = headers.opik_parent_span_id as string | undefined;
    const opikHeaders =
      opikTraceId && opikParentSpanId
        ? { opik_trace_id: opikTraceId, opik_parent_span_id: opikParentSpanId }
        : undefined;

    return withConverseSpan(
      {
        agentId,
        agentName,
        providerName: connectorProvider,
        conversationId: conversation.id,
        spaceId,
        privacySettings,
        opikHeaders,
      },
      (span) => {
        if (tracedUser) {
          setUserAttributes(span, { ...tracedUser, ...tracedUserProfile });
        }

        const titleAttr$ = storeConversation
          ? title$.pipe(
              tap((title) => {
                span?.setAttribute(ElasticGenAIAttributes.ConversationTitle, title);
              }),
              ignoreElements()
            )
          : EMPTY;

        return merge(agentEvents$, startedEvents$, persistenceEvents$, titleAttr$).pipe(
          // Graceful cancellation first, so an abort is normalised to RequestAbortedError before the
          // interruption tracker classifies the error.
          handleCancellation(abortSignal),
          storeConversation
            ? trackExecutionInterruption({
                persist: ({ error, interrupted, completed }) =>
                  persistExecutionInterruption({
                    conversation,
                    conversationClient,
                    roundId,
                    receivedAt,
                    input: nextInput,
                    author,
                    origin: roundOrigin,
                    error,
                    interrupted,
                    completed,
                    releaseExecutionId: execution.executionId,
                    onPersisted,
                    logger,
                  }),
              })
            : identity,
          // `round_started` / `round_interrupted` are internal plumbing for the persistence layer.
          filter((event) => !isRoundStartedEvent(event) && !isRoundInterruptedEvent(event)),
          tap((event) => {
            if (isRoundCompleteEvent(event)) {
              reportRoundTelemetry({
                event,
                conversation,
                nextInput,
                agentId,
                executionId: execution.executionId,
                modelProvider: connectorProvider,
                meteringService,
                trackingService,
                analyticsService,
                logger,
                workflowExecutionId,
              });
            }
          }),
          // Must stay below the telemetry tap: `resume_execution` carries the unmerged per-execution
          // round that telemetry needs, and is only stripped so it doesn't reach the client.
          map(stripResumeExecution),
          convertErrors({
            agentId,
            logger,
            analyticsService,
            trackingService,
            modelProvider: connectorProvider,
            conversationId: conversation.id,
            executionId: execution.executionId,
            roundOrigin: telemetryOrigin,
            workflowExecutionId,
          })
        );
      }
    );
  } catch (err) {
    // Normalised once so the conversation terminal, the execution document and the client all
    // carry the same error.
    // A Boom-style 4xx from a setup dependency (auth, not found) used to reach the route unchanged;
    // keep its status. Mid-run dependency failures stay 500 (see `toClientError`).
    const normalized = abortSignal.aborted
      ? createAbortedError(abortSignal)
      : toClientError(err, { preserveHttpStatus: true });
    const terminals = storeConversation
      ? await persistExecutionInterruption({
          conversation,
          conversationClient,
          roundId,
          receivedAt,
          input: nextInput,
          author,
          origin: roundOrigin,
          error: normalized,
          releaseExecutionId: execution.executionId,
          onPersisted,
          logger,
        })
      : [];
    // Surfaced as a stream — the persisted terminal, then the error — so live clients and
    // followers see the same thing a reloaded conversation shows, and the stream-based status
    // writers record the outcome exactly as they do for a failure mid-run.
    return concat(
      from(terminals as ChatEvent[]),
      throwError(() => normalized)
    );
  }
};

/** What `collectAndWriteEvents` stored for an execution whose event stream completed. */
export interface PersistedEventsSummary {
  /** Number of event batches created for the execution. */
  batchCount: number;
  /** Response of the round the execution completed, when it completed one. */
  response?: AssistantResponse;
}

/**
 * Subscribe to the event stream and store its events in bounded batches, publishing the number
 * of batches on the execution document after each flush.
 * Returns a promise that resolves when the observable completes and all events are stored.
 */
export const collectAndWriteEvents = ({
  events$,
  execution,
  executionClient,
  logger,
  onBatchCreated,
}: {
  events$: Observable<ChatEvent>;
  execution: AgentExecution;
  executionClient: AgentExecutionClient;
  logger: Logger;
  /**
   * Called each time a batch is confirmed created, with the number of batches created so far. A
   * caller needs it when the promise rejects, which leaves it without a summary.
   */
  onBatchCreated?: (batchCount: number) => void;
}): Promise<PersistedEventsSummary> => {
  const { executionId } = execution;
  return new Promise<PersistedEventsSummary>((resolve, reject) => {
    let pendingEvents: ChatEvent[] = [];
    // Keep the failed batch and any unattempted tail ahead of newly arriving events. A retry
    // must use the same document because Elasticsearch may already have stored it.
    const batchesInFlight: EventBatch[] = [];
    let createdCount = 0;
    let publishedCount = 0;
    let response: AssistantResponse | undefined;
    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let flushChain: Promise<void> = Promise.resolve();
    // The flush waiting for the running one to end, if any.
    let queuedFlush: Promise<void> | undefined;

    const writeBatches = async () => {
      while (batchesInFlight.length > 0) {
        await executionClient.createEventBatch(executionId, batchesInFlight[0]);
        batchesInFlight.shift();
        createdCount++;
        onBatchCreated?.(createdCount);
      }
    };

    const flush = async () => {
      await writeBatches();
      // Snapshot once so a steady stream cannot postpone publication. Compact adjacent text
      // chunks before splitting: each stored event counts towards the nested object limit.
      if (pendingEvents.length > 0) {
        const events = mergeAdjacentChunkEvents(pendingEvents);
        pendingEvents = [];
        const timestamp = new Date().toISOString();
        for (let offset = 0; offset < events.length; offset += EVENT_BATCH_MAX_EVENTS) {
          batchesInFlight.push({
            sequence: createdCount + batchesInFlight.length,
            timestamp,
            events: events.slice(offset, offset + EVENT_BATCH_MAX_EVENTS),
          });
        }
        await writeBatches();
      }
      // Readers only read the batches the execution document counts.
      if (publishedCount < createdCount) {
        const batchCount = createdCount;
        try {
          await executionClient.publishBatchCount(executionId, batchCount);
          publishedCount = batchCount;
        } catch (err) {
          // The batches exist: the next publication, or the terminal status write, covers them.
          logger.warn(
            `Failed to publish batch count ${batchCount} for execution ${executionId}: ${err.message}`
          );
        }
      }
    };

    // Flushes run one after another, so the batches of an execution are created in sequence, one
    // write at a time. Events emitted meanwhile go in the next batch. A failed flush is reported to
    // its caller and does not stop the later ones, which retry the batch it left in flight.
    // At most one flush waits behind the running one: it takes everything pending when it starts,
    // and queueing more would only repeat a failing write once per flush interval.
    const enqueueFlush = (): Promise<void> => {
      if (queuedFlush) {
        return queuedFlush;
      }
      const next = flushChain.then(() => {
        queuedFlush = undefined;
        return flush();
      });
      queuedFlush = next;
      flushChain = next.catch(() => undefined);
      return next;
    };

    let lastFlushAt = 0;
    let retryDelay = EVENT_BATCH_RETRY_INITIAL_MS;
    let ended = false;

    // One timer covers both incoming events and retries while the stream is idle.
    const scheduleFlush = (
      delay = Math.max(0, lastFlushAt + EVENT_BATCH_INTERVAL_MS - Date.now())
    ) => {
      if (ended || flushTimer !== undefined || queuedFlush) {
        return;
      }
      flushTimer = setTimeout(async () => {
        flushTimer = undefined;
        lastFlushAt = Date.now();
        try {
          await enqueueFlush();
        } catch (err) {
          logger.error(`Failed to flush events for execution ${executionId}: ${err.message}`);
        }
        if (batchesInFlight.length > 0 || publishedCount < createdCount) {
          scheduleFlush(retryDelay);
          retryDelay = Math.min(retryDelay * 2, EVENT_BATCH_RETRY_MAX_MS);
        } else {
          retryDelay = EVENT_BATCH_RETRY_INITIAL_MS;
        }
      }, delay);
    };

    const cleanup = () => {
      ended = true;
      if (flushTimer !== undefined) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }
    };

    // Queued behind every flush already started, so it resolves once all the events have landed.
    // A failed flush leaves its batch to the next one, and the last flush has none: it makes its
    // own attempts. A retried batch is the same document under the same ID, so a write that did
    // land, with only its acknowledgement lost, is not stored twice.
    const finalFlush = async (): Promise<void> => {
      for (let attempt = 1; attempt < FINAL_FLUSH_MAX_ATTEMPTS; attempt++) {
        try {
          return await enqueueFlush();
        } catch (err) {
          logger.warn(
            `Failed to flush the last events of execution ${executionId}, retrying (attempt ${attempt} of ${FINAL_FLUSH_MAX_ATTEMPTS}): ${err.message}`
          );
          await new Promise((resume) => setTimeout(resume, FINAL_FLUSH_RETRY_DELAY_MS));
        }
      }
      return enqueueFlush();
    };

    events$.subscribe({
      next: (event) => {
        if (isRoundCompleteEvent(event)) {
          ({ response } = event.data.round);
        }
        pendingEvents.push(event);
        scheduleFlush();
      },
      error: (err) => {
        cleanup();
        // The batch holding the terminal timeline event must land before the failure is recorded,
        // otherwise no follower could ever see it.
        finalFlush()
          .catch((flushErr) => {
            logger.error(
              `Failed to flush events for execution ${executionId} after error: ${flushErr.message}`
            );
          })
          .finally(() => reject(err));
      },
      complete: () => {
        cleanup();
        finalFlush().then(() => resolve({ batchCount: createdCount, response }), reject);
      },
    });
  });
};

const conversationNeedsTitle = (conversation: { title?: string }): boolean =>
  !conversation.title || conversation.title === DEFAULT_CONVERSATION_TITLE;

const stripResumeExecution = (event: ChatEvent): ChatEvent => {
  if (!isRoundCompleteEvent(event) || !event.data.resume_execution) {
    return event;
  }
  const { resume_execution: _resumeExecution, ...data } = event.data;
  return { ...event, data };
};

const buildPersistenceEvents = ({
  conversation,
  conversationClient,
  title$,
  agentEvents$,
  nextInput,
  author,
  releaseExecutionId,
  onPersisted,
}: {
  conversation: ConversationWithOperation;
  conversationClient: ConversationClient;
  title$: Observable<string>;
  agentEvents$: Observable<ChatEvent>;
  nextInput: ConverseInput;
  author?: ConversationRoundAuthor;
  releaseExecutionId: string;
  onPersisted: OnExecutionPersisted;
}): Observable<ChatEvent> => {
  const roundCompletedEvents$ = agentEvents$.pipe(filter(isRoundCompleteEvent));

  const isResume = isPendingResumeConversation(conversation);
  const useTwoPhase = !isResume;

  if (useTwoPhase) {
    const roundStartedEvents$ = agentEvents$.pipe(filter(isRoundStartedEvent));
    const endTitle$ = conversationNeedsTitle(conversation) ? title$ : undefined;

    return roundStartedEvents$.pipe(
      concatMap((startEvent) =>
        appendRoundTerminated$({
          conversation,
          conversationClient,
          roundCompletedEvents$: roundCompletedEvents$.pipe(
            filter((event) => event.data.round.id === startEvent.data.round_id),
            take(1)
          ),
          title$: endTitle$,
          releaseExecutionId,
          onPersisted,
        })
      )
    );
  }

  // A resume appends a new execution (append-only); the pause is never rewritten. This also covers
  // legacy (non events-native) documents: `fromEs` derives their timeline from rounds on read, so
  // the append writes the full projection and promotes the document to events-native.
  return appendResumeExecution$({
    conversation,
    conversationClient,
    roundCompletedEvents$,
    input: nextInput,
    author,
    title$: conversationNeedsTitle(conversation) ? title$ : undefined,
    releaseExecutionId,
    onPersisted,
  });
};

/**
 * Handles a standalone agent execution — no conversation resolution, no title generation,
 * no persistence events, and no metering/telemetry.
 */
const handleStandaloneExecution = async ({
  execution,
  deps,
  request,
  abortSignal,
  interactivity,
}: {
  execution: StandaloneAgentExecution;
  deps: AgentExecutionDeps;
  request: KibanaRequest;
  abortSignal: AbortSignal;
  interactivity: InteractivityConfig;
}): Promise<Observable<ChatEvent>> => {
  const agentId = execution.agentId;
  const { logger, runAgent } = deps;
  const {
    connectorId,
    inferenceFeatureId,
    telemetryMetadata,
    maxContentLength,
    reasoningLevel,
    projectRouting,
    structuredOutput,
    outputSchema,
    workflowExecutionId,
  } = execution.agentParams;

  // See the matching comment in handleConversationExecution: captured once, ahead of the first
  // model call, so every EIS call in this execution reports the same trace id. A standalone
  // sub-agent has a parent execution, so its EIS calls don't carry the workflow run.
  const roundTelemetryMetadata = buildExecutionTelemetryMetadata({
    parentExecutionId: execution.parentExecutionId,
    telemetryMetadata,
    traceId: getCurrentTraceId(),
    workflowExecutionId,
  });

  const { defaultModel } = await resolveServices({
    agentId,
    connectorId,
    inferenceFeatureId,
    telemetryMetadata: roundTelemetryMetadata,
    runAs: execution.runAs?.serviceAccountId,
    request,
    ...deps,
  });

  const agentEvents$ = executeAgent$({
    agentId,
    executionId: execution.executionId,
    request,
    nextInput: execution.agentParams.nextInput,
    structuredOutput,
    outputSchema,
    // Only a bound run swaps credentials; an unbound run's request already is the owner.
    ...(execution.runAs ? { owner: execution.owner, runAs: execution.runAs } : {}),
    abortSignal,
    conversation: undefined,
    defaultModel,
    telemetryMetadata: roundTelemetryMetadata,
    maxContentLength,
    reasoningLevel,
    runAgent,
    projectRouting,
    executionMode: AgentExecutionMode.standalone,
    interactivity,
    workflowExecutionId,
    rootExecutionId: execution.rootExecutionId,
    parentExecutionId: execution.parentExecutionId,
  });

  return agentEvents$.pipe(
    filter((event) => !isRoundStartedEvent(event) && !isRoundInterruptedEvent(event)),
    handleCancellation(abortSignal),
    catchError((err) => {
      logger.error(`Error executing standalone agent: ${err.stack ?? err.message}`);
      return throwError(() => {
        if (isAgentBuilderError(err)) {
          return err;
        }
        return createInternalError(`Error executing standalone agent: ${err.message}`, {
          statusCode: 500,
        });
      });
    })
  );
};

const toConversationAccess = ({
  storeConversation,
  conversationOperation,
}: {
  storeConversation: boolean;
  conversationOperation: ConversationOperation;
}): ExecutionConversationAccess => {
  if (storeConversation) {
    return 'readWrite';
  }
  return conversationOperation === 'UPDATE' ? 'readOnly' : 'none';
};
