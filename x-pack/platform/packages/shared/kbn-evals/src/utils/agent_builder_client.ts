/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpFetchOptions, HttpHandler, HttpResponse } from '@kbn/core/public';
import type { ServerSentEvent } from '@kbn/sse-utils';
import { ServerSentEventError } from '@kbn/sse-utils';
import { httpResponseIntoObservable } from '@kbn/sse-utils-client';
import { lastValueFrom, of, tap } from 'rxjs';
import type { ChatCompletionReasoningEffort } from '@kbn/inference-common';
import type { ToolingLog } from '@kbn/tooling-log';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import pRetry from 'p-retry';

export interface ConverseStep {
  type?: string;
  tool_id?: string;
  tool_call_id?: string;
  params?: Record<string, unknown>;
  results?: unknown[];
  // Additional Agent Builder step fields are passed through opaquely so the
  // trace-based evaluators / ES|QL extractor can introspect them without us
  // having to model the full Agent Builder step union here.
  [k: string]: unknown;
}

export interface AgentBuilderConverseParams {
  /** Agent Builder agent id to invoke. */
  agentId: string;
  /**
   * The user message sent to the agent. Required when {@link promptResponses}
   * is not provided; ignored when answering pending prompts.
   */
  input?: string;
  /** Continue an existing conversation. */
  conversationId?: string;
  /**
   * Answers to prompts the agent is currently awaiting (e.g. `ask_user_question`),
   * keyed by prompt id. When provided the request answers those pending prompts
   * instead of sending a new free-text message via {@link input}.
   */
  promptResponses?: Record<string, unknown>;
  /** Attachments sent with this turn, e.g. a by-value dashboard the agent should act on. */
  attachments?: AgentBuilderConverseAttachment[];
  /** Reasoning effort for this turn.*/
  reasoningLevel?: ChatCompletionReasoningEffort;
}

export interface AgentBuilderConverseAttachment {
  type: string;
  data: Record<string, unknown>;
  /** Attachment id; lets the caller find the attachment on the conversation afterwards. */
  id?: string;
}

export interface AgentBuilderClientResponse {
  /** The agent's final assistant message text. */
  message: string;
  /** Per-round trace of tool calls / results. */
  steps: ConverseStep[];
  /** Populated only when the agent ran with a schema; otherwise undefined on the public converse API. */
  structuredOutput?: unknown;
  conversationId?: string;
  traceId?: string;
  /**
   * Structured prompts the agent asked the user to answer (e.g. `ask_user_question`
   * or `confirmation`). Empty when the agent did not ask any prompts.
   */
  prompts: unknown[];
  /** Token counts for this round, summed across all LLM calls. */
  tokensUsed?: ChatCompletionTokenCount;
}

export interface CreateAgentBuilderConversationParams {
  agentId: string;
  title: string;
}

interface RoundModelUsage {
  input_tokens: number;
  output_tokens: number;
  cached_input_tokens?: number;
}

interface AgentBuilderConverseApiResponse {
  conversation_id?: string;
  /** An array when a prompt response resumed the round: one trace per execution, in order. */
  trace_id?: string | string[];
  steps?: ConverseStep[];
  model_usage?: RoundModelUsage;
  response?: { message?: string; structured_output?: unknown; prompts?: unknown[] };
}

interface PersistedRound {
  input?: { message?: string };
  status?: string;
  steps?: ConverseStep[];
  trace_id?: string | string[];
  model_usage?: RoundModelUsage;
  pending_prompts?: unknown[];
  response?: { message?: string; structured_output?: unknown };
  /** Set when the round's execution failed or was aborted; its `response.message` is empty. */
  interruption?: unknown;
}

interface PersistedConversation {
  rounds?: PersistedRound[];
  /** The run lock, set while an execution holds the conversation. */
  active_execution?: unknown;
}

const RETRIES = 2;
const MIN_TIMEOUT_MS = 2000;
const BUSY_POLL_INTERVAL_MS = 5000;
const BUSY_WAIT_TIMEOUT_MS = 15 * 60_000;

const toTokensUsed = (usage?: RoundModelUsage): ChatCompletionTokenCount | undefined =>
  usage
    ? {
        prompt: usage.input_tokens,
        completion: usage.output_tokens,
        total: usage.input_tokens + usage.output_tokens,
        cached: usage.cached_input_tokens,
      }
    : undefined;

