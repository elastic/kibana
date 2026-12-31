/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isValidSecretName, SECRETS_MAX_PER_RESOLVE } from '@kbn/secrets';
import type { WorkflowValidationRuleId } from '@kbn/workflows';
import type { SecretUse, SecretUseProblem } from '@kbn/workflows-yaml';
import {
  describeInvalidSecretName,
  describeSecretUseProblem,
  describeTooManySecrets,
} from './secret_problem_messages';

/** A secret rule a workflow breaks, at the use that breaks it. */
export interface SecretProblem {
  readonly ruleId: WorkflowValidationRuleId;
  readonly message: string;
  readonly use: SecretUse;
  /** The secret name the problem is about, when it is about one. */
  readonly name?: string;
}

const RULE_ID_BY_USE_PROBLEM: Readonly<Record<SecretUseProblem, WorkflowValidationRuleId>> = {
  misplaced: 'secretMisplaced',
  anchored: 'secretInAnchor',
  transformed: 'secretTransformed',
};

// At the use and name that go past the limit, so that the editor has a place to mark.
const findTooManySecrets = (uses: readonly SecretUse[]): SecretProblem[] => {
  const names = new Set<string>();
  let firstOverLimit: { readonly use: SecretUse; readonly name: string } | undefined;
  for (const use of uses) {
    for (const name of use.names) {
      names.add(name);
      if (names.size > SECRETS_MAX_PER_RESOLVE && !firstOverLimit) {
        firstOverLimit = { use, name };
      }
    }
  }
  if (!firstOverLimit) {
    return [];
  }
  return [
    {
      ruleId: 'tooManySecrets',
      message: describeTooManySecrets({ count: names.size, max: SECRETS_MAX_PER_RESOLVE }),
      ...firstOverLimit,
    },
  ];
};

/** Every secret rule a workflow breaks, except unknown names, whose secrets can come later. */
export const findSecretProblems = (uses: readonly SecretUse[]): SecretProblem[] => {
  const useProblems = uses.flatMap((use): SecretProblem[] => {
    const { problem, place } = use;
    if (!problem) {
      return [];
    }
    return [
      {
        ruleId: RULE_ID_BY_USE_PROBLEM[problem],
        message: describeSecretUseProblem({ problem, place }),
        use,
      },
    ];
  });

  const nameProblems = uses.flatMap((use) =>
    use.names
      .filter((name) => !isValidSecretName(name))
      .map((name): SecretProblem => ({
        ruleId: 'invalidSecretName',
        message: describeInvalidSecretName(name),
        use,
        name,
      }))
  );

  return [...useProblems, ...nameProblems, ...findTooManySecrets(uses)];
};
