/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v4 as uuidv4 } from 'uuid';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  isExecutionAlreadyExistsError,
  type AgentBuilderClient,
  type AgentBuilderExecutionStream,
} from '../../utils/agent_builder_client';
import type {
  AgentPrompt,
  ConversationSession,
  ConversationTarget,
  ConversationTurnRequest,
  ConversationTurnResult,
  StartConversationParams,
} from './types';

export interface AgentBuilderTargetOptions {
  client: AgentBuilderClient;
  agentId: string;
  log?: ToolingLog;
  /** Where turns run. When omitted, Agent Builder decides; long turns run in the background. */
  executionMode?: 'local' | 'task_manager';
  /** How many times to reconnect to a turn whose stream dropped. Defaults to 5. */
  maxReconnects?: number;
  /** Wait before each reconnect. Defaults to 1 second. */
  reconnectDelayMs?: number;
  /** Generates execution ids; override in tests. */
  createExecutionId?: () => string;
}

interface StoredRound {
  status?: string;
  steps?: Array<Record<string, unknown>>;
  response?: { message?: string };
  trace_id?: string | string[];
  pending_prompts?: AgentPrompt[];
  model_usage?: { input_tokens?: number; output_tokens?: number; cached_input_tokens?: number };
}

interface StoredConversation {
  rounds?: StoredRound[];
}

const DEFAULT_MAX_RECONNECTS = 5;
const DEFAULT_RECONNECT_DELAY_MS = 1000;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const toTraceIds = (traceId: StoredRound['trace_id']): string[] =>
  (Array.isArray(traceId) ? traceId : traceId ? [traceId] : []).filter(Boolean);

/**
 * Runs conversations against an Agent Builder agent, one `converse/async` call per turn.
 *
 * Each turn gets its own execution id and is never sent twice. A dropped connection is
 * followed through the executions API, a repeated request that Agent Builder rejects as
 * already existing follows the original turn, and a turn that passes its deadline is
 * aborted. The reply, steps, usage and trace ids are read from the stored round.
 */
export const agentBuilderTarget = ({
  client,
  agentId,
  log,
  executionMode,
  maxReconnects = DEFAULT_MAX_RECONNECTS,
  reconnectDelayMs = DEFAULT_RECONNECT_DELAY_MS,
  createExecutionId = uuidv4,
}: AgentBuilderTargetOptions): ConversationTarget => {
  const followUntilTerminal = async (
    executionId: string,
    initial: AgentBuilderExecutionStream,
    signal: AbortSignal
  ): Promise<AgentBuilderExecutionStream> => {
    let stream = initial;
    for (let attempt = 1; !stream.terminal && attempt <= maxReconnects; attempt++) {
      await sleep(reconnectDelayMs, signal);
      signal.throwIfAborted();
      log?.debug(`[agentBuilderTarget] Following execution ${executionId} (attempt ${attempt})`);
      try {
        const followed = await client.followExecution({
          executionId,
          since: stream.eventCount,
          signal,
        });
        stream = {
          ...followed,
          conversationId: followed.conversationId ?? stream.conversationId,
        };
      } catch (error) {
        if (signal.aborted) throw error;
        log?.warning(
          `[agentBuilderTarget] Following execution ${executionId} failed: ${getErrorMessage(error)}`
        );
      }
    }
    return stream;
  };

  const readRound = async (
    conversationId: string | undefined
  ): Promise<StoredRound | undefined> => {
    if (!conversationId) return undefined;
    const conversation = await client.getConversation<StoredConversation>(conversationId);
    return conversation.rounds?.at(-1);
  };

  const toResult = (
    round: StoredRound | undefined,
    overrides: Partial<ConversationTurnResult> & Pick<ConversationTurnResult, 'status'>
  ): ConversationTurnResult => ({
    reply: round?.response?.message,
    steps: round?.steps ?? [],
    traceIds: toTraceIds(round?.trace_id),
    prompts: round?.status === 'awaiting_prompt' ? (round.pending_prompts ?? []) : [],
    ...(round?.model_usage
      ? {
          usage: {
            inputTokens: round.model_usage.input_tokens,
            outputTokens: round.model_usage.output_tokens,
            cachedInputTokens: round.model_usage.cached_input_tokens,
          },
        }
      : {}),
    ...overrides,
  });

  const startConversation = async ({
    runKey,
    conversationId,
  }: StartConversationParams): Promise<ConversationSession> => {
    const { id } = await client.createConversation({
      agentId,
      title: `eval ${runKey.example_id} / ${conversationId} / rep ${runKey.repetition}`,
    });
    let targetConversationId = id;

    const sendTurn = async ({
      message,
      promptResponses,
      signal,
    }: ConversationTurnRequest): Promise<ConversationTurnResult> => {
      const executionId = createExecutionId();
      let stream: AgentBuilderExecutionStream = { eventCount: 0 };

      try {
        try {
          stream = await client.startTurn({
            agentId,
            conversationId: targetConversationId,
            input: message,
            promptResponses,
            executionId,
            executionMode,
            signal,
          });
        } catch (error) {
          if (signal.aborted) throw error;
          const { status } = error as { status?: number };
          // An HTTP error other than "already exists" means the turn didn't start. Anything
          // else, such as a dropped connection, may have started it, so follow it instead
          // of sending it again.
          if (status !== undefined && !isExecutionAlreadyExistsError(error)) {
            return toResult(undefined, { status: 'failed', error: getErrorMessage(error) });
          }
          log?.warning(
            `[agentBuilderTarget] Starting execution ${executionId} failed (${getErrorMessage(
              error
            )}); following the original turn`
          );
        }

        stream = await followUntilTerminal(executionId, stream, signal);
      } catch (error) {
        if (!signal.aborted) throw error;
        log?.warning(`[agentBuilderTarget] Turn ${executionId} passed its deadline; aborting`);
        await client.abortExecution(executionId).catch((abortError) => {
          log?.warning(
            `[agentBuilderTarget] Aborting execution ${executionId} failed: ${getErrorMessage(
              abortError
            )}`
          );
        });
        const round = await readRound(targetConversationId).catch(() => undefined);
        return toResult(round, { status: 'aborted', error: 'The turn passed its deadline' });
      }

      targetConversationId = stream.conversationId ?? targetConversationId;
      const round = await readRound(targetConversationId);

      if (!stream.terminal) {
        return toResult(round, {
          status: 'failed',
          error: `Lost the connection to execution ${executionId} after ${maxReconnects} reconnects`,
        });
      }
      if (stream.terminal === 'error') {
        return toResult(round, {
          status: 'failed',
          error: stream.error?.message ?? 'Agent Builder reported an error',
        });
      }
      if (stream.terminal === 'round_interrupted') {
        return toResult(round, { status: 'aborted', error: 'The turn was interrupted' });
      }
      return toResult(round, { status: 'completed' });
    };

    return {
      get targetConversationId() {
        return targetConversationId;
      },
      sendTurn,
    };
  };

  return { name: `agent-builder:${agentId}`, mode: 'live', startConversation };
};
