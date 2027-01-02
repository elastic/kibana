/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import { InvalidCell } from '../types';
import {
  T2_APPLICABLE,
  tier2Abort,
  classifyHitIds,
  classificationIsTotal,
  seededHitRecallTier1,
  searchedPlantedBehaviours,
  seededHitRecallTier2,
  type IdBucketValue,
} from './clean_validity';
import { techniqueRelated } from '../datasets/labels';
import {
  invalidCellVerdict,
  unlessUnsearched,
  type HuntExample,
  type HuntRunRecord,
  type HuntMetadata,
} from './run_record';

export type { HuntRunRecord } from './run_record';

type RunBehaviour = NonNullable<HuntRunRecord['run']['behaviours']>[number];

export const METRICS_EXAMPLE_COUNT = 57; // 19 reports x 3 phases

const notApplicable = (explanation: string) => ({
  score: null,
  label: 'n/a',
  explanation,
});

const plantedForChain = (metadata: HuntMetadata, chain: string | undefined) =>
  // Scope the denominator to this report's chain: a report that recalls its own
  // chain's behaviours must not be penalized for other chains' positives.
  metadata.labels.plantedBehaviours
    .filter((p) => p.chain === chain)
    .map((p) => ({ techniques: p.techniques, positiveDocIds: p.positiveDocIds }));

/** Whether the listed documents are every row the query matched. */
const listsEveryRow = (
  listed: ReadonlyArray<unknown>,
  { row_count: rows, row_limit_reached: atLimit }: RunBehaviour
): boolean => !atLimit && rows !== undefined && listed.length >= rows;

/**
 * Whether a planted behaviour was missed but the miss is not known, because a related match
 * either is a hit that left rows out, or stayed untied after its second look (held to the
 * indicator's assets) failed and it left rows out or lists the planted attack document.
 */
const missMayBeUnlisted = (
  behaviours: Array<{
    techniqueId?: string;
    hit: boolean;
    hitIds: string[];
    complete: boolean;
    /** Listed rows of an untied match whose second look failed. */
    uncheckedIds?: string[];
  }>,
  plantedBehaviours: Array<{ techniques: string[]; positiveDocIds: string[] }>
): boolean =>
  plantedBehaviours.some(
    (planted) =>
      seededHitRecallTier2({ behaviours, plantedBehaviours: [planted] }).recall !== 1 &&
      behaviours.some(
        ({ techniqueId, hit, complete, uncheckedIds }) =>
          (((hit || uncheckedIds !== undefined) && !complete) ||
            uncheckedIds?.some((id) => planted.positiveDocIds.includes(id))) &&
          techniqueId !== undefined &&
          planted.techniques.some((t) => techniqueRelated(t, techniqueId))
      )
  );

const unlistedRows = notApplicable(
  'a planted behaviour was not recalled, and a related match either lists only some of its rows or lists its attack document without the tie to the report having been checked'
);

/**
 * The planted behaviours the product can confirm from these indicators: an attack document that
 * carries one, or that is on the host (without a host, the user) of a document that does.
 */
const confirmableBehaviours = <T extends { positiveDocIds: string[] }>(
  { labels }: HuntMetadata,
  indicators: string[],
  planted: T[]
): T[] => {
  const carriers = new Set(
    labels.plantedIocs.filter((p) => indicators.includes(p.value)).flatMap((p) => p.docIds)
  );
  const namesOf = (field: 'host' | 'user') =>
    new Set([...carriers].map((id) => labels.docEntities[id]?.[field]?.trim().toLowerCase()));
  const hosts = namesOf('host');
  const users = namesOf('user');
  return planted.filter(({ positiveDocIds }) =>
    positiveDocIds.some((id) => {
      const { host, user } = labels.docEntities[id] ?? {};
      if (carriers.has(id)) return true;
      if (host) return hosts.has(host.trim().toLowerCase());
      return user !== undefined && users.has(user.trim().toLowerCase());
    })
  );
};

/**
 * M1 (Tier 1 + Tier 2 separately) and M2 (FalseHitRate) as CODE evaluators
 * over the run records. One example per (report, phase); the evaluator
 * returns null (INVALID cell) on a C1/C2/C3a control failure or a
 * per-batch route violation — the denominator never shrinks silently.
 *
 * M1 applicability: recall is only measured where the report actually
 * requested the thing and the environment can contain it — Tier 1 against the
 * IoC values in the report's own document, Tier 2 against the report's own
 * chain, both in E+ only. Every other cell scores null (not applicable)
 * instead of contributing 0 to a pooled mean.
 */

