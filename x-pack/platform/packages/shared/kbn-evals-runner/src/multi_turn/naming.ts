/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluatorScope } from '@kbn/evals-common';
import { DEFAULT_EVALUATOR_SCOPE, type ResolvedScopeConfig } from './scope';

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
 * turn)`, `groundedness (per turn, lowest)` and `groundedness (turns q1, q3)`.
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
    parts.push(`turns ${turnIds.join(', ')}`);
  } else if (scope !== defaultScope) {
    parts.push(SCOPE_LABELS[scope]);
  }
  if (scope === 'turn' && combine === 'min') {
    parts.push('lowest');
  }

  return parts.length === 0 ? evaluatorName : `${evaluatorName} (${parts.join(', ')})`;
};

/**
 * Builds the score-document name for one score of a scoped evaluator: the derived name for
 * single-score evaluators, else `<derived name>.<score>`.
 */
export const composeScopedScoreName = ({
  evaluatorName,
  derivedName,
  scoreName,
}: {
  evaluatorName: string;
  derivedName: string;
  scoreName: string;
}): string => (scoreName === evaluatorName ? derivedName : `${derivedName}.${scoreName}`);
