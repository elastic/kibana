/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { ConversationRoundStep, ToolCallStep, ToolResult } from '@kbn/agent-builder-common';
import { ConversationRoundStatus, isConversationNotFoundError } from '@kbn/agent-builder-common';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import { toolCallsSchema, toolResultsSchema } from '../step_definitions/tool_calls_schema';

const MAX_ROUND_TEXT_LENGTH = 65_536;

/**
 * Shared Zod input schema for post-execution optimizer steps that inspect a completed
 * Nightshift investigation round (`wikiOptimize`, `memoryOptimize`, `decisionTreePrepare`,
 * `decisionTreeReinforce`).
 */
export const investigationRoundInputsSchema = {
  prompt: z
    .string()
    .max(MAX_ROUND_TEXT_LENGTH)
    .describe('The user message that started the round.'),
  response: z
    .string()
    .max(MAX_ROUND_TEXT_LENGTH)
    .describe("The assistant's final response for the round."),
  conversation_id: z.string().max(1024).optional().describe('Conversation the round belongs to.'),
  round_id: z
    .string()
    .max(1024)
    .optional()
    .describe(
      'Id or positional/semantic alias (e.g. "0", "-1", "1st", "first", "last", "investigation_start") of the completed round.'
    ),
  round_index: z
    .number()
    .int()
    .optional()
    .describe(
      'Zero-based sequence index of the round in the conversation (supports negative offsets such as -1 for latest).'
    ),
  tool_calls: toolCallsSchema.describe(
    'Investigator tool calls from this round. Shows the optimizer what the investigator queried.'
  ),
  tool_results: toolResultsSchema.describe(
    'Results of the investigator tool calls, keyed by tool_call_id. Shows the optimizer what each query returned.'
  ),
};

export type InvestigationTranscriptStep =
  | { kind: 'reasoning'; text: string }
  | {
      kind: 'tool';
      toolId: string;
      toolCallId?: string;
      params: Record<string, unknown>;
      /** Raw result array from the round or hook payload, when present. */
      results?: unknown[];
      /** Excerpt source: the tool's output text, or its error message. */
      resultText?: string;
      isError: boolean;
    };

export interface PersistedEarlierRound {
  id: string;
  startedAt: string;
  prompt: string;
  response: string;
  steps: InvestigationTranscriptStep[];
  rawSteps: ConversationRoundStep[];
  toolCalls: InvestigationToolCall[];
}

export interface LoadedInvestigationRound {
  /**
   * Where the transcript came from. `conversation_unreadable` carries no transcript: the caller
   * cannot read the conversation, so the round cannot be learned from at all.
   */
  source:
    | 'persisted_round'
    | 'hook_tool_calls'
    | 'tool_call_params_only'
    | 'conversation_unreadable';
  roundId?: string;
  /** Zero-based position of the round in `conversation.rounds` when resolved from a conversation. */
  roundIndex?: number;
  /** Total number of rounds in `conversation.rounds` when resolved from a conversation. */
  roundCount?: number;
  /** Earlier completed rounds before `roundIndex`, in chronological order, when `roundIndex > 0`. */
  earlierRounds?: PersistedEarlierRound[];
  /** The request and final answer of the round before this one, which a follow-up message refers to. */
  previousUserMessage?: string;
  previousAssistantMessage?: string;
  traceId?: string;
  startedAt?: string;
  /** Status of the stored round, when loaded from a conversation. */
  status?: ConversationRoundStatus;
  /** Interleaved reasoning and tool-call steps normalized from the round or hook fallback. */
  steps: InvestigationTranscriptStep[];
  /** Raw `ConversationRound.steps` when loaded from Saved Objects, otherwise synthesized tool steps. */
  rawSteps?: ConversationRoundStep[];
  /** Merged tool calls + results suitable for legacy callers or `toToolCallSteps`. */
  toolCalls: InvestigationToolCall[];
}

export interface ResolvedConversationRound<TRound extends { id: string }> {
  round: TRound;
  /** Canonical 0-based sequence index (`0 .. roundCount - 1`). */
  roundIndex: number;
  /** Total number of rounds in the conversation. */
  roundCount: number;
}