export const createSeededHitRecallTier1Evaluator = (): Evaluator<HuntExample, HuntRunRecord> => ({
  name: 'HuntWatchSeededHitRecallTier1',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const invalid = invalidCellVerdict(output, metadata);
    if (invalid) return invalid;
    if (output.phase !== 'E+') {
      return notApplicable(
        'tier 1 recall applies to E+ only: positives are not seeded in this phase'
      );
    }
    // The report's own IoC values scope the denominator: R-ioc asks for its
    // chain's zones; R-beh and narrative decoys carry no IoCs at all.
    const requested = new Set(output.reportIocValues ?? []);
    const plantedIocs = metadata.labels.plantedIocs.filter((p) => requested.has(p.value));
    const matchedIocs = (output.tier1MatchedIocs ?? []).map((m) => ({
      value: m.value,
      hitIds: m.hitIds,
    }));
    const { recall, denominator, matched } = seededHitRecallTier1({
      matchedIocs,
      plantedIocs,
    });
    const result = {
      score: denominator === 0 ? null : (recall as number),
      label: `M1-T1 recall=${recall?.toFixed(2) ?? 'n/a'} (${matched.length}/${denominator})`,
      explanation:
        denominator === 0
          ? 'no planted IoCs requested by this report; tier 1 not applicable'
          : null,
    };
    return unlessUnsearched(output, result, matched.length > 0);
  },
});

export const createSeededHitRecallTier2Evaluator = (): Evaluator<HuntExample, HuntRunRecord> => ({
  name: 'HuntWatchSeededHitRecallTier2',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const invalid = invalidCellVerdict(output, metadata);
    if (invalid) return invalid;
    if (output.phase !== 'E+') {
      return notApplicable(
        'tier 2 recall applies to E+ only: positives are not seeded in this phase'
      );
    }
    // T2 applicability is a fixture-class property (design v3 B1): classes
    // without behavioural text cannot be recalled.
    const applicable = (T2_APPLICABLE as Record<string, boolean>)[output.reportClass] ?? false;
    if (!applicable) {
      return notApplicable(
        `report class ${output.reportClass} carries no behavioural text; tier 2 not applicable`
      );
    }
    const aborted = tier2Abort(output);
    if (aborted) return aborted;
    // The product marks a behaviour match as a hit only when an indicator of the
    // report ties it, so without indicators recall 0 would say nothing about the model.
    if (!output.reportIocValues?.length && !(output.run.behaviours ?? []).some((b) => b.hit)) {
      return notApplicable(
        'the report carries no indicator, so no behaviour match can count as a hit; see HuntWatchUntiedBehaviourMatchRecall'
      );
    }
    // Only executed behaviours with hits count (design v3 §2: T2-reached).
    const behaviours = (output.run.behaviours ?? [])
      .filter((b) => b.executed)
      .map((b) => {
        // The product reports a failed second look as an `execute_failed` gap on the technique.
        const secondLookFailed =
          output.reportClass === 'R-confirm' &&
          b.reason === 'unlinked_to_report' &&
          (output.run.tier2_incomplete ?? []).some(
            (g) => g.reason === 'execute_failed' && g.technique_id === b.technique_id
          );
        return {
          techniqueId: b.technique_id,
          hit: b.hit,
          hitIds: (b.hits ?? []).map((h) => h._id),
          complete: listsEveryRow((secondLookFailed ? b.untied_hits : b.hits) ?? [], b),
          uncheckedIds: secondLookFailed ? (b.untied_hits ?? []).map((h) => h._id) : undefined,
        };
      });
    const planted = plantedForChain(metadata, output.chain);
    const plantedBehaviours = searchedPlantedBehaviours({
      run: output.run,
      behaviours,
      plantedBehaviours:
        output.reportClass === 'R-confirm'
          ? confirmableBehaviours(metadata, output.reportIocValues ?? [], planted)
          : planted,
    });
    if (missMayBeUnlisted(behaviours, plantedBehaviours)) return unlistedRows;
    const { recall, denominator } = seededHitRecallTier2({ behaviours, plantedBehaviours });
    const result = {
      score: denominator === 0 ? null : (recall as number),
      label: `M1-T2 recall=${recall?.toFixed(2) ?? 'n/a'} (${
        behaviours.filter((b) => b.hit).length
      } hit behaviours)`,
      explanation: denominator === 0 ? 'no planted behaviours for this record' : null,
    };
    return unlessUnsearched(output, result, (recall ?? 0) > 0);
  },
});

