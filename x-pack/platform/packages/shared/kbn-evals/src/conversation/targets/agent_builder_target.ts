/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { v4 as uuidv4 } from 'uuid';
import { CONVERSATION_TITLE_MAX_LENGTH } from '@kbn/agent-builder-common';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  isExecutionAlreadyExistsError,
  type AgentBuilderClient,
  type AgentBuilderExecutionsClient,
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
  client: AgentBuilderClient & AgentBuilderExecutionsClient;
  agentId: string;
  log?: ToolingLog;
  /** Where turns run. When omitted, Agent Builder decides; long turns run in the background. */
  executionMode?: 'local' | 'task_manager';
  /** How many reconnects in a row may fail to make progress before a turn is given up. Defaults to 5. */
  maxReconnects?: number;
  /** Wait before each reconnect. Defaults to 1 second. */
  reconnectDelayMs?: number;
  /** Generates execution ids; override in tests. */
  createExecutionId?: () => string;
}

interface StoredRound {
  id?: string;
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
// A proxy can return these after Kibana has started the turn, so they don't prove it didn't start.
const AMBIGUOUS_START_STATUSES = new Set([502, 503, 504]);
const REQUEST_ABORTED_CODE = 'requestAborted';
// The follower's answer for an execution that doesn't exist yet; it repeats the same.
const EXECUTION_NOT_FOUND = /Execution \S+ not found/;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

// Agent Builder rejects longer titles, and an example id alone can exceed the limit, so only
// the example id is shortened.
const toConversationTitle = ({ runKey, conversationId }: StartConversationParams): string => {
  const suffix = ` / ${conversationId} / rep ${runKey.repetition}`;
  const prefix = `eval ${runKey.example_id}`;
  return `${prefix.slice(0, CONVERSATION_TITLE_MAX_LENGTH - suffix.length)}${suffix}`;
};

const toTraceIds = (traceId: StoredRound['trace_id']): string[] =>
  (Array.isArray(traceId) ? traceId : traceId ? [traceId] : []).filter(Boolean);

const toNewSteps = (
  steps: Array<Record<string, unknown>>,
  earlierSteps: Array<Record<string, unknown>>
) =>
  steps.filter(
    (step, index) => index >= earlierSteps.length || !isEqual(step, earlierSteps[index])
  );

const subtractUsage = (total?: number, earlier?: number): number | undefined =>
  total === undefined ? undefined : Math.max(0, total - (earlier ?? 0));

/**
 * What a turn added to a round. A turn that answers a prompt resumes the round that asked,
 * and Agent Builder merges both into it, so only what changed since the earlier result is
 * this turn's: new steps, and earlier steps it completed in place, such as the results of a
 * confirmed tool call or the answers to a question.
 */
const toTurnContent = (
  round: StoredRound | undefined,
  earlier: StoredRound | undefined
): Omit<ConversationTurnResult, 'status'> => {
  if (!round) return { steps: [], traceIds: [], prompts: [] };
  const usage = round.model_usage;
  const earlierUsage = earlier?.model_usage;
  return {
    reply: round.response?.message,
    steps: toNewSteps(round.steps ?? [], earlier?.steps ?? []),
    // Each execution appends its trace, which is the earlier one's again when both share a trace.
    traceIds: toTraceIds(round.trace_id).slice(toTraceIds(earlier?.trace_id).length),
    prompts: round.status === 'awaiting_prompt' ? (round.pending_prompts ?? []) : [],
    ...(usage
      ? {
          usage: {
            inputTokens: subtractUsage(usage.input_tokens, earlierUsage?.input_tokens),
            outputTokens: subtractUsage(usage.output_tokens, earlierUsage?.output_tokens),
            cachedInputTokens: subtractUsage(
              usage.cached_input_tokens,
              earlierUsage?.cached_input_tokens
            ),
          },
        }
      : {}),
  };
};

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
  const isClosedCleanly = ({ terminal, dropped }: AgentBuilderExecutionStream) =>
    terminal !== undefined && !dropped;

  const isSameError = (a: AgentBuilderExecutionStream, b: AgentBuilderExecutionStream) =>
    a.error?.code === b.error?.code && a.error?.message === b.error?.message;

  const isCheckableError = (stream: AgentBuilderExecutionStream) =>
    stream.terminal === 'error' &&
    isClosedCleanly(stream) &&
    !EXECUTION_NOT_FOUND.test(stream.error?.message ?? '');