const lastTraceId = (traceId?: string | string[]): string | undefined =>
  Array.isArray(traceId) ? traceId.at(-1) : traceId;

/**
 * A 409 `conversationBusy` on a follow-up turn means an earlier attempt of the same turn is
 * still running server-side (typically the client timed out waiting for it).
 */
const isConversationBusyError = (error: unknown): boolean => {
  const { status, message } = error as { status?: number; message?: string };
  return status === 409 && typeof message === 'string' && message.includes('conversationBusy');
};

/** The event that ended an Agent Builder turn. An interrupted turn ends with an `error`. */
export type AgentBuilderTurnTerminal = 'round_complete' | 'error';

export interface AgentBuilderExecutionStream {
  /** The event that ended the turn; absent when the stream ended without one, such as a dropped connection. */
  terminal?: AgentBuilderTurnTerminal;
  /**
   * The stream broke before Agent Builder closed it. A turn is only stored once its stream
   * closes cleanly, so a dropped stream needs following even when `terminal` arrived.
   */
  dropped?: boolean;
  error?: { code?: string; message: string };
  conversationId?: string;
  /** Events read in this stream. */
  eventCount: number;
}

export interface AgentBuilderStartTurnParams extends AgentBuilderConverseParams {
  /** Client-generated id of the turn. Agent Builder rejects a second turn with the same id. */
  executionId: string;
  /** Where the turn runs. When omitted, Agent Builder decides. */
  executionMode?: 'local' | 'task_manager';
  signal?: AbortSignal;
}

export interface AgentBuilderFollowParams {
  executionId: string;
  signal?: AbortSignal;
}

export interface AgentBuilderClient {
  createConversation(params: CreateAgentBuilderConversationParams): Promise<{ id: string }>;
  converse(params: AgentBuilderConverseParams): Promise<AgentBuilderClientResponse>;
  /**
   * Loads a persisted conversation by id. Useful for evaluators that need the
   * authoritative transcript (rounds, attachments) rather than a harness-
   * synthesized message list.
   */
  getConversation<T = unknown>(conversationId: string): Promise<T>;
}

/** Runs turns as Agent Builder executions, which conversation targets follow and abort. */
export interface AgentBuilderExecutionsClient {
  /**
   * Starts a turn through `converse/async` under a client-generated execution id and reads
   * its events until the stream ends. Never retried, so a turn is not started twice; follow
   * the execution to recover from a dropped connection.
   */
  startTurn(params: AgentBuilderStartTurnParams): Promise<AgentBuilderExecutionStream>;
  /**
   * Reconnects to a running or finished turn and reads all its events, from the first, until
   * the stream ends. Agent Builder ends it once the turn is stored.
   */
  followExecution(params: AgentBuilderFollowParams): Promise<AgentBuilderExecutionStream>;
  /** Stops a running turn and waits until the interruption is recorded on the conversation. */
  abortExecution(executionId: string): Promise<void>;
}

/** Matches Agent Builder's 400 for a repeated execution id. */
export const isExecutionAlreadyExistsError = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  const { status } = error as Error & { status?: number };
  return status === 400 && /Execution with id \S+ already exists/.test(error.message);
};

const readStringField = (value: unknown, field: string): string | undefined => {
  if (typeof value !== 'object' || value === null) return undefined;
  const fieldValue = (value as Record<string, unknown>)[field];
  return typeof fieldValue === 'string' ? fieldValue : undefined;
};

const CONVERSATION_ID_EVENTS = new Set<string>(['conversation_id_set', 'conversation_created']);

/**
 * Reads an execution's events until the stream ends. An `error` event ends the turn; any
 * other read error after the request succeeded is a dropped connection, reported as `dropped`.
 */