const SEMANTIC_ROUND_ALIASES: Record<string, number> = {
  first: 0,
  investigation_start: 0,
  initial: 0,
  last: -1,
  latest: -1,
};

/**
 * Parses a positional or semantic round alias into a 0-based (or negative from-end) array index.
 * Supports:
 * - Semantic names (`"first"`, `"investigation_start"`, `"initial"` -> `0`; `"last"`, `"latest"` -> `-1`)
 * - 1-based ordinals (`"1st"`, `"2nd"`, `"3rd"`, `"4th"` -> `0`, `1`, `2`, `3`)
 * - Signed 0-based integer strings (`"0"`, `"1"`, `"-1"`, `"-2"`)
 */
export const parseRoundAliasIndex = (alias: string | undefined): number | undefined => {
  if (!alias) {
    return undefined;
  }
  const normalized = alias.trim().toLowerCase();
  if (normalized in SEMANTIC_ROUND_ALIASES) {
    return SEMANTIC_ROUND_ALIASES[normalized];
  }
  const ordinalMatch = /^([1-9]\d*)(?:st|nd|rd|th)$/.exec(normalized);
  if (ordinalMatch) {
    return Number(ordinalMatch[1]) - 1;
  }
  if (/^-?\d+$/.test(normalized)) {
    return Number(normalized);
  }
  return undefined;
};

/**
 * Resolves a round from an ordered `conversation.rounds` array by exact UUID `roundId`,
 * explicit `roundIndex` (`0` = first, `-1` = latest), or positional/semantic `roundId` alias
 * (`"first"`, `"1st"`, `"last"`, `"latest"`, `"investigation_start"`, `"0"`, `"-1"`).
 */
export const resolveConversationRound = <TRound extends { id: string }>(
  rounds: readonly TRound[],
  selector: { roundId?: string; roundIndex?: number }
): ResolvedConversationRound<TRound> | undefined => {
  const roundCount = rounds.length;
  if (roundCount === 0) {
    return undefined;
  }

  const resolveAtIndex = (rawIndex: number): ResolvedConversationRound<TRound> | undefined => {
    if (!Number.isInteger(rawIndex)) {
      return undefined;
    }
    const normalizedIndex = rawIndex < 0 ? roundCount + rawIndex : rawIndex;
    if (normalizedIndex < 0 || normalizedIndex >= roundCount) {
      return undefined;
    }
    return {
      round: rounds[normalizedIndex],
      roundIndex: normalizedIndex,
      roundCount,
    };
  };

  if (selector.roundIndex !== undefined) {
    return resolveAtIndex(selector.roundIndex);
  }

  if (selector.roundId) {
    const exactIndex = rounds.findIndex(({ id }) => id === selector.roundId);
    if (exactIndex !== -1) {
      return {
        round: rounds[exactIndex],
        roundIndex: exactIndex,
        roundCount,
      };
    }
    const aliasIndex = parseRoundAliasIndex(selector.roundId);
    if (aliasIndex !== undefined) {
      return resolveAtIndex(aliasIndex);
    }
  }

  return undefined;
};

/**
 * Slices an ordered `conversation.rounds` array using standard `Array.prototype.slice(start, end)`
 * semantics (including negative offsets like `(0, -1)` or `(-1)`) while attaching each round's
 * canonical 0-based `roundIndex` and `roundCount`.
 */
export const sliceConversationRounds = <TRound extends { id: string }>(
  rounds: readonly TRound[],
  start?: number,
  end?: number
): Array<ResolvedConversationRound<TRound>> =>
  rounds
    .map((round, roundIndex) => ({
      round,
      roundIndex,
      roundCount: rounds.length,
    }))
    .slice(start, end);

export interface RawRoundResult {
  type?: string;
  data?: unknown;
}

export interface RawRoundStep {
  type?: string;
  reasoning?: string;
  tool_id?: string;
  tool_call_id?: string;
  params?: Record<string, unknown>;
  results?: RawRoundResult[];
}

