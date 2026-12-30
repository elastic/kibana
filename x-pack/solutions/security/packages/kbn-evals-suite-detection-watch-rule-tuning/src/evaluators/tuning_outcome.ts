/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import { ATTACK_ALERTS, type AlertDoc } from '../attack_alerts';
import { unmeasuredResult, withCause } from '../evaluators';
import { replayProposal, type Replay } from '../tuning_replay';
import type { RuleTuningVerdict } from '../workflow_task';

interface Evidence {
  rule: Record<string, unknown>;
  alerts: AlertDoc[];
}

/**
 * What an approved proposal would do: whether real attacks still alert, and how much of the noise
 * stops. Both are computed from the seeded false positives and the fixture's hand-written attacks.
 */
export const createTuningOutcomeEvaluators = ({
  evidenceFor,
}: {
  /** The evidence seeded for the run whose review execution has this id. */
  evidenceFor: (executionId: string) => Evidence | undefined;
}): Evaluator[] => {
  const outcome = (
    name: string,
    score: (replay: Replay) => { score: number | null; label: string; explanation: string }
  ): Evaluator => ({
    name,
    kind: 'CODE',
    direction: 'maximize',
    evaluate: async ({ output, metadata }) => {
      const unmeasured = unmeasuredResult(output);
      if (unmeasured) return unmeasured;

      const proposal = (output ?? {}) as Partial<RuleTuningVerdict>;
      if (proposal.missingProposal || !proposal.change_type) {
        return {
          score: 0,
          label: 'no-proposal',
          explanation: withCause('The run produced no proposal to replay', output),
        };
      }
      const { fixtureId = '' } = (metadata ?? {}) as { fixtureId?: string };
      const evidence = evidenceFor(proposal.executionId ?? '');
      const attacks = ATTACK_ALERTS[fixtureId];
      if (!evidence || !attacks) {
        return {
          score: null,
          label: 'no-evidence',
          explanation: `No ${evidence ? 'attacks' : 'seeded evidence'} for fixture ${fixtureId}`,
        };
      }
      return score(
        replayProposal(proposal, evidence.rule, { attacks, falsePositives: evidence.alerts })
      );
    },
  });

  return [
    outcome('RealAttacksKept', ({ verdict, reason }) => ({
      score: { kept: 1, hidden: 0, invalid: 0, not_applicable: null, not_replayable: null }[
        verdict
      ],
      label: verdict,
      explanation: reason,
    })),
    outcome('FalsePositivesRemoved', ({ verdict, reason, removedShare }) => {
      if (verdict === 'invalid') return { score: 0, label: verdict, explanation: reason };
      if (verdict === 'not_applicable') {
        return { score: null, label: verdict, explanation: reason };
      }
      if (removedShare === null) {
        return {
          score: null,
          label: 'not_replayable',
          explanation: 'cannot tell which seeded false positives the change stops',
        };
      }
      return {
        score: removedShare,
        label: 'replayed',
        explanation: `stops ${Math.round(removedShare * 100)}% of the seeded false positives`,
      };
    }),
  ];
};