const consumeExecutionStream = async (
  response: HttpResponse,
  { signal }: { signal?: AbortSignal }
): Promise<AgentBuilderExecutionStream> => {
  const result: AgentBuilderExecutionStream = { eventCount: 0 };
  try {
    await lastValueFrom(
      of(response).pipe(
        httpResponseIntoObservable<ServerSentEvent>(),
        tap(({ type, data }) => {
          result.eventCount += 1;
          if (CONVERSATION_ID_EVENTS.has(type)) {
            result.conversationId =
              readStringField(data, 'conversation_id') ?? result.conversationId;
          }
          if (type === 'round_complete') {
            result.terminal = 'round_complete';
          }
        })
      ),
      { defaultValue: undefined }
    );
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    if (error instanceof ServerSentEventError) {
      result.eventCount += 1;
      result.terminal = 'error';
      result.error = { code: error.code, message: error.message };
    } else {
      result.dropped = true;
    }
  }
  return result;
};

export function createAgentBuilderClient({
  fetch,
  log,
  connectorId,
  reasoningLevel: defaultReasoningLevel,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  connectorId: string;
  reasoningLevel?: ChatCompletionReasoningEffort;
}): AgentBuilderClient & AgentBuilderExecutionsClient {
  const retryOnFail = <T>(operationName: string, fn: () => Promise<T>): Promise<T> =>
    pRetry(fn, {
      retries: RETRIES,
      minTimeout: MIN_TIMEOUT_MS,
      onFailedAttempt: (error) => {
        if (error.retriesLeft === 0) {
          log.error(
            `[AgentBuilderClient] ${operationName} failed after ${error.attemptNumber} attempts: ${error.message}`
          );
        } else {
          log.warning(
            `[AgentBuilderClient] ${operationName} failed on attempt ${error.attemptNumber}; retrying... (${error.message})`
          );
        }
      },
    });

  const converse = ({
    agentId,
    input,
    conversationId,
    promptResponses,
    attachments,
    reasoningLevel = defaultReasoningLevel,
  }: AgentBuilderConverseParams): Promise<AgentBuilderClientResponse> => {
    const call = async (): Promise<AgentBuilderClientResponse> => {
      const response = await fetch<AgentBuilderConverseApiResponse>('/api/agent_builder/converse', {
        method: 'POST',
        version: '2023-10-31',
        body: JSON.stringify({
          agent_id: agentId,
          connector_id: connectorId,
          // Answer pending prompts by id when provided; otherwise send the turn as
          // a normal user message.
          ...(promptResponses ? { prompts: promptResponses } : { input }),
          // Run the agent inline rather than via Task Manager (the server's auto-detect default).
          // Inline execution runs inside this HTTP request, so the eval worker's W3C `traceparent`
          // propagates and the agent's server-side gen_ai spans nest under the eval's trace — the
          // same id `getCurrentTraceId()` returns. That keeps trace-based metrics correlatable
          // against the default cluster with no `TRACING_ES_URL` (matching the inferenceClient path).
          _execution_mode: 'local',
          ...(conversationId ? { conversation_id: conversationId } : {}),
          ...(attachments ? { attachments } : {}),
          ...(reasoningLevel ? { reasoning_level: reasoningLevel } : {}),
        }),
      });

      return {
        message: response.response?.message ?? '',
        steps: response.steps ?? [],
        structuredOutput: response.response?.structured_output,
        conversationId: response.conversation_id,
        traceId: lastTraceId(response.trace_id),
        prompts: response.response?.prompts ?? [],
        tokensUsed: toTokensUsed(response.model_usage),
      };
    };

    // Re-sending the turn would add a duplicate round, so wait for the in-flight one instead.
    const callOrAwaitInFlightRound = async (): Promise<AgentBuilderClientResponse> => {
      try {
        return await call();
      } catch (error) {
        if (!conversationId || !isConversationBusyError(error)) {
          throw error;
        }
        log.warning(
          `[AgentBuilderClient] converse(${agentId}): conversation ${conversationId} is busy with an earlier attempt of this turn; waiting for it to finish`
        );
        return awaitInFlightRound({ conversationId, input, promptResponses });
      }
    };

    return retryOnFail(`converse(${agentId})`, callOrAwaitInFlightRound);
  };

  /**
   * Polls the conversation until its run lock is released, then returns the round that answers
   * this turn. A released lock with no completed round for the turn, or with an interrupted one,
   * means the earlier attempt died, so the error is a plain one and `retryOnFail` re-sends the
   * turn. A wait that reaches the deadline is not retried: another attempt would only queue
   * behind the same lock.
   */
  const awaitInFlightRound = async ({
    conversationId,
    input,
    promptResponses,
  }: {
    conversationId: string;
    input?: string;
    promptResponses?: Record<string, unknown>;
  }): Promise<AgentBuilderClientResponse> => {
    const deadline = Date.now() + BUSY_WAIT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, BUSY_POLL_INTERVAL_MS));
      const conversation = await getConversation<PersistedConversation>(conversationId);
      if (conversation.active_execution) {
        continue;
      }
      const rounds = conversation.rounds ?? [];
      // A prompt answer resumes the latest round; a message starts one that carries it as input.
      const round = promptResponses
        ? rounds.at(-1)
        : rounds.findLast((candidate) => candidate.input?.message === input);
      if (!round || round.status === 'in_progress' || round.interruption) {
        throw new Error(
          `Conversation ${conversationId} released its lock without completing a round for this turn`
        );
      }
      return {
        message: round.response?.message ?? '',
        steps: round.steps ?? [],
        structuredOutput: round.response?.structured_output,
        conversationId,
        traceId: lastTraceId(round.trace_id),
        prompts: round.pending_prompts ?? [],
        tokensUsed: toTokensUsed(round.model_usage),
      };
    }
    throw new pRetry.AbortError(
      new Error(
        `Conversation ${conversationId} was still busy after ${
          BUSY_WAIT_TIMEOUT_MS / 60_000
        } minutes`
      )
    );
  };

  const createConversation = ({
    agentId,
    title,
  }: CreateAgentBuilderConversationParams): Promise<{ id: string }> => {
    return retryOnFail(`createConversation(${agentId})`, () =>
      fetch<{ id: string }>('/api/agent_builder/conversations', {
        method: 'POST',
        version: '2023-10-31',
        body: JSON.stringify({
          agent_id: agentId,
          title,
          access_control: { access_mode: 'private' },
        }),
      })
    );
  };

  const getConversation = <T = unknown>(conversationId: string): Promise<T> => {
    return retryOnFail(`getConversation(${conversationId})`, async () => {
      return fetch<T>(`/api/agent_builder/conversations/${conversationId}`, {
        method: 'GET',
        version: '2023-10-31',
      });
    });
  };

  // Core's HttpHandler only streams with `asResponse`, handing back the body on the response.
  const fetchStream = async (path: string, options: HttpFetchOptions) => {
    const httpResponse = await fetch(path, { ...options, rawResponse: true, asResponse: true });
    if (!httpResponse.response?.body) {
      throw new Error(`${path} returned no response body`);
    }
    return httpResponse;
  };

  const startTurn = async ({
    agentId,
    input,
    conversationId,
    promptResponses,
    attachments,
    executionId,
    executionMode,
    signal,
  }: AgentBuilderStartTurnParams): Promise<AgentBuilderExecutionStream> => {
    const stream = await fetchStream('/api/agent_builder/converse/async', {
      method: 'POST',
      version: '2023-10-31',
      signal,
      body: JSON.stringify({
        agent_id: agentId,
        connector_id: connectorId,
        execution_id: executionId,
        ...(promptResponses ? { prompts: promptResponses } : { input }),
        ...(executionMode ? { _execution_mode: executionMode } : {}),
        ...(conversationId ? { conversation_id: conversationId } : {}),
        ...(attachments ? { attachments } : {}),
      }),
    });
    return consumeExecutionStream(stream, { signal });
  };

  // Replays from the first event: Agent Builder counts stored events, which merge text chunks,
  // so a count of received events can skip past the end of the turn.
  const followExecution = async ({
    executionId,
    signal,
  }: AgentBuilderFollowParams): Promise<AgentBuilderExecutionStream> => {
    const stream = await fetchStream(
      `/internal/agent_builder/executions/${encodeURIComponent(executionId)}/follow`,
      { method: 'GET', signal }
    );
    return consumeExecutionStream(stream, { signal });
  };

  const abortExecution = async (executionId: string): Promise<void> => {
    await fetch(`/internal/agent_builder/executions/${encodeURIComponent(executionId)}/abort`, {
      method: 'POST',
      query: { wait_for_terminal: true },
    });
  };

  return {
    createConversation,
    converse,
    getConversation,
    startTurn,
    followExecution,
    abortExecution,
  };
}