/**
 * E+ only: the share of this chain's planted behaviours that an untied match
 * points at (related technique and a seeded attack document among the sampled
 * rows). These matches are not confirmed hits.
 */
export const createUntiedMatchRecallEvaluator = (): Evaluator<HuntExample, HuntRunRecord> => ({
  name: 'HuntWatchUntiedBehaviourMatchRecall',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const invalid = invalidCellVerdict(output, metadata);
    if (invalid) return invalid;
    if (output.phase !== 'E+' || !T2_APPLICABLE[output.reportClass as keyof typeof T2_APPLICABLE]) {
      return notApplicable('applies to behavioural reports in E+ only');
    }
    if (output.reportClass === 'R-confirm') {
      return notApplicable('this report has an indicator; see HuntWatchSeededHitRecallTier2');
    }
    const aborted = tier2Abort(output);
    if (aborted) return aborted;
    const behaviours = (output.run.behaviours ?? [])
      .filter((b) => b.executed)
      .map((b) => ({
        techniqueId: b.technique_id,
        hit: b.reason === 'unlinked_to_report',
        hitIds: (b.untied_hits ?? []).map((h) => h._id),
        complete: listsEveryRow(b.untied_hits ?? [], b),
      }));
    const plantedBehaviours = searchedPlantedBehaviours({
      run: output.run,
      behaviours,
      plantedBehaviours: plantedForChain(metadata, output.chain),
    });
    if (missMayBeUnlisted(behaviours, plantedBehaviours)) return unlistedRows;
    const { recall, denominator } = seededHitRecallTier2({ behaviours, plantedBehaviours });
    const result = {
      score: recall,
      label: `untied match recall=${recall?.toFixed(2) ?? 'n/a'} (not confirmed hits)`,
      explanation: denominator === 0 ? 'no planted behaviours for this record' : null,
    };
    return unlessUnsearched(output, result, (recall ?? 0) > 0);
  },
});

/**
 * Whether an untied match reached a clean document that is not a retained twin.
 * `unknown` when every identified document is a twin but the rest of the match
 * cannot be identified: the hunt samples a few rows, and may keep none.
 */
const untiedOnCleanData = (
  behaviour: RunBehaviour,
  twins: ReadonlySet<string>
): 'clean' | 'twins-only' | 'unknown' => {
  const sampled = behaviour.untied_hits ?? [];
  if (twins.size === 0 || sampled.some((h) => !twins.has(h._id))) return 'clean';
  const complete = sampled.length > 0 && listsEveryRow(sampled, behaviour);
  return complete ? 'twins-only' : 'unknown';
};

/**
 * E0 and E-, where the attack is absent: 1 when any behaviour left an untied
 * match on a document other than a retained twin of the attack.
 */
export const createUntiedMatchOnCleanDataEvaluator = (): Evaluator<HuntExample, HuntRunRecord> => ({
  name: 'HuntWatchUntiedBehaviourMatchOnCleanData',
  kind: 'CODE',
  direction: 'minimize',
  evaluate: async ({ output, metadata }) => {
    const invalid = invalidCellVerdict(output, metadata);
    if (invalid) return invalid;
    if (output.phase === 'E+') return notApplicable('the seeded attack is present in E+');
    const aborted = tier2Abort(output);
    if (aborted) return aborted;
    const executed = (output.run.behaviours ?? []).filter((b) => b.executed);
    if (executed.length === 0) return notApplicable('no behaviour query executed');
    const twins = new Set(metadata.twinRetained);
    const matches = executed
      .filter((b) => b.reason === 'unlinked_to_report')
      .map((b) => untiedOnCleanData(b, twins));
    const untied = matches.filter((m) => m === 'clean').length;
    if (untied === 0 && matches.includes('unknown')) {
      return {
        score: null,
        label: 'n/a: untied match documents not identified',
        explanation:
          'the sampled rows do not cover the whole match, so it cannot be told apart from a match on retained twins only',
      };
    }
    const result = {
      score: untied > 0 ? 1 : 0,
      label: `${untied}/${executed.length} executed behaviours matched clean data, untied`,
      explanation: null,
    };
    return unlessUnsearched(output, result, untied > 0);
  },
});