/** Attaches each call's results, matched on `tool_call_id`, so the optimizer sees what it returned. */
export const withToolResults = (
  toolCalls: readonly InvestigationToolCall[],
  toolResults: ReadonlyArray<{ tool_call_id: string; results: unknown[] }>
): InvestigationToolCall[] => {
  if (toolResults.length === 0) {
    return [...toolCalls];
  }
  const resultsById = new Map(
    toolResults.map(({ tool_call_id: toolCallId, results }) => [toolCallId, results])
  );
  return toolCalls.map((call) => {
    const results = call.tool_call_id ? resultsById.get(call.tool_call_id) : undefined;
    return results ? { ...call, results } : call;
  });
};

const isNonZeroExitCode = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value !== 0;

export const extractResultSummary = (
  results: readonly RawRoundResult[] | undefined
): { text?: string; isError: boolean } => {
  if (!results || results.length === 0) {
    return { isError: false };
  }
  const parts: string[] = [];
  let isError = false;
  for (const result of results) {
    const data = result.data;
    if (result.type === 'error') {
      isError = true;
    }
    if (typeof data === 'string') {
      parts.push(data);
    } else if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>;
      if (
        record.is_error === true ||
        record.isError === true ||
        record.success === false ||
        isNonZeroExitCode(record.exit_code) ||
        isNonZeroExitCode(record.exitCode)
      ) {
        isError = true;
      }
      const known = [record.message, record.text, record.stdout, record.stderr].filter(
        (value): value is string => typeof value === 'string' && value.length > 0
      );
      parts.push(known.length > 0 ? known.join('\n') : JSON.stringify(data));
    }
  }
  return { text: parts.join('\n'), isError };
};

/** Normalizes an Agent Builder round's steps (reasoning and tool calls) into transcript steps. */
export const stepsFromRound = (steps: readonly RawRoundStep[]): InvestigationTranscriptStep[] => {
  const out: InvestigationTranscriptStep[] = [];
  for (const step of steps) {
    if (step.type === 'reasoning' && typeof step.reasoning === 'string') {
      out.push({ kind: 'reasoning', text: step.reasoning });
    } else if (step.type === 'tool_call' && typeof step.tool_id === 'string') {
      const { text, isError } = extractResultSummary(step.results);
      out.push({
        kind: 'tool',
        toolId: step.tool_id,
        ...(step.tool_call_id ? { toolCallId: step.tool_call_id } : {}),
        params: step.params ?? {},
        ...(step.results !== undefined ? { results: step.results } : {}),
        resultText: text,
        isError,
      });
    }
  }
  return out;
};

/**
 * Builds transcript steps from the hook's tool calls when they carry results. It has no agent
 * reasoning notes, but each call shows what it returned.
 */
export const stepsFromToolCalls = (
  toolCalls: readonly InvestigationToolCall[]
): InvestigationTranscriptStep[] | undefined => {
  if (!toolCalls.some((call) => call.results !== undefined)) {
    return undefined;
  }
  return stepsFromRound(
    toolCalls.map((call) => ({
      type: 'tool_call',
      tool_id: call.tool_id ?? 'unknown_tool',
      tool_call_id: call.tool_call_id,
      params: call.params,
      results: call.results as RawRoundResult[] | undefined,
    }))
  );
};

export const toolCallsFromRoundSteps = (steps: readonly RawRoundStep[]): InvestigationToolCall[] =>
  steps.flatMap((step) => {
    if (step.type !== 'tool_call' || typeof step.tool_id !== 'string') {
      return [];
    }
    return [
      {
        tool_id: step.tool_id,
        ...(step.tool_call_id ? { tool_call_id: step.tool_call_id } : {}),
        params: step.params ?? {},
        ...(step.results !== undefined ? { results: step.results as unknown[] } : {}),
      },
    ];
  });

/** Agent Builder fires the post-execution hook before saving the round, so wait briefly, then fall back. */
export const ROUND_READ_RETRY_DELAYS_MS = [1_000, 2_000] as const;

