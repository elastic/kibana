/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Evaluator } from '@kbn/evals';
import type { AttackDiscoveryDatasetExample, AttackDiscoveryTaskOutput } from '../types';
import type { AuditReferenceResolver } from '../audit_failure_classes/registry';
import { notApplicable, resolveAuditInputs } from './audit_evaluator_helpers';
import { POSITIVE_CONTROL_RECALL_THRESHOLD } from './audit_positive_control_recall_evaluator';

export const AUDIT_ATTACK_KEPT_WHOLE_EVALUATOR_NAME = 'AttackKeptWhole';

/**
 * Fails when one attack that spans several gold groups (`gold.keptTogether`, e.g. the two hosts of
 * a lateral-movement intrusion) comes back as separate discoveries, one per piece. Recall cannot
 * see this: the larger piece alone can already clear its threshold.
 *
 * For each kept-together set S, with U the union of its groups' alert ids:
 * - N/A when the discoveries together cite less than the recall threshold of U: the attack was
 *   not found, which `PositiveControlRecall` already reports.
 * - `whole` (1) when one discovery cites at least the threshold of U and at least one alert of
 *   every group in S.
 * - `split` (0) otherwise.
 * As in `PositiveControlRecall`, a discovery that also cites a group the gold forbids joining with
 * a group of S is ignored: merging the attack with noise is `ForbiddenJoin`'s failure. So
 * `[A+B+noise, A]` scores `split`: the clean discoveries do report the attack in pieces. A side
 * discovery next to one that covers the whole attack does not fail it. With several sets the score
 * is the lowest over the applicable ones. Discovery numbers in the explanation count only the
 * discoveries left after that filter.
 */
export const createAuditAttackKeptWholeEvaluator = (
  resolveReference?: AuditReferenceResolver
): Evaluator<AttackDiscoveryDatasetExample, AttackDiscoveryTaskOutput> => ({
  name: AUDIT_ATTACK_KEPT_WHOLE_EVALUATOR_NAME,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const resolved = resolveAuditInputs({ metadata, output, resolveReference });
    if ('result' in resolved) return resolved.result;

    const { gold, discoveries } = resolved;
    const sets = gold.keptTogether ?? [];
    if (sets.length === 0) return notApplicable('Scenario declares no kept-together groups.');

    const idsOf = (group: string): readonly string[] => gold.alertGroups[group] ?? [];
    const outcomes = sets.flatMap((set) => {
      const union = new Set(set.flatMap(idsOf));
      const partnerIds = new Set(
        gold.forbiddenCoCitation.flatMap(([left, right]) => {
          if (set.includes(left) && !set.includes(right)) return idsOf(right);
          return set.includes(right) && !set.includes(left) ? idsOf(left) : [];
        })
      );
      const clean = discoveries.filter(
        ({ alertIds }) => !alertIds.some((id) => partnerIds.has(id))
      );
      const citedIn = (alertIds: readonly string[]) => alertIds.filter((id) => union.has(id));
      const cited = new Set(clean.flatMap(({ alertIds }) => citedIn(alertIds)));
      if (cited.size < POSITIVE_CONTROL_RECALL_THRESHOLD * union.size) return [];

      const perGroup = (alertIds: readonly string[]) =>
        set.map((group) => ({
          group,
          count: new Set(alertIds.filter((id) => idsOf(group).includes(id))).size,
        }));
      const whole = clean.some(({ alertIds }) => {
        const counts = perGroup(alertIds);
        return (
          new Set(citedIn(alertIds)).size >= POSITIVE_CONTROL_RECALL_THRESHOLD * union.size &&
          counts.every(({ count }) => count > 0)
        );
      });
      const pieces = clean
        .filter(({ alertIds }) => citedIn(alertIds).length > 0)
        .map(({ alertIds }, index) => {
          const counts = perGroup(alertIds)
            .map(({ group, count }) => `${group}=${count}/${idsOf(group).length}`)
            .join(', ');
          return `discovery ${index + 1}: ${counts}`;
        });
      return [{ set, whole, pieces }];
    });

    if (outcomes.length === 0) {
      return notApplicable('The attack was not found, so there is nothing to keep whole.');
    }
    const split = outcomes.filter(({ whole }) => !whole);
    return {
      score: split.length === 0 ? 1 : 0,
      label: split.length === 0 ? 'whole' : 'split',
      explanation:
        split.length === 0
          ? `One discovery covers each kept-together set (${outcomes
              .map(({ set }) => set.join('+'))
              .join('; ')})`
          : split
              .map(
                ({ set, pieces }) =>
                  `${set.join('+')} split across ${pieces.length}: ${pieces.join('; ')}`
              )
              .join(' | '),
    };
  },
});
