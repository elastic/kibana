/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluatorScope, Transcript, TranscriptTurn } from '@kbn/evals-common';
import {
  combineTurnValues,
  deriveScoreName,
  getTranscriptTurns,
  mapWithConcurrency,
  resolveExpected,
  resolveScopeConfig,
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

/** Turns of one example graded in parallel by one evaluator. */
const TURN_CONCURRENCY = 4;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toMessages = (turns: TranscriptTurn[]) =>
  turns.flatMap(({ message, reply }) => [
    { role: 'user', message },
    ...(reply !== undefined ? [{ role: 'assistant', message: reply }] : []),
  ]);

/** What an evaluator sees as the task output for one turn. */
export const toTurnOutput = (turn: TranscriptTurn): Record<string, unknown> => ({
  ...turn,
  messages: toMessages([turn]),
  traceId: turn.trace_ids.at(-1),
  traceIds: turn.trace_ids,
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

const toTurnInput = (input: Example['input'], turn: TranscriptTurn) => ({
  ...input,
  question: turn.message,
  turn: { id: turn.id, conversation_id: turn.conversation_id, message: turn.message },
});

export interface ScopedEvaluation {
  /** The score name: the evaluator name, or a derived one when the scope changed. */
  name: string;
  config: ResolvedScopeConfig;
  result: EvaluationResult;
  turnResults?: TurnEvaluationResult[];
}

const COMBINE_LABELS = { sum: 'Sum', mean: 'Average', min: 'Lowest' } as const;

const combineResults = (
  turnResults: TurnEvaluationResult[],
  config: ResolvedScopeConfig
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
 * combine the values, keeping each turn's result for the turn-scores stream.
 */
export const evaluateTranscript = async <TExample extends Example, TTaskOutput extends TaskOutput>({
  evaluator,
  example,
  transcript,
  runEvaluate,
  runInSpan = (fn) => fn(),
}: {
  evaluator: Evaluator<TExample, TTaskOutput>;
  example: TExample;
  transcript: Transcript;
  /** Calls the evaluator, for example inside its trace span. */
  runEvaluate: (params: EvaluatorParams<TExample, TTaskOutput>) => Promise<EvaluationResult>;
  /** Wraps a whole-transcript call, for example in the evaluator's trace span. */
  runInSpan?: <T>(fn: () => Promise<T>) => Promise<T>;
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

  const { evaluateTranscript: evaluateWholeTranscript } = evaluator;
  if (evaluateWholeTranscript) {
    const { result, turnResults } = await runInSpan(() =>
      evaluateWholeTranscript({
        input: example.input as TExample['input'],
        transcript,
        expected: example.output as TExample['output'],
        metadata,
        scope: {
          scope: config.scope,
          combine: config.combine,
          ...(config.turnIds ? { turn_ids: config.turnIds } : {}),
        },
      })
    );
    return { name, config, result, ...(turnResults ? { turnResults } : {}) };
  }

  const turns = selectTurns(transcript, config);

  const evaluateTurn = (turn: TranscriptTurn, scope: EvaluatorScope) =>
    runEvaluate({
      input: toTurnInput(example.input, turn) as TExample['input'],
      output: toTurnOutput(turn) as TTaskOutput,
      expected: toEvaluatorExpected(example.output, scope, turn.id) as TExample['output'],
      metadata,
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
    const result = await runEvaluate({
      input: example.input as TExample['input'],
      output: toConversationOutput(transcript) as TTaskOutput,
      expected: toEvaluatorExpected(example.output, 'conversation') as TExample['output'],
      metadata,
    });
    return { name, config, result };
  }

  if (config.scope === 'final_turn') {
    const [finalTurn] = turns;
    if (!finalTurn) {
      return { name, config, result: unavailable };
    }
    return { name, config, result: await evaluateTurn(finalTurn, 'final_turn') };
  }

  const turnResults = await mapWithConcurrency(
    turns,
    async (turn): Promise<TurnEvaluationResult> => ({
      conversationId: turn.conversation_id,
      turnId: turn.id,
      turnIndex: turn.index,
      traceIds: turn.trace_ids,
      result: await evaluateTurn(turn, config.scope),
    }),
    { concurrency: TURN_CONCURRENCY }
  );

  return { name, config, result: combineResults(turnResults, config), turnResults };
};