// The completed event and scoring wait for the save in a non-blocking hook, so a slow write must
// not drop them: about 30s in all.
const COMPLETED_ROUND_WAIT_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

/** Why a round read gave up without retrying: the caller is not allowed to see the conversation. */
export const UNREADABLE_CONVERSATION_REASON = 'conversation not readable by this caller';

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });

/**
 * Loads a completed investigation round from Agent Builder Saved Objects (with brief retries
 * when the `afterExecution` hook races round persistence) and falls back to the hook's
 * `tool_calls` + `tool_results` when the stored round cannot be read.
 */
export const loadInvestigationRound = async ({
  agentBuilder,
  request,
  conversationId,
  roundId,
  roundIndex,
  fallbackToolCalls = [],
  fallbackToolResults = [],
  logger,
  signal,
  retryDelaysMs = ROUND_READ_RETRY_DELAYS_MS,
}: {
  agentBuilder: AgentBuilderPluginStart | undefined;
  request: KibanaRequest;
  conversationId?: string;
  /** Exact round UUID or positional/semantic alias (`"0"`, `"-1"`, `"1st"`, `"first"`, `"last"`, `"investigation_start"`). */
  roundId?: string;
  /** Zero-based sequence index in `conversation.rounds` (supports negative offsets like `-1`). */
  roundIndex?: number;
  fallbackToolCalls?: readonly InvestigationToolCall[];
  fallbackToolResults?: ReadonlyArray<{ tool_call_id: string; results: unknown[] }>;
  logger: Pick<Logger, 'debug' | 'warn'>;
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
}): Promise<LoadedInvestigationRound> => {
  const mergedFallbackCalls = withToolResults(fallbackToolCalls, fallbackToolResults);
  const hasRoundSelector = Boolean(roundId) || roundIndex !== undefined;

  if (agentBuilder?.conversations && conversationId && hasRoundSelector) {
    let lastProblem = '';
    const selectorLabel = roundId ?? `index:${String(roundIndex)}`;
    for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
      if (attempt > 0) {
        await sleep(retryDelaysMs[attempt - 1], signal);
        if (signal?.aborted) {
          break;
        }
      }
      try {
        const client = await agentBuilder.conversations.getScopedClient({ request });
        const conversation = await client.get(conversationId);
        const resolved = resolveConversationRound(conversation.rounds, { roundId, roundIndex });
        if (resolved) {
          const { round, roundIndex: resolvedIndex, roundCount } = resolved;
          logger.debug(
            `Investigation round loader read round ${
              round.id
            } (index ${resolvedIndex}/${roundCount}) on attempt ${attempt + 1}`
          );
          const rawRoundSteps = round.steps as unknown as RawRoundStep[];
          const steps = stepsFromRound(rawRoundSteps);
          const roundToolCalls = toolCallsFromRoundSteps(rawRoundSteps);
          // A round resumed after human-in-the-loop has one trace per execution; use the latest.
          const traceId = Array.isArray(round.trace_id) ? round.trace_id.at(-1) : round.trace_id;
          const previousUserMessage =
            resolvedIndex > 0 ? conversation.rounds[resolvedIndex - 1]?.input?.message : undefined;
          const previousAssistantMessage =
            resolvedIndex > 0
              ? conversation.rounds[resolvedIndex - 1]?.response?.message
              : undefined;
          const earlierRounds: PersistedEarlierRound[] | undefined =
            resolvedIndex > 0
              ? conversation.rounds.slice(0, resolvedIndex).map((earlier) => {
                  const earlierRaw = earlier.steps as unknown as RawRoundStep[];
                  return {
                    id: earlier.id,
                    startedAt: earlier.started_at,
                    prompt: earlier.input?.message ?? '',
                    response: earlier.response?.message ?? '',
                    steps: stepsFromRound(earlierRaw),
                    rawSteps: earlier.steps,
                    toolCalls: toolCallsFromRoundSteps(earlierRaw),
                  };
                })
              : undefined;
          return {
            source: 'persisted_round',
            roundId: round.id,
            roundIndex: resolvedIndex,
            roundCount,
            ...(earlierRounds ? { earlierRounds } : {}),
            ...(previousUserMessage ? { previousUserMessage } : {}),
            ...(previousAssistantMessage ? { previousAssistantMessage } : {}),
            traceId,
            startedAt: round.started_at,
            status: round.status,
            steps,
            rawSteps: round.steps,
            toolCalls: roundToolCalls.length > 0 ? roundToolCalls : mergedFallbackCalls,
          };
        }
        lastProblem = 'round not saved yet';
      } catch (error) {
        // The conversation is written before the run starts and read by id, so it is never late:
        // not-found means this caller cannot read it - a service-account-bound agent in a
        // conversation its owner keeps private - and waiting cannot change that.
        if (isConversationNotFoundError(error)) {
          logger.warn(
            `Investigation round loader cannot read conversation ${conversationId}; ${UNREADABLE_CONVERSATION_REASON}`
          );
          return { source: 'conversation_unreadable', roundId, steps: [], toolCalls: [] };
        }
        lastProblem = (error as Error).message;
      }
    }
    // An error's own message can carry conversation content, so it stays in the debug line below.
    logger.warn(
      'Investigation round loader could not read the persisted round; using hook tool calls'
    );
    logger.debug(`Investigation round loader gave up on round ${selectorLabel}: ${lastProblem}`);
  }

  const hookSteps = stepsFromToolCalls(mergedFallbackCalls);
  if (hookSteps) {
    return {
      source: 'hook_tool_calls',
      roundId,
      steps: hookSteps,
      toolCalls: mergedFallbackCalls,
    };
  }

  const paramOnlySteps: InvestigationTranscriptStep[] = mergedFallbackCalls.map((call) => ({
    kind: 'tool',
    toolId: call.tool_id ?? 'unknown_tool',
    ...(call.tool_call_id ? { toolCallId: call.tool_call_id } : {}),
    params: call.params ?? {},
    isError: false,
  }));

  return {
    source: 'tool_call_params_only',
    roundId,
    steps: paramOnlySteps,
    rawSteps: mergedFallbackCalls.map((call, index): ToolCallStep => ({
      type: 'tool_call' as ToolCallStep['type'],
      tool_call_id: call.tool_call_id ?? `investigation-call-${index}`,
      tool_id: call.tool_id ?? 'unknown',
      params: call.params ?? {},
      results: (call.results as ToolResult[] | undefined) ?? [],
    })),
    toolCalls: mergedFallbackCalls,
  };
};

