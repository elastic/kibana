/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  EvaluatorScope,
  EvaluatorScopeConfig,
  Transcript,
  TranscriptTurn,
  TurnScoreCombine,
} from '@kbn/evals-common';
import { getTranscriptTurns } from './transcript';

/** Scope an evaluator grades at when it declares none. */
export const DEFAULT_EVALUATOR_SCOPE: EvaluatorScope = 'final_turn';

export const DEFAULT_TURN_SCORE_COMBINE: TurnScoreCombine = 'mean';

/** A scope config with every optional field resolved. */
export interface ResolvedScopeConfig {
  scope: EvaluatorScope;
  combine: TurnScoreCombine;
  turnIds?: string[];
}

/**
 * Resolves what an evaluator grades: the suite's override when given, else the evaluator's
 * default scope, else the final turn.
 */
export const resolveScopeConfig = ({
  defaultScope,
  override,
}: {
  defaultScope?: EvaluatorScope;
  override?: EvaluatorScopeConfig;
}): ResolvedScopeConfig => {
  const scope = override?.scope ?? defaultScope ?? DEFAULT_EVALUATOR_SCOPE;
  const combine = override?.combine ?? DEFAULT_TURN_SCORE_COMBINE;
  const turnIds = scope === 'turn' ? override?.turn_ids : undefined;
  return { scope, combine, ...(turnIds?.length ? { turnIds } : {}) };
};

/**
 * Returns the turns an evaluator grades. The final turn is the last completed turn of the
 * example, or the last turn when none completed. Throws when a chosen turn id is not in the
 * transcript.
 */
export const selectTurns = (
  transcript: Transcript,
  { scope, turnIds }: Pick<ResolvedScopeConfig, 'scope' | 'turnIds'>
): TranscriptTurn[] => {
  const turns = getTranscriptTurns(transcript);
  switch (scope) {
    case 'final_turn': {
      const finalTurn = turns.findLast(({ status }) => status === 'completed') ?? turns.at(-1);
      return finalTurn ? [finalTurn] : [];
    }
    case 'summed':
    case 'conversation':
      return turns;
    case 'turn': {
      if (!turnIds) {
        return turns;
      }
      const wanted = new Set(turnIds);
      const selected = turns.filter(({ id }) => wanted.has(id));
      const missing = turnIds.filter((id) => !selected.some((turn) => turn.id === id));
      if (missing.length > 0) {
        throw new Error(`Turns not found in the transcript: ${missing.join(', ')}`);
      }
      return selected;
    }
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const findTurnExpected = (output: Record<string, unknown>, turnId: string) => {
  const { turns } = output;
  if (!Array.isArray(turns)) {
    return undefined;
  }
  return turns.find(
    (entry): entry is { id: string; expected: unknown } =>
      isRecord(entry) && entry.id === turnId && Object.hasOwn(entry, 'expected')
  );
};

/**
 * Returns the expected answer an evaluator sees.
 *
 * - `final_turn`: the turn's entry in `output.turns`, else `output.expected`.
 * - `conversation`: `output.expected`.
 * - `turn` and `summed`: the turn's own entry.
 *
 * Outputs that set neither `expected` nor `turns` are passed as they are to the
 * `final_turn` and `conversation` scopes, so evaluators written for single-turn examples
 * keep receiving the expected shape they know. Returns `null` when nothing applies.
 */
export const resolveExpected = ({
  output,
  scope,
  turnId,
}: {
  output: unknown;
  scope: EvaluatorScope;
  turnId?: string;
}): unknown => {
  if (output === undefined || output === null) {
    return null;
  }
  if (
    !isRecord(output) ||
    (!Object.hasOwn(output, 'expected') && !Object.hasOwn(output, 'turns'))
  ) {
    return scope === 'final_turn' || scope === 'conversation' ? output : null;
  }

  const exampleExpected = Object.hasOwn(output, 'expected') ? output.expected : null;
  const turnEntry = turnId !== undefined ? findTurnExpected(output, turnId) : undefined;

  switch (scope) {
    case 'final_turn':
      return turnEntry ? turnEntry.expected : exampleExpected;
    case 'conversation':
      return exampleExpected;
    case 'turn':
    case 'summed':
      return turnEntry ? turnEntry.expected : null;
  }
};
