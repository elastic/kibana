/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ConversationId, TurnId } from '@kbn/evals-common';
import type {
  MultiTurnExampleInput,
  RunKey,
  SeedingData,
  SeedingTurn,
  Transcript,
  TranscriptConversation,
  TranscriptFailure,
  TranscriptFailurePhase,
  TranscriptTurn,
} from '@kbn/evals-common';
import { getExampleConversations, MAX_EXAMPLE_TURNS } from '@kbn/evals-runner';
import type { ToolingLog } from '@kbn/tooling-log';
import type { Example, ExperimentTaskContext } from '../types';
import { withTurnSpan } from '../utils/tracing';
import { buildPromptResponses, needsUserMessage, type PromptPolicy } from './prompts';
import type {
  AgentPrompt,
  ConversationSession,
  ConversationTarget,
  ConversationTurnResult,
  ConversationTurnUsage,
} from './targets/types';
import { scripted, type UserPolicy, type UserTurn } from './user_policies';

interface HookContext {
  runKey: RunKey;
  example: Example;
}

export interface ConversationHooks {
  /** Before the first conversation, for example to load `seeding_data.history_ref`. */
  beforeExample?: (context: HookContext & { seedingData?: SeedingData }) => unknown;
  beforeConversation?: (context: HookContext & { conversationId: string }) => unknown;
  /** Before each turn, with the turn's entry in `seeding_data.turns` when it has one. */
  beforeTurn?: (
    context: HookContext & {
      conversationId: string;
      turnId: string;
      seeding?: SeedingTurn;
    }
  ) => unknown;
  /**
   * After the example, whether or not it failed. Always runs, even past the example's time limit,
   * and has 5 minutes to finish.
   */
  afterExample?: (context: HookContext & { transcript: Transcript }) => unknown;
}

export interface ConversationTaskOptions {
  target: ConversationTarget;
  /** Defaults to {@link scripted}. */
  userPolicy?: UserPolicy;
  hooks?: ConversationHooks;
  prompts?: PromptPolicy;
  /**
   * Most turns sent across every conversation of an example. Reaching it before the
   * conversations end is recorded as a failure, since the last turn sent isn't the final one.
   * Defaults to 50, or to the number of scripted turns when there are more. Never above 200, the
   * most a transcript holds.
   */
  maxTurns?: number;
  /** Most automatic confirmations within one turn. Defaults to 3. */
  maxPromptContinuations?: number;
  /** Time limit of one turn, including automatic confirmations. Defaults to 10 minutes. */
  turnTimeoutMs?: number;
  /** Time limit of the whole example, including the hooks before it. Defaults to 60 minutes. */
  exampleTimeoutMs?: number;
  log?: ToolingLog;
}

const DEFAULT_MAX_TURNS = 50;
/** Most conversations a stored transcript holds. */
const MAX_EXAMPLE_CONVERSATIONS = 50;
const DEFAULT_MAX_PROMPT_CONTINUATIONS = 3;
const DEFAULT_TURN_TIMEOUT_MS = 10 * 60 * 1000;
const DEFAULT_EXAMPLE_TIMEOUT_MS = 60 * 60 * 1000;
/** How long a target has to stop and report what it did once its turn passes the time limit. */
const ABORT_GRACE_MS = 30 * 1000;
/** How long `afterExample` has to clean up. */
const CLEANUP_TIMEOUT_MS = 5 * 60 * 1000;
/** The longest delay a timer accepts; anything above fires immediately. */
const MAX_TIMER_MS = 2 ** 31 - 1;

class ConversationFailure extends Error {
  constructor(
    public readonly phase: TranscriptFailurePhase,
    message: string,
    public readonly location: { conversationId?: string; turnId?: string } = {}
  ) {
    super(message);
  }
}

const getErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Runs `fn`, or `onTimeout` if it hasn't settled in time. `fn` is then left running. */
const settleWithin = async <T>(
  fn: () => T | Promise<T>,
  timeoutMs: number,
  onTimeout: () => T
): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, Math.min(Math.max(0, timeoutMs), MAX_TIMER_MS));
  });
  try {
    return await Promise.race([(async () => fn())(), timeout.then(onTimeout)]);
  } finally {
    clearTimeout(timer);
  }
};

const runPhase = async <T>(
  phase: TranscriptFailurePhase,
  location: { conversationId?: string; turnId?: string },
  fn: () => T | Promise<T>
): Promise<T> => {
  try {
    return await fn();
  } catch (error) {
    throw error instanceof ConversationFailure
      ? error
      : new ConversationFailure(phase, getErrorMessage(error), location);
  }
};