/**
 * Whether the round is stored as completed once Agent Builder has saved it. It runs its hooks
 * before saving, and a resumed round keeps its id while its stored copy is still paused, so the
 * stored status is what shows the round is done. Waits for the same bounded delays as a load.
 */
export const waitForCompletedRound = async ({
  agentBuilder,
  request,
  conversationId,
  roundId,
  logger,
  signal,
}: {
  agentBuilder: AgentBuilderPluginStart | undefined;
  request: KibanaRequest;
  conversationId: string;
  roundId: string;
  logger: Pick<Logger, 'debug' | 'warn'>;
  signal?: AbortSignal;
}): Promise<boolean> => {
  for (let attempt = 0; attempt <= COMPLETED_ROUND_WAIT_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      await sleep(COMPLETED_ROUND_WAIT_DELAYS_MS[attempt - 1], signal);
      if (signal?.aborted) return false;
    }
    const loaded = await loadInvestigationRound({
      agentBuilder,
      request,
      conversationId,
      roundId,
      // A round that is not saved yet is the expected case here, not a warning.
      logger: { debug: logger.debug.bind(logger), warn: logger.debug.bind(logger) },
      signal,
      retryDelaysMs: [],
    });
    if (loaded.source === 'conversation_unreadable') return false;
    if (
      loaded.source === 'persisted_round' &&
      loaded.status === ConversationRoundStatus.completed
    ) {
      return true;
    }
  }
  return false;
};
