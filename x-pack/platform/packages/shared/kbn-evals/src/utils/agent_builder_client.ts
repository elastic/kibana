/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import type { ChatCompletionTokenCount } from '@kbn/inference-common';
import pRetry from 'p-retry';
import { readServerSentEvents } from '../conversation/sse';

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

const RETRIES = 2;
const MIN_TIMEOUT_MS = 2000;

/** The event that ended an Agent Builder turn. */
export type AgentBuilderTurnTerminal = 'round_complete' | 'round_interrupted' | 'error';

export interface AgentBuilderExecutionStream {
  /** The event that ended the turn; absent when the stream ended without one, such as a dropped connection. */
  terminal?: AgentBuilderTurnTerminal;
  error?: { code?: string; message: string };
  conversationId?: string;
  /** Events read so far, so a follow can resume where the stream stopped. */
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
  /** Number of events already read; they are skipped. */
  since?: number;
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
  /**
   * Starts a turn through `converse/async` under a client-generated execution id and reads
   * its events until the stream ends. Never retried, so a turn is not started twice; follow
   * the execution to recover from a dropped connection.
   */
  startTurn(params: AgentBuilderStartTurnParams): Promise<AgentBuilderExecutionStream>;
  /** Reconnects to a running or finished turn and reads its events until the stream ends. */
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

const TERMINAL_EVENTS = new Set<string>(['round_complete', 'round_interrupted', 'error']);
const CONVERSATION_ID_EVENTS = new Set<string>(['conversation_id_set', 'conversation_created']);

/**
 * Reads an execution's events until the stream ends. A read error after the request
 * succeeded is a dropped connection, reported by the missing `terminal`.
 */
const consumeExecutionStream = async (
  stream: AsyncIterable<Uint8Array | string>,
  { since = 0, signal }: { since?: number; signal?: AbortSignal }
): Promise<AgentBuilderExecutionStream> => {
  const result: AgentBuilderExecutionStream = { eventCount: since };
  try {
    for await (const { event, data } of readServerSentEvents(stream)) {
      result.eventCount += 1;
      const payload =
        typeof data === 'object' && data !== null && 'data' in data
          ? (data as { data: unknown }).data
          : data;
      if (CONVERSATION_ID_EVENTS.has(event)) {
        result.conversationId =
          readStringField(payload, 'conversation_id') ?? result.conversationId;
      }
      if (TERMINAL_EVENTS.has(event)) {
        result.terminal = event as AgentBuilderTurnTerminal;
        if (event === 'error') {
          const error = (data as { error?: { code?: string; message?: string } })?.error;
          result.error = { code: error?.code, message: error?.message ?? 'Agent Builder error' };
        }
      }
    }
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
  }
  return result;
};

export function createAgentBuilderClient({
  fetch,
  log,
  connectorId,
}: {
  fetch: HttpHandler;
  log: ToolingLog;
  connectorId: string;
}): AgentBuilderClient {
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
        }),
      });

      const { model_usage } = response;
      return {
        message: response.response?.message ?? '',
        steps: response.steps ?? [],
        structuredOutput: response.response?.structured_output,
        conversationId: response.conversation_id,
        traceId: Array.isArray(response.trace_id) ? response.trace_id.at(-1) : response.trace_id,
        prompts: response.response?.prompts ?? [],
        tokensUsed: model_usage
          ? {
              prompt: model_usage.input_tokens,
              completion: model_usage.output_tokens,
              total: model_usage.input_tokens + model_usage.output_tokens,
              cached: model_usage.cached_input_tokens,
            }
          : undefined,
      };
    };

    return retryOnFail(`converse(${agentId})`, call);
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
    const stream = await fetch<AsyncIterable<Uint8Array>>('/api/agent_builder/converse/async', {
      method: 'POST',
      version: '2023-10-31',
      rawResponse: true,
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

  const followExecution = async ({
    executionId,
    since = 0,
    signal,
  }: AgentBuilderFollowParams): Promise<AgentBuilderExecutionStream> => {
    const stream = await fetch<AsyncIterable<Uint8Array>>(
      `/internal/agent_builder/executions/${encodeURIComponent(executionId)}/follow`,
      { method: 'GET', query: { since }, rawResponse: true, signal }
    );
    return consumeExecutionStream(stream, { since, signal });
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
