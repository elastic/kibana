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
}

const RULE_ID_BY_USE_PROBLEM: Readonly<Record<SecretUseProblem, WorkflowValidationRuleId>> = {
  misplaced: 'secretMisplaced',
  anchored: 'secretInAnchor',
  transformed: 'secretTransformed',
};

// At the use that adds a name past the limit, so that the editor has a place to mark.
const findTooManySecrets = (uses: readonly SecretUse[]): SecretProblem[] => {
  const names = new Set<string>();
  let firstUseOverLimit: SecretUse | undefined;
  for (const use of uses) {
    for (const name of use.names) {
      names.add(name);
      if (names.size > SECRETS_MAX_PER_RESOLVE && !firstUseOverLimit) {
        firstUseOverLimit = use;
      }
    }
  }
  if (!firstUseOverLimit) {
    return [];
  }
  return [
    {
      ruleId: 'tooManySecrets',
      message: describeTooManySecrets({ count: names.size, max: SECRETS_MAX_PER_RESOLVE }),
      use: firstUseOverLimit,
    },
  ];
};

/**
 * Every secret rule a workflow breaks: a secret used where or how it may not be, a name that cannot
 * be a secret's, and more secrets than a run can read. A name that matches no secret is not one of
 * them, because the secret can be created after the workflow is saved.
 */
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
      }))
  );

  return [...useProblems, ...nameProblems, ...findTooManySecrets(uses)];
};
