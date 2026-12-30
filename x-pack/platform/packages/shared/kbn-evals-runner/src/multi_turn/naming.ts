/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluatorScope } from '@kbn/evals-common';
import { DEFAULT_EVALUATOR_SCOPE, type ResolvedScopeConfig } from './scope';

/** Longest score name the scores stream accepts (`evaluator.name`). */
export const MAX_SCORE_NAME_LENGTH = 256;

/** Turn lists that stay readable in a name: a few ids made of characters that can't be read as separators. */
const MAX_READABLE_TURNS = 5;
const MAX_READABLE_TURNS_LENGTH = 64;
const READABLE_TURN_ID = /^[A-Za-z0-9_.:-]+$/;

/**
 * djb2 modulo 2^32, as 8 hex characters, over each id's UTF-8 bytes prefixed with their length
 * and a colon (`2:q1`), so no two lists encode the same. Simple enough to reproduce in every client.
 */
const hashTurnIds = (turnIds: string[]): string => {
  const encoder = new TextEncoder();
  let hash = 5381;
  for (const id of turnIds) {
    const bytes = encoder.encode(id);
    for (const byte of [...encoder.encode(`${bytes.length}:`), ...bytes]) {
      hash = (hash * 33 + byte) % 4294967296;
    }
  }
  return hash.toString(16).padStart(8, '0');
};

/**
 * Names a chosen list of turns. A few plain ids are listed, separated by spaces (`turns q1 q3`);
 * otherwise the count and a hash of the sorted ids keep the name short and unambiguous
 * (`7 turns 1a2b3c4d`).
 */
const describeTurns = (turnIds: string[]): string => {
  const readable =
    turnIds.length <= MAX_READABLE_TURNS &&
    turnIds.every((id) => READABLE_TURN_ID.test(id)) &&
    turnIds.join(' ').length <= MAX_READABLE_TURNS_LENGTH;
  return readable
    ? `turns ${turnIds.join(' ')}`
    : `${turnIds.length} turn${turnIds.length === 1 ? '' : 's'} ${hashTurnIds(turnIds)}`;
};

const assertNameLength = (name: string): string => {
  if (name.length > MAX_SCORE_NAME_LENGTH) {
    throw new Error(
      `Score name "${name.slice(0, 64)}…" is ${name.length} characters, over the ${MAX_SCORE_NAME_LENGTH} the scores stream accepts`
    );
  }
  return name;
};

const SCOPE_LABELS: Record<EvaluatorScope, string> = {
  final_turn: 'final turn',
  summed: 'summed',
  conversation: 'conversation',
  turn: 'per turn',
};

/**
 * Returns the score name for an evaluator graded at a scope.
 *
 * An evaluator graded at its default scope with the average combine rule and every turn
 * keeps its name. Anything that changes what the score means is added in parentheses, so a
 * changed run is never compared with a baseline under the same name: the scope, a combine
 * rule other than the average, and a chosen list of turns. For example `groundedness (per
 * turn)`, `groundedness (per turn, lowest)` and `groundedness (turns q1 q3)`.
 *
 * Compose it with `composeScoreName` for evaluators that return several scores, which gives
 * `correctness (per turn).factuality`.
 */
export const deriveScoreName = ({
  evaluatorName,
  defaultScope = DEFAULT_EVALUATOR_SCOPE,
  config,
}: {
  evaluatorName: string;
  defaultScope?: EvaluatorScope;
  config: ResolvedScopeConfig;
}): string => {
  const { scope, combine, turnIds } = config;
  const parts: string[] = [];

  if (scope === 'turn' && turnIds?.length) {
    parts.push(describeTurns(turnIds));
  } else if (scope !== defaultScope) {
    parts.push(SCOPE_LABELS[scope]);
  }
  if (scope === 'turn' && combine === 'min') {
    parts.push('lowest');
  }

  return assertNameLength(
    parts.length === 0 ? evaluatorName : `${evaluatorName} (${parts.join(', ')})`
  );
};

/**
 * Builds the score-document name for one score of a scoped evaluator: the derived name for
 * single-score evaluators, else `<derived name>.<score>`. Throws when the name is longer than
 * the scores stream accepts, so the run fails before its scores are rejected at ingest.
 */
export const composeScopedScoreName = ({
  evaluatorName,
  derivedName,
  scoreName,
}: {
  evaluatorName: string;
  derivedName: string;
  scoreName: string;
}): string => {
  return assertNameLength(
    scoreName === evaluatorName ? derivedName : `${derivedName}.${scoreName}`
  );
};
