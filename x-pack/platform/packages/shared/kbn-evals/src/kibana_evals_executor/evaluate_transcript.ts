/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EvaluatorScope,
  MultiTurnExampleInput,
  Transcript,
  TranscriptTurn,
} from '@kbn/evals-common';
import {
  combineTurnValues,
  deriveScoreName,
  getExampleConversations,
  getTranscriptTurns,
  mapWithConcurrency,
  resolveExpected,
  resolveScopeConfig,
  ranToCompletion,
  selectTurns,
  type ResolvedScopeConfig,
} from '@kbn/evals-runner';
import type {
  EvaluationResult,
  Evaluator,
  EvaluatorParams,
  Example,
  TaskOutput,
  TurnEvaluationResult,
} from '../types';
import { toMessages } from '../utils/transcript_messages';

/** Turns of one example graded in parallel by one evaluator. */
const TURN_CONCURRENCY = 4;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Rounds of a turn whose trace is unknown, so metrics read from its traces are incomplete. */
const getMissingTraceRounds = ({ trace_ids: traceIds, metadata }: TranscriptTurn): number => {
  if (traceIds.length === 0) return 1;
  const missing = metadata?.missing_trace_rounds;
  return typeof missing === 'number' ? missing : 0;
};

const isFixedHistory = ({ metadata }: TranscriptTurn) => metadata?.history_mode === 'fixed_history';

const getEarlierTurns = (turn: TranscriptTurn, allTurns: TranscriptTurn[]): TranscriptTurn[] => {
  const position = allTurns.findIndex(({ id }) => id === turn.id);
  return allTurns.slice(0, Math.max(0, position));
};

/** What an evaluator sees as the task output for one turn. */
export const toTurnOutput = (turn: TranscriptTurn): Record<string, unknown> => ({
  ...turn,
  messages: toMessages([turn]),
  traceId: turn.trace_ids.at(-1),
  traceIds: turn.trace_ids,
  missingTraceRounds: getMissingTraceRounds(turn),
  multiTurn: true,
});

/** What an evaluator sees as the task output for the whole conversation. */
export const toConversationOutput = (transcript: Transcript): Record<string, unknown> => {
  const turns = getTranscriptTurns(transcript);
  const traceIds = turns.flatMap(({ trace_ids: turnTraceIds }) => turnTraceIds);
  return {
    ...transcript,
    messages: toMessages(turns),
    traceId: traceIds.at(-1),
    traceIds,
    missingTraceRounds: turns.reduce((total, turn) => total + getMissingTraceRounds(turn), 0),
    multiTurn: true,
  };
};

/**
 * The expected value an evaluator sees for a scope. Multi-turn outputs keep their shape,
 * with `expected` set to the answer for the scope and `turns` removed, so evaluators that
 * read `expected.expected` work unchanged. Other outputs follow `resolveExpected`.
 */
export const toEvaluatorExpected = (
  output: unknown,
  scope: EvaluatorScope,
  turnId?: string
): unknown => {
  const expected = resolveExpected({ output, scope, turnId });
  if (!isRecord(output) || (!('expected' in output) && !('turns' in output))) {
    return expected;
  }
  const { turns, ...rest } = output;
  return { ...rest, expected };
};

const getReferenceReplies = (input: Example['input']): Map<string, string | undefined> =>
  new Map(
    getExampleConversations((input ?? {}) as MultiTurnExampleInput).flatMap(({ turns }) =>
      turns.map(({ id, reference_reply: referenceReply }) => [id, referenceReply] as const)
    )
  );

/**
 * What an evaluator sees as the input of one turn: its message, and `history` with the turns before
 * it. The example's script is left out, since it shows messages the user hasn't sent yet. In
 * fixed-history mode the history has the reference replies, which is what the agent was shown.
 */
export const toTurnInput = (
  input: Example['input'],
  turn: TranscriptTurn,
  allTurns: TranscriptTurn[]
): Record<string, unknown> => {
  const {
    turns: _turns,
    conversations: _conversations,
    seeding_data: seedingData,
    ...rest
  } = (input ?? {}) as MultiTurnExampleInput;
  const earlierTurns = getEarlierTurns(turn, allTurns);
  const seenIds = new Set([...earlierTurns, turn].map(({ id }) => id));
  const referenceReplies = isFixedHistory(turn) ? getReferenceReplies(input) : undefined;

  return {
    ...rest,
    ...(seedingData
      ? {
          seeding_data: {
            ...seedingData,
            ...(seedingData.turns
              ? { turns: seedingData.turns.filter(({ id }) => seenIds.has(id)) }
              : {}),
          },
        }
      : {}),
    question: turn.message,
    turn: { id: turn.id, conversation_id: turn.conversation_id, message: turn.message },
    history: earlierTurns.map(({ id, conversation_id: conversationId, message, reply }) => {
      const shownReply = referenceReplies ? referenceReplies.get(id) : reply;
      return {
        turn_id: id,
        conversation_id: conversationId,
        message,
        ...(shownReply !== undefined ? { reply: shownReply } : {}),
      };
    }),
  };
};

export interface ScopedEvaluation {
  /** The score name: the evaluator name, or a derived one when the scope changed. */
  name: string;
  config: ResolvedScopeConfig;
  result: EvaluationResult;
  /** Trace of the evaluator call. Unset when several turns were graded; each has its own. */
  evaluatorTraceId?: string | null;
  turnResults?: TurnEvaluationResult[];
}

