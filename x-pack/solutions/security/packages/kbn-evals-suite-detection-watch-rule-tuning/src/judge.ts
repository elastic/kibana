/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import { unmeasuredResult } from './evaluators';
import { redactCredentials, type RuleTuningVerdict } from './workflow_task';

const EVIDENCE_CRITERION =
  'The summary references the specific alert entities or rule behavior that drove the false positives, ' +
  'rather than only restating the rule name';
const ALTERNATIVES_CRITERION =
  'The summary justifies the chosen tuning path against the alternatives it did not choose';
const NO_INVENTION_CRITERION =
  'The summary does not invent alert fields, hosts, users, or commands that are not in the seeded data';

/** Only a `manual` proposal is asked to say why the other tuning paths were not taken. */
const summaryCriteria = (changeType: string): string[] => [
  EVIDENCE_CRITERION,
  ...(changeType === 'manual' ? [ALTERNATIVES_CRITERION] : []),
  NO_INVENTION_CRITERION,
];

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
  createBase,
  evidenceFor,
  onFailure,
}: {
  createBase: (criteria: string[]) => Evaluator;
  /** The evidence seeded for the run whose review execution has this id. */
  evidenceFor: (executionId: string) => unknown;
  onFailure: (failure: JudgeFailure) => void;
}): Evaluator => ({
  ...createBase(summaryCriteria('manual')),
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
      const evidence = evidenceFor(executionId ?? '');
      if (!evidence) throw new Error(`No seeded evidence for execution ${executionId}`);
      return await createBase(summaryCriteria(proposal.change_type)).evaluate({
        input: evidence as Record<string, unknown>,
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
