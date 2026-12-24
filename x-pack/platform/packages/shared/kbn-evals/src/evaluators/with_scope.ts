/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluatorScope, TurnScoreCombine } from '@kbn/evals-common';
import { deriveScoreName, resolveScopeConfig } from '@kbn/evals-runner';
import type { Evaluator, Example, TaskOutput } from '../types';

export interface WithScopeOptions {
  /** How turn scores combine into the example score. Applies to the `turn` scope. Defaults to the average. */
  combine?: TurnScoreCombine;
  /** Grade only these turns. Applies to the `turn` scope. */
  turns?: string[];
}

/**
 * Changes what an evaluator grades in multi-turn examples, for example every turn instead
 * of the final one. A changed scope, combine rule or turn list gives the score a derived
 * name such as `groundedness (per turn, lowest)`, so it is never compared with a baseline
 * graded differently. Throws before any task runs when that name is too long to store, or when an
 * option doesn't apply to the scope.
 */
export const withScope = <TExample extends Example, TTaskOutput extends TaskOutput>(
  evaluator: Evaluator<TExample, TTaskOutput>,
  scope: EvaluatorScope,
  { combine, turns }: WithScopeOptions = {}
): Evaluator<TExample, TTaskOutput> => {
  if (scope !== 'turn' && (combine || turns)) {
    throw new Error(
      `withScope("${evaluator.name}", '${scope}'): \`combine\` and \`turns\` only apply to the 'turn' scope`
    );
  }
  const scopeConfig = {
    scope,
    ...(combine ? { combine } : {}),
    ...(turns?.length ? { turn_ids: turns } : {}),
  };
  const { name, defaultScope } = evaluator;
  deriveScoreName({
    evaluatorName: name,
    defaultScope,
    config: resolveScopeConfig({ defaultScope, override: scopeConfig }),
  });
  return { ...evaluator, scope: scopeConfig };
};