export interface EvaluatorCall {
  result: EvaluationResult;
  evaluatorTraceId?: string | null;
}

const COMBINE_LABELS = { sum: 'Sum', mean: 'Average', min: 'Lowest' } as const;

const combineResults = (
  turnResults: TurnEvaluationResult[],
  config: ResolvedScopeConfig,
  completed: boolean
): EvaluationResult => {
  const method = config.scope === 'summed' ? 'sum' : config.combine;
  const scores = turnResults.map(({ result }) => result.score);
  const score = combineTurnValues(scores, method);
  const scored = scores.filter((value) => typeof value === 'number').length;
  return {
    score,
    ...(score === null ? { label: scored > 0 ? 'incomplete' : 'unavailable' } : {}),
    explanation: `${COMBINE_LABELS[method]} of ${scored} of ${turnResults.length} turn scores`,
    metadata: {
      completed,
      scope: {
        scope: config.scope,
        combine: method,
        ...(config.turnIds ? { turn_ids: config.turnIds } : {}),
      },
      turns: turnResults.map(({ turnId, result }) => ({
        turn_id: turnId,
        score: result.score ?? null,
        ...(result.label ? { label: result.label } : {}),
      })),
    },
  };
};

/**
 * Grades a multi-turn transcript with one evaluator at its scope. The final turn and the
 * whole conversation are graded once; `summed` and `turn` grade every selected turn and
 * combine the values, keeping each turn's result for the turn-scores stream. A turn that didn't
 * complete has no reply to judge, so `turn` reports it as unavailable; `summed` still counts it.
 */
export const evaluateTranscript = async <TExample extends Example, TTaskOutput extends TaskOutput>({
  evaluator,
  example,
  transcript,
  runEvaluate,
}: {
  evaluator: Evaluator<TExample, TTaskOutput>;
  example: TExample;
  transcript: Transcript;
  /** Calls the evaluator, for example inside its trace span. */
  runEvaluate: (params: EvaluatorParams<TExample, TTaskOutput>) => Promise<EvaluatorCall>;
}): Promise<ScopedEvaluation> => {
  const config = resolveScopeConfig({
    defaultScope: evaluator.defaultScope,
    override: evaluator.scope,
  });
  const name = deriveScoreName({
    evaluatorName: evaluator.name,
    defaultScope: evaluator.defaultScope,
    config,
  });
  const metadata = (example.metadata ?? {}) as TExample['metadata'];
  // Chosen turns that don't exist are a mistake in the suite, reported on the score they affect.
  let turns: TranscriptTurn[];
  try {
    turns = selectTurns(transcript, config);
  } catch (error) {
    return {
      name,
      config,
      result: {
        score: null,
        label: 'error',
        explanation: error instanceof Error ? error.message : String(error),
      },
    };
  }

  const allTurns = getTranscriptTurns(transcript);
  const evaluateTurn = (turn: TranscriptTurn, scope: EvaluatorScope) =>
    runEvaluate({
      input: toTurnInput(example.input, turn, allTurns) as TExample['input'],
      output: toTurnOutput(turn) as TTaskOutput,
      expected: toEvaluatorExpected(example.output, scope, turn.id) as TExample['output'],
      metadata,
      ...(isFixedHistory(turn)
        ? {}
        : {
            earlierTurns: getEarlierTurns(turn, allTurns).filter(
              ({ conversation_id: conversationId }) => conversationId === turn.conversation_id
            ),
          }),
    });

  // A failed run has no final turn or complete conversation to grade.
  const unavailable = {
    score: null,
    label: 'unavailable',
    explanation: transcript.failure
      ? `The run failed during ${transcript.failure.phase} before its final turn completed`
      : 'The run did not complete its final turn',
  };

  if (config.scope === 'conversation') {
    if (turns.length === 0) {
      return { name, config, result: unavailable };
    }
    const call = await runEvaluate({
      input: example.input as TExample['input'],
      output: toConversationOutput(transcript) as TTaskOutput,
      expected: toEvaluatorExpected(example.output, 'conversation') as TExample['output'],
      metadata,
    });
    return { name, config, ...call };
  }

  if (config.scope === 'final_turn') {
    const [finalTurn] = turns;
    if (!finalTurn) {
      return { name, config, result: unavailable };
    }
    return { name, config, ...(await evaluateTurn(finalTurn, 'final_turn')) };
  }

  const turnResults = await mapWithConcurrency(
    turns,
    async (turn): Promise<TurnEvaluationResult> => ({
      conversationId: turn.conversation_id,
      turnId: turn.id,
      turnIndex: turn.index,
      traceIds: turn.trace_ids,
      ...(config.scope === 'turn' && turn.status !== 'completed'
        ? {
            result: {
              score: null,
              label: 'unavailable',
              explanation: `The turn ${turn.status} before it completed`,
            },
          }
        : await evaluateTurn(turn, config.scope)),
    }),
    { concurrency: TURN_CONCURRENCY }
  );

  return {
    name,
    config,
    result: combineResults(turnResults, config, ranToCompletion(transcript)),
    turnResults,
  };
};
