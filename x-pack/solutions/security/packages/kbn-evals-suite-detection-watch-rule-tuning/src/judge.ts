/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import { unmeasuredResult } from './evaluators';
import type { RuleTuningVerdict } from './workflow_task';

/**
 * The criteria evaluator writes the whole input, output and metadata of an example into the
 * judge prompt. This hands it the seeded evidence and the proposal only, so the judge can check
 * the rationale against the data and cannot see the expected answer.
 */
export const createTuningQualityJudge = ({
  base,
  evidenceFor,
}: {
  base: Evaluator;
  evidenceFor: (fixtureId: string) => unknown;
}): Evaluator => ({
  ...base,
  name: 'TuningQuality',
  evaluate: async ({ input, output }) => {
    const unmeasured = unmeasuredResult(output);
    if (unmeasured) return unmeasured;

    const { executionId, executionStatus, traceId, stepExecutions, missingProposal, ...proposal } =
      (output ?? {}) as Partial<RuleTuningVerdict>;
    if (missingProposal || !proposal.change_type) {
      return {
        score: 0,
        label: 'no-proposal',
        explanation: missingProposal ?? 'The run produced no proposal to judge',
      };
    }
    return base.evaluate({
      input: evidenceFor((input as { fixtureId: string }).fixtureId) as Record<string, unknown>,
      output: proposal,
      expected: null,
      metadata: {},
    });
  },
});
