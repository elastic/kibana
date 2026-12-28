/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import { unmeasuredResult } from './evaluators';
import { redactCredentials, type RuleTuningVerdict } from './workflow_task';

export interface JudgeFailure {
  fixtureId: string;
  judge: string;
  reason: string;
}

/**
 * The criteria evaluator writes the whole input, output and metadata of an example into the
 * judge prompt. This hands it the seeded evidence and the proposal only, so the judge can check
 * the rationale against the data and cannot see the expected answer.
 *
 * A judge call that throws yields no score and is handed to `onFailure`, so the other examples
 * still run and `assertRunMeasured` fails the run at the end.
 */
export const createTuningQualityJudge = ({
  base,
  evidenceFor,
  onFailure,
}: {
  base: Evaluator;
  evidenceFor: (fixtureId: string) => unknown;
  onFailure: (failure: JudgeFailure) => void;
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
    const { fixtureId } = input as { fixtureId: string };
    try {
      return await base.evaluate({
        input: evidenceFor(fixtureId) as Record<string, unknown>,
        output: proposal,
        expected: null,
        metadata: {},
      });
    } catch (error) {
      const reason = redactCredentials(error instanceof Error ? error.message : String(error));
      onFailure({ fixtureId, judge: 'TuningQuality', reason });
      return { score: null, label: 'judge-failed', explanation: reason };
    }
  },
});