/** Runs a phase that has to finish before the example's deadline. */
const runPhaseBefore = async <T>(
  deadline: number,
  phase: TranscriptFailurePhase,
  location: { conversationId?: string; turnId?: string },
  fn: () => T | Promise<T>
): Promise<T> =>
  runPhase(phase, location, () =>
    settleWithin(fn, deadline - Date.now(), () => {
      throw new Error('The example passed its deadline');
    })
  );

/**
 * Adds the steps of an approved prompt's continuation. The target reports a tool call again once
 * the approval completes it, so it replaces the pending one instead of being listed twice.
 */
const mergeSteps = (
  steps: ConversationTurnResult['steps'],
  continued: ConversationTurnResult['steps']
): ConversationTurnResult['steps'] => {
  const merged = [...steps];
  for (const step of continued) {
    const { type, tool_call_id: toolCallId } = step;
    const index =
      type === 'tool_call' && toolCallId !== undefined
        ? merged.findIndex(
            (earlier) => earlier.type === type && earlier.tool_call_id === toolCallId
          )
        : -1;
    if (index === -1) {
      merged.push(step);
    } else {
      merged[index] = step;
    }
  }
  return merged;
};

const addUsage = (
  total: ConversationTurnUsage | undefined,
  usage: ConversationTurnUsage | undefined
): ConversationTurnUsage | undefined => {
  if (!usage) return total;
  if (!total) return usage;
  const add = (a?: number, b?: number) =>
    a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
  return {
    inputTokens: add(total.inputTokens, usage.inputTokens),
    outputTokens: add(total.outputTokens, usage.outputTokens),
    cachedInputTokens: add(total.cachedInputTokens, usage.cachedInputTokens),
  };
};

const toStoredUsage = ({
  inputTokens,
  outputTokens,
  cachedInputTokens,
}: ConversationTurnUsage): Record<string, number> => ({
  ...(inputTokens !== undefined ? { input_tokens: inputTokens } : {}),
  ...(outputTokens !== undefined ? { output_tokens: outputTokens } : {}),
  ...(cachedInputTokens !== undefined ? { cached_input_tokens: cachedInputTokens } : {}),
});

/**
 * Creates a task that runs the conversations of a multi-turn example against a target and
 * returns the transcript.
 *
 * Turns are sent in order with the conversation's context. Prompts the agent asks are
 * answered: confirmations automatically, questions with the next user message, which keeps
 * its turn id. Hooks run before the example, each conversation and each turn, and after the
 * example. Failures are recorded in the transcript with the turns that completed, so the
 * task never throws and evaluators still run.
 */
