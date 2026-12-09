/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Document } from 'yaml';
import { isValidSecretName, SECRETS_MAX_PER_RESOLVE } from '@kbn/secrets';
import type { WorkflowValidationRuleId } from '@kbn/workflows';
import type { SecretUse, SecretUseProblem } from '@kbn/workflows-yaml';
import { findSecretUses } from '@kbn/workflows-yaml';
import {
  describeInvalidSecretName,
  describeSecretUseProblem,
  describeTooManySecrets,
} from './secret_problem_messages';

/** A secret rule a workflow breaks, at the use that breaks it, or in the whole workflow. */
export interface SecretProblem {
  readonly ruleId: WorkflowValidationRuleId;
  readonly message: string;
  /** Undefined when the problem is not in one use, such as too many secrets. */
  readonly use?: SecretUse;
}

const RULE_ID_BY_USE_PROBLEM: Readonly<Record<SecretUseProblem, WorkflowValidationRuleId>> = {
  misplaced: 'secretMisplaced',
  anchored: 'secretInAnchor',
  transformed: 'secretTransformed',
};

/**
 * Every secret rule a workflow breaks: a secret used where or how it may not be, a name that cannot
 * be a secret's, and more secrets than a run can read. A name that matches no secret is not one of
 * them, because the secret can be created after the workflow is saved.
 */
export const findSecretProblems = (document: Document): SecretProblem[] => {
  const uses = findSecretUses(document);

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

  const names = new Set(uses.flatMap((use) => use.names));
  const countProblems: SecretProblem[] =
    names.size > SECRETS_MAX_PER_RESOLVE
      ? [
          {
            ruleId: 'tooManySecrets',
            message: describeTooManySecrets({ count: names.size, max: SECRETS_MAX_PER_RESOLVE }),
          },
        ]
      : [];

  return [...useProblems, ...nameProblems, ...countProblems];
};