  /**
   * Follows until the turn's outcome is stored. A stream closes cleanly once it is, except
   * that an `error` frame also reports the follower's own failures. A failed turn's error is
   * stored and replays the same, so an error counts once a second read repeats it; an
   * execution that isn't found never counts, since it may still appear. The budget counts
   * reconnects in a row that add nothing, so a long turn can drop often; the read that
   * confirms an error is a check, not a reconnect, and may run once past it.
   */
  const followUntilStored = async (
    executionId: string,
    initial: AgentBuilderExecutionStream,
    signal: AbortSignal
  ): Promise<{ stream: AgentBuilderExecutionStream; stored: boolean }> => {
    let stream = initial;
    let errorConfirmed = false;
    let checkedPastBudget = false;
    let eventsSeen = 0;
    let fruitless = 0;
    const isStored = () =>
      isClosedCleanly(stream) && (stream.terminal !== 'error' || errorConfirmed);
    const canFollow = () => {
      if (fruitless < maxReconnects) return true;
      if (checkedPastBudget || !isCheckableError(stream)) return false;
      checkedPastBudget = true;
      return true;
    };
    while (!isStored() && canFollow()) {
      await sleep(reconnectDelayMs, signal);
      signal.throwIfAborted();
      log?.debug(`[agentBuilderTarget] Following execution ${executionId}`);
      try {
        const followed = await client.followExecution({ executionId, signal });
        errorConfirmed =
          isCheckableError(followed) && isCheckableError(stream) && isSameError(followed, stream);
        fruitless = followed.eventCount > eventsSeen ? 0 : fruitless + 1;
        eventsSeen = Math.max(eventsSeen, followed.eventCount);
        stream = {
          ...followed,
          conversationId: followed.conversationId ?? stream.conversationId,
        };
      } catch (error) {
        if (signal.aborted) throw error;
        fruitless += 1;
        log?.warning(
          `[agentBuilderTarget] Following execution ${executionId} failed: ${getErrorMessage(error)}`
        );
      }
    }
    return { stream, stored: isStored() };
  };

  const abort = (executionId: string) =>
    client.abortExecution(executionId).catch((abortError) => {
      log?.warning(
        `[agentBuilderTarget] Aborting execution ${executionId} failed: ${getErrorMessage(
          abortError
        )}`
      );
    });

  const readRound = async (
    conversationId: string | undefined
  ): Promise<StoredRound | undefined> => {
    if (!conversationId) return undefined;
    const conversation = await client.getConversation<StoredConversation>(conversationId);
    return conversation.rounds?.at(-1);
  };

  const startConversation = async ({
    runKey,
    conversationId,
  }: StartConversationParams): Promise<ConversationSession> => {
    const { id } = await client.createConversation({
      agentId,
      title: toConversationTitle({ runKey, conversationId }),
    });
    let targetConversationId = id;
    // The last round a turn of this conversation reported.
    let reportedRound: StoredRound | undefined;

    // The conversation's last round is an earlier turn's unless this turn created it, or
    // resumed it by answering its prompt. `found` is false when this turn's round can't be read.
    const readTurnContent = async (resumesPrompt: boolean) => {
      const round = await readRound(targetConversationId).catch(() => undefined);
      const isReported = round?.id !== undefined && round.id === reportedRound?.id;
      if (!round || (isReported && !resumesPrompt)) {
        return { found: false, content: toTurnContent(undefined, undefined) };
      }
      const earlier = isReported ? reportedRound : undefined;
      reportedRound = round;
      return { found: true, content: toTurnContent(round, earlier) };
    };

    const sendTurn = async ({
      message,
      promptResponses,
      signal,
    }: ConversationTurnRequest): Promise<ConversationTurnResult> => {
      const executionId = createExecutionId();
      const resumesPrompt = promptResponses !== undefined;
      let stream: AgentBuilderExecutionStream = { eventCount: 0 };
      let stored = false;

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
          // Most HTTP errors mean the turn didn't start. A dropped connection, a repeated
          // request or a gateway error may come after it started, so follow it instead of
          // sending it again.
          if (
            status !== undefined &&
            !isExecutionAlreadyExistsError(error) &&
            !AMBIGUOUS_START_STATUSES.has(status)
          ) {
            return {
              ...toTurnContent(undefined, undefined),
              status: 'failed',
              error: getErrorMessage(error),
            };
          }
          log?.warning(
            `[agentBuilderTarget] Starting execution ${executionId} failed (${getErrorMessage(
              error
            )}); following the original turn`
          );
        }

        ({ stream, stored } = await followUntilStored(executionId, stream, signal));
      } catch (error) {
        if (!signal.aborted) throw error;
        log?.warning(`[agentBuilderTarget] Turn ${executionId} passed its deadline; aborting`);
        await abort(executionId);
        return {
          ...(await readTurnContent(resumesPrompt)).content,
          status: 'aborted',
          error: 'The turn passed its deadline',
        };
      }

      targetConversationId = stream.conversationId ?? targetConversationId;

      if (!stored) {
        await abort(executionId);
        const lastError = stream.error ? ` (last error: ${stream.error.message})` : '';
        return {
          ...(await readTurnContent(resumesPrompt)).content,
          status: 'failed',
          error: `Lost the connection to execution ${executionId} after ${maxReconnects} reconnects without progress${lastError}`,
        };
      }
      const { found, content } = await readTurnContent(resumesPrompt);
      if (stream.terminal === 'error') {
        return stream.error?.code === REQUEST_ABORTED_CODE
          ? { ...content, status: 'aborted', error: 'The turn was interrupted' }
          : {
              ...content,
              status: 'failed',
              error: stream.error?.message ?? 'Agent Builder reported an error',
            };
      }
      if (!found) {
        return {
          ...content,
          status: 'failed',
          error: `Execution ${executionId} finished but its stored round could not be read`,
        };
      }
      return { ...content, status: 'completed' };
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