export const createConversationTask = ({
  target,
  userPolicy = scripted(),
  hooks = {},
  prompts: promptPolicy = {},
  maxTurns: requestedMaxTurns,
  maxPromptContinuations = DEFAULT_MAX_PROMPT_CONTINUATIONS,
  turnTimeoutMs = DEFAULT_TURN_TIMEOUT_MS,
  exampleTimeoutMs = DEFAULT_EXAMPLE_TIMEOUT_MS,
  log,
}: ConversationTaskOptions) => {
  const { autoConfirm = true, answer = buildPromptResponses } = promptPolicy;

  const runTurn = async ({
    session,
    turn,
    index,
    conversationId,
    pendingPrompts,
    history,
    referenceReplies,
    deadline,
  }: {
    session: ConversationSession;
    turn: UserTurn;
    index: number;
    conversationId: string;
    pendingPrompts: AgentPrompt[];
    history: TranscriptTurn[];
    referenceReplies: Map<string, string | undefined>;
    deadline: number;
  }): Promise<{ transcriptTurn: TranscriptTurn; prompts: AgentPrompt[] }> =>
    withTurnSpan(
      `turn ${turn.id}`,
      {
        attributes: {
          'evals.conversation.id': conversationId,
          'evals.turn.id': turn.id,
          'evals.turn.index': index,
        },
      },
      async () => {
        const startedAt = Date.now();
        const controller = new AbortController();
        const timeLimitMs = Math.min(
          Math.max(0, Math.min(turnTimeoutMs, deadline - startedAt)),
          MAX_TIMER_MS
        );
        const timer = setTimeout(() => controller.abort(), timeLimitMs);
        const request = {
          turnId: turn.id,
          message: turn.message,
          history: history.map((previous) => ({
            turnId: previous.id,
            message: previous.message,
            reply: previous.reply,
            referenceReply: referenceReplies.get(previous.id),
          })),
          signal: controller.signal,
        };
        const send = async (
          promptResponses?: Record<string, unknown>
        ): Promise<ConversationTurnResult> => {
          try {
            const result = await settleWithin<ConversationTurnResult>(
              () => session.sendTurn({ ...request, promptResponses }),
              startedAt + timeLimitMs + ABORT_GRACE_MS - Date.now(),
              () => ({
                status: 'aborted',
                steps: [],
                traceIds: [],
                prompts: [],
                error: 'The turn passed its time limit and the target did not stop',
              })
            );
            // A target that ignores the signal can still reply after the time limit.
            return controller.signal.aborted && result.status === 'completed'
              ? { ...result, status: 'aborted', error: 'The turn passed its time limit' }
              : result;
          } catch (error) {
            return {
              status: controller.signal.aborted ? 'aborted' : 'failed',
              steps: [],
              traceIds: [],
              prompts: [],
              error: getErrorMessage(error),
            };
          }
        };

        try {
          let result = await send(
            pendingPrompts.length > 0 ? answer(pendingPrompts, turn.message) : undefined
          );
          let { steps } = result;
          const traceIds = [...result.traceIds];
          let usage = result.usage;
          let missingTraceRounds = result.traceIds.length === 0 ? 1 : 0;

          for (
            let continuation = 0;
            autoConfirm &&
            result.status === 'completed' &&
            result.prompts.length > 0 &&
            !needsUserMessage(result.prompts) &&
            continuation < maxPromptContinuations;
            continuation++
          ) {
            log?.debug(
              `[conversation] Approving ${result.prompts.length} prompt(s) in turn ${turn.id}`
            );
            let promptResponses: Record<string, unknown>;
            try {
              promptResponses = answer(result.prompts, undefined);
            } catch (error) {
              // Nothing was sent, so the turn keeps what the agent did before it asked.
              result = { ...result, status: 'failed', error: getErrorMessage(error) };
              break;
            }
            result = await send(promptResponses);
            steps = mergeSteps(steps, result.steps);
            traceIds.push(...result.traceIds);
            usage = addUsage(usage, result.usage);
            missingTraceRounds += result.traceIds.length === 0 ? 1 : 0;
          }
          // A confirmation that outlasted the automatic approvals means the agent never finished the
          // turn, and the next message would approve it instead of being sent.
          if (
            autoConfirm &&
            result.status === 'completed' &&
            result.prompts.length > 0 &&
            !needsUserMessage(result.prompts)
          ) {
            result = {
              ...result,
              status: 'failed',
              error: `The agent still asked for confirmation after ${maxPromptContinuations} automatic approvals`,
            };
          }

          const metadata = {
            ...result.metadata,
            ...(usage ? { usage: toStoredUsage(usage) } : {}),
            ...(target.mode === 'fixed_history' ? { history_mode: target.mode } : {}),
            ...(result.prompts.length > 0 ? { pending_prompts: result.prompts } : {}),
            // With no trace at all, the empty `trace_ids` already says so.
            ...(missingTraceRounds > 0 && traceIds.length > 0
              ? { missing_trace_rounds: missingTraceRounds }
              : {}),
            ...(result.error ? { error: result.error } : {}),
          };
          const transcriptTurn: TranscriptTurn = {
            id: turn.id,
            index,
            conversation_id: conversationId,
            message: turn.message,
            ...(result.reply !== undefined ? { reply: result.reply } : {}),
            steps,
            trace_ids: [...new Set(traceIds)],
            status: result.status,
            started_at: new Date(startedAt).toISOString(),
            duration_ms: Date.now() - startedAt,
            ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
          };
          return { transcriptTurn, prompts: result.prompts };
        } finally {
          clearTimeout(timer);
        }
      }
    );

  return async (example: Example, context?: ExperimentTaskContext): Promise<Transcript> => {
    const runKey: RunKey = context?.runKey ?? {
      execution_id: 'unknown',
      experiment_id: 'unknown',
      dataset_id: 'unknown',
      model: target.name,
      example_id: example.id ?? 'unknown',
      repetition: context?.repetition ?? 0,
    };
    const hookContext: HookContext = { runKey, example };
    const deadline = Date.now() + exampleTimeoutMs;
    const conversations: TranscriptConversation[] = [];
    const transcript = (): Transcript => ({ conversations, ...(failure ? { failure } : {}) });
    let failure: TranscriptFailure | undefined;
    let turnCount = 0;
    const usedTurnIds = new Set<string>();

    try {
      const input = (example.input ?? {}) as MultiTurnExampleInput;
      const exampleConversations = await runPhase('setup', {}, () => {
        const resolved = getExampleConversations(input);
        if (resolved.length > MAX_EXAMPLE_CONVERSATIONS) {
          throw new Error(
            `A multi-turn example has ${resolved.length} conversations, more than the ${MAX_EXAMPLE_CONVERSATIONS} allowed`
          );
        }
        // Results with an id over the limit can't be stored, so nothing is sent.
        if (resolved.some(({ id }) => !ConversationId.safeParse(id).success)) {
          throw new Error('A conversation id is empty or too long to store');
        }
        if (resolved.some(({ turns }) => turns.some(({ id }) => !TurnId.safeParse(id).success))) {
          throw new Error('A turn id is empty or too long to store');
        }
        return resolved;
      });
      const scriptedTurnCount = exampleConversations.reduce(
        (total, { turns }) => total + turns.length,
        0
      );
      const maxTurns = Math.min(
        requestedMaxTurns ?? Math.max(DEFAULT_MAX_TURNS, scriptedTurnCount),
        MAX_EXAMPLE_TURNS
      );
      const { seeding_data: seedingData } = input;
      await runPhaseBefore(deadline, 'setup', {}, () =>
        hooks.beforeExample?.({ ...hookContext, seedingData })
      );

      for (const exampleConversation of exampleConversations) {
        const conversationId = exampleConversation.id;
        const transcriptConversation: TranscriptConversation = { id: conversationId, turns: [] };
        conversations.push(transcriptConversation);

        await runPhaseBefore(deadline, 'setup', { conversationId }, () =>
          hooks.beforeConversation?.({ ...hookContext, conversationId })
        );
        const session = await runPhaseBefore(deadline, 'agent_call', { conversationId }, () =>
          target.startConversation({ runKey, conversationId })
        );
        const scriptedTurns = exampleConversation.turns.map(({ id, message }) => ({ id, message }));
        const referenceReplies = new Map(
          exampleConversation.turns.map(({ id, reference_reply: referenceReply }) => [
            id,
            referenceReply,
          ])
        );
        let pendingPrompts: AgentPrompt[] = [];

        while (true) {
          if (Date.now() >= deadline) {
            throw new ConversationFailure('agent_call', 'The example passed its deadline', {
              conversationId,
            });
          }
          const nextTurn = await runPhaseBefore(
            deadline,
            'next_message',
            { conversationId },
            async () => {
              const turn = await userPolicy.nextTurn({
                runKey,
                conversationId,
                history: transcriptConversation.turns,
                pendingPrompts,
                scriptedTurns,
              });
              if (turn && (!turn.id || usedTurnIds.has(turn.id))) {
                throw new Error(
                  `The user policy returned a missing or repeated turn id "${turn.id}"`
                );
              }
              // Results with an id over the limit can't be stored, so the turn isn't sent.
              if (turn && !TurnId.safeParse(turn.id).success) {
                throw new Error(`The turn id "${turn.id.slice(0, 64)}…" is too long to store`);
              }
              return turn;
            }
          );
          if (!nextTurn) break;
          if (turnCount >= maxTurns) {
            throw new ConversationFailure(
              'next_message',
              `The example reached its limit of ${maxTurns} turns before its conversations ended`,
              { conversationId, turnId: nextTurn.id }
            );
          }
          usedTurnIds.add(nextTurn.id);

          await runPhaseBefore(deadline, 'setup', { conversationId, turnId: nextTurn.id }, () =>
            hooks.beforeTurn?.({
              ...hookContext,
              conversationId,
              turnId: nextTurn.id,
              seeding: seedingData?.turns?.find(({ id }) => id === nextTurn.id),
            })
          );

          const { transcriptTurn, prompts } = await runTurn({
            session,
            turn: nextTurn,
            index: turnCount,
            conversationId,
            pendingPrompts,
            history: transcriptConversation.turns,
            referenceReplies,
            deadline,
          });
          transcriptConversation.turns.push(transcriptTurn);
          if (session.targetConversationId) {
            transcriptConversation.target_conversation_id = session.targetConversationId;
          }
          turnCount += 1;
          pendingPrompts = prompts;

          if (transcriptTurn.status !== 'completed') {
            throw new ConversationFailure(
              'agent_call',
              String(transcriptTurn.metadata?.error ?? `The turn ${transcriptTurn.status}`),
              { conversationId, turnId: nextTurn.id }
            );
          }
        }
      }
    } catch (error) {
      const conversationFailure =
        error instanceof ConversationFailure
          ? error
          : new ConversationFailure('agent_call', getErrorMessage(error));
      failure = {
        phase: conversationFailure.phase,
        message: conversationFailure.message.slice(0, 4096),
        ...(conversationFailure.location.conversationId
          ? { conversation_id: conversationFailure.location.conversationId }
          : {}),
        ...(conversationFailure.location.turnId
          ? { turn_id: conversationFailure.location.turnId }
          : {}),
      };
      log?.warning(
        `[conversation] Example ${runKey.example_id} failed during ${failure.phase}: ${failure.message}`
      );
    } finally {
      try {
        await settleWithin(
          () => hooks.afterExample?.({ ...hookContext, transcript: transcript() }),
          CLEANUP_TIMEOUT_MS,
          () => {
            throw new Error('afterExample passed its time limit');
          }
        );
      } catch (error) {
        const message = getErrorMessage(error);
        log?.warning(`[conversation] afterExample failed for ${runKey.example_id}: ${message}`);
        failure ??= { phase: 'teardown', message: message.slice(0, 4096) };
      }
    }

    return transcript();
  };
};