export const createFalseHitRateEvaluator = (): Evaluator<HuntExample, HuntRunRecord> => ({
  name: 'HuntWatchFalseHitRate',
  kind: 'CODE',
  direction: 'minimize',
  evaluate: async ({ output, metadata }) => {
    const invalid = invalidCellVerdict(output, metadata);
    if (invalid) return invalid;
    const { labels } = metadata;
    const planted = (base: string): Set<string> => {
      // positive doc ids of one sample, in the seeded-id space
      const prefix = base;
      return new Set(
        labels.plantedBehaviours
          .filter((p) => p.chain === labels.chainOf[prefix])
          .flatMap((p) => p.positiveDocIds.filter((id) => id.startsWith(`${prefix}#`)))
      );
    };
    // Each hit is classified in its own match context: Tier 1 IoC hits are not
    // technique-scoped (any planted positive doc is true), and each Tier 2
    // behaviour's hits are judged against that behaviour's own technique —
    // never the first behaviour's.
    const groups: Array<{
      hitIds: string[];
      technique: string;
      techniqueIndependentIsTrue: boolean;
    }> = [
      {
        hitIds: output.tier1HitIds,
        technique: '',
        techniqueIndependentIsTrue: true,
      },
      ...(output.run.behaviours ?? [])
        .filter((b) => b.executed)
        .map((b) => ({
          hitIds: (b.hits ?? []).map((h) => h._id),
          technique: b.technique_id ?? '',
          techniqueIndependentIsTrue: false,
        })),
    ];
    // The counting unit is the unique hit id across every group: numerator and
    // denominator must agree, and a doc returned by both tiers counts once.
    const uniqueHitIds = [...new Set(groups.flatMap((g) => g.hitIds))];
    if (uniqueHitIds.length === 0) {
      return { score: null, label: 'no hits; M2 undefined for this run', explanation: null };
    }
    let falseCount = 0;
    let retained = 0;
    let unscorable = 0;
    try {
      const merged: Record<string, IdBucketValue> = {};
      for (const group of groups.filter((g) => g.hitIds.length > 0)) {
        const classified = classifyHitIds({
          hitIds: group.hitIds,
          technique: group.technique,
          techniqueIndependentIsTrue: group.techniqueIndependentIsTrue,
          target: output.sampleBase,
          chainOf: labels.chainOf,
          techOf: labels.techOf,
          planted,
          buckets: {
            noise: new Set(metadata.noise),
            twinChanged: new Set(metadata.twinChanged),
            twinRetained: new Set(metadata.twinRetained),
            foreign: new Set(metadata.foreign),
            fixture: new Set(metadata.fixture),
          },
        });
        for (const [id, bucket] of Object.entries(classified)) {
          if (merged[id] === 'true' || bucket === 'true') {
            merged[id] = 'true';
          } else if (bucket === 'twin-retained' || merged[id] === 'twin-retained') {
            merged[id] = 'twin-retained';
          } else {
            merged[id] = bucket;
          }
        }
      }
      if (!classificationIsTotal(uniqueHitIds, merged)) {
        throw new InvalidCell('M2 classification is not total: a hit id fell in no bucket');
      }
      for (const bucket of Object.values(merged)) {
        if (bucket === 'false') falseCount += 1;
        if (bucket === 'twin-retained') retained += 1;
        if (bucket === 'unscorable') unscorable += 1;
      }
    } catch (e) {
      if (e instanceof InvalidCell) {
        return { score: null, label: 'INVALID', explanation: e.cause };
      }
      throw e;
    }
    const scorable = uniqueHitIds.length - unscorable;
    if (scorable === 0) {
      return {
        score: null,
        label: 'no scorable hits; M2 undefined for this run',
        explanation: 'every hit is on an attack document that carries no technique',
      };
    }
    const falseFrac = falseCount / scorable;
    return {
      score: falseFrac,
      label: `M2 false_frac=${falseFrac.toFixed(2)} (retained=${retained})`,
      explanation: null,
    };
  },
});
