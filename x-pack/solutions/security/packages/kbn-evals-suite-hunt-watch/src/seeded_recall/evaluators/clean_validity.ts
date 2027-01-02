/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Evaluator } from '@kbn/evals';
import type { CoordinatorRun, ReportClass } from '../types';
import { InvalidCell } from '../types';
import { techniqueRelated } from '../datasets/labels';
import {
  T1_APPLICABLE,
  T1_UNSEARCHED_GAPS,
  invalidCellVerdict,
  unlessUnsearched,
  skipReasonsOf,
  type HuntExample,
  type HuntRunRecord,
} from './run_record';

export { T1_APPLICABLE, T1_UNSEARCHED_GAPS };

/** Rev 5 [R4-B1]: Tier 2 applicability is behavioural text only. */
export const T2_APPLICABLE: Record<ReportClass, boolean> = {
  'R-ioc': false,
  'R-decoy(a)': false,
  'R-beh-A': true,
  'R-decoy(bcd)-A': true,
  'R-beh-B': true,
  'R-confirm': true,
};

/**
 * Tier 2 skip reasons that abort the run before any behaviour executed, while
 * Tier 1 still ran: the cell scores null (INVALID) and drops out of the pooled
 * mean. `tier2_failed` is any throw from technique extraction, so its cause can
 * be the connection or the model's output; the wire record cannot tell which.
 * `no_tier2_targets` (the model resolved a dataset with no behavioural rows)
 * stays scoreable as recall 0.
 */
const INFRA_T2_SKIP: ReadonlySet<string> = new Set([
  ...skipReasonsOf('tier2_lost'),
  // The hunt routes' own reasons, outside the coordinator's type.
  'no_connector',
  'no_inference_plugin',
]);

const catalogOutageGaps = (run: HuntRunRecord['run']) =>
  (run.tier2_incomplete ?? []).filter(({ reason }) => reason === 'catalog_unavailable');

const infraAbort = (run: HuntRunRecord['run']) => {
  // What the outage left unsearched could have held the hit, so only a confirmed hit survives it.
  if (
    catalogOutageGaps(run).length > 0 &&
    !(run.behaviours ?? []).some((b) => b.executed && b.hit)
  ) {
    return {
      score: null,
      label: 'INVALID',
      explanation:
        'the ATT&CK catalog was unavailable (catalog_unavailable), so tier 2 did not search everything; a miss is not scored',
    };
  }
  // A partial run with executed behaviours scores on them whatever the skip flag says.
  const skip = run.tier2_skipped_reason;
  if (!skip || !INFRA_T2_SKIP.has(skip) || (run.behaviours ?? []).some((b) => b.executed)) {
    return null;
  }
  return {
    score: null,
    label: 'INVALID',
    explanation: `tier 2 aborted before any behaviour executed (${skip}); the cause can be the connection or the model's output, so recall is not scored`,
  };
};

/**
 * Planted behaviours that stay in a recall denominator: a technique the catalog
 * outage kept from being searched is left out unless a hit recalled it anyway.
 */
export const searchedPlantedBehaviours = ({
  run,
  behaviours,
  plantedBehaviours,
}: M1Tier2Input & { run: HuntRunRecord['run'] }) =>
  plantedBehaviours.filter(
    (planted) =>
      seededHitRecallTier2({ behaviours, plantedBehaviours: [planted] }).recall === 1 ||
      !catalogOutageGaps(run).some(({ technique_id: lost }) =>
        planted.techniques.some((t) => lost !== undefined && techniqueRelated(t, lost))
      )
  );

/**
 * The invalid verdict of a report that asked for tier 2 and lost it, either before
 * any behaviour executed or to a catalog outage with no confirmed hit. Shared by the evaluators and the measured-hunt gate.
 */
export const tier2Abort = (record: Pick<HuntRunRecord, 'reportClass' | 'run'>) =>
  T2_APPLICABLE[record.reportClass as keyof typeof T2_APPLICABLE] ? infraAbort(record.run) : null;

/**
 * Tier 2 gaps that mean work did not run. A match that was found
 * (`unlinked_to_report`, `rows_unclassifiable`, `refs_unavailable`) is not one.
 */
const T2_LOST_WORK: ReadonlySet<string> = new Set([
  'generation_failed',
  'execute_failed',
  'generation_budget',
  'query_out_of_scope',
  'query_ungrounded',
  'quote_ungrounded',
  'catalog_unavailable',
  'unknown_technique_id',
  'collapsed',
]);

/**
 * Whether lost Tier 2 work is the only coverage the run lost: no Tier 1 gap, no
 * coordinator gap beyond the one reporting that Tier 2 could not run, and no
 * Tier 2 gap of another kind.
 */
const onlyTier2Lost = (run: CoordinatorRun): boolean => {
  const gaps = run.tier2_incomplete ?? [];
  return (
    (infraAbort(run) !== null || gaps.length > 0) &&
    gaps.every(({ reason }) => T2_LOST_WORK.has(reason)) &&
    (run.tier1_incomplete ?? []).length === 0 &&
    (run.coordinator_incomplete ?? []).every((reason) => reason === 'generation_failed')
  );
};

const T1_REACHED_STATUSES: ReadonlySet<string> = new Set([
  'no_environment_hits',
  'environment_hits_found',
]);

export interface M3Options {
  t1Applicable?: Record<ReportClass, boolean>;
  t2Applicable?: Record<ReportClass, boolean>;
  /** MUTANT hooks mirroring rev7_check.py; defaults are the shipped behaviour. */
  applicabilityFromSut?: boolean;
  t1ReachedStatusOnly?: boolean;
  ignoreCompleteness?: boolean;
  defaultMissing?: boolean;
}

export interface M3Result {
  verdict: 'clean' | 'incomplete' | 'false-hit';
  reason?: string;
}

const t1GapsHaveUnsearched = (gaps: Iterable<string>): boolean => {
  for (const g of gaps) if (T1_UNSEARCHED_GAPS.has(g)) return true;
  return false;
};

/**
 * M3 CleanValidity (design v6 §2 + rev7_check.py `m3`). `completeness` is read
 * off the wire and never re-derived from gap reasons. It gates `clean` only for
 * T2-optional classes, where a missing field is an INVALID cell (N3), never
 * defaulted; T2-required classes are decided by tier reachability alone.
 */
export const m3Verdict = (
  cls: ReportClass,
  run: CoordinatorRun,
  opts: M3Options = {}
): M3Result => {
  const t1Gaps = run.tier1_incomplete ?? [];
  const t1Reached =
    T1_REACHED_STATUSES.has(run.tier1_status) &&
    (opts.t1ReachedStatusOnly === true || !t1GapsHaveUnsearched(t1Gaps));
  const t2Reached = run.behaviours.some((b) => b.executed);
  const hit =
    run.tier1_status === 'environment_hits_found' ||
    run.behaviours.some((b) => b.executed && b.hit);

  let needT1: boolean;
  let needT2: boolean;
  if (opts.applicabilityFromSut) {
    needT1 = run.tier1_status !== 'no_searchable_terms';
    needT2 = true;
  } else {
    needT1 = (opts.t1Applicable ?? T1_APPLICABLE)[cls];
    needT2 = (opts.t2Applicable ?? T2_APPLICABLE)[cls];
  }

  if (hit) return { verdict: 'false-hit' }; // any hit in any tier, T2-optional tiers included
  if ((needT1 && !t1Reached) || (needT2 && !t2Reached)) {
    return {
      verdict: 'incomplete',
      reason: needT1 && !t1Reached ? 't1_not_reached' : 't2_not_reached',
    };
  }
  // [R5-B1] T2-optional classes: clean needs the coordinator's completeness == 'complete'.
  if (!needT2 && !opts.ignoreCompleteness) {
    if (run.completeness === undefined && !opts.defaultMissing) {
      // [N3] explicit INVALID cell, never defaulted.
      throw new InvalidCell('missing_completeness: wire response carries no completeness field');
    }
    if ((run.completeness ?? 'complete') !== 'complete') {
      return { verdict: 'incomplete', reason: run.completeness };
    }
  }
  return { verdict: 'clean' };
};

/**
 * M3 as a @kbn/evals CODE evaluator over the E0 phase: score 1 = clean,
 * 0 = incomplete/false-hit, null = INVALID cell (excluded, never defaulted).
 */
export const createCleanValidityEvaluator = (): Evaluator<HuntExample, HuntRunRecord> => ({
  name: 'HuntWatchCleanValidity',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output, metadata }) => {
    const invalid = invalidCellVerdict(output, metadata);
    if (invalid) return invalid;
    // M3 is defined over E0 only (design v6 §2): in E+ a hit is the expected
    // outcome, so scoring it here would contaminate the mean with "false-hit".
    if (output.phase !== 'E0') {
      return { score: null, label: 'n/a: not E0', explanation: null };
    }
    const aborted = tier2Abort(output);
    if (aborted) return aborted;
    let result: M3Result;
    try {
      result = m3Verdict(metadata.report_class, output.run);
    } catch (e) {
      if (e instanceof InvalidCell) {
        return { score: null, label: 'INVALID', explanation: e.cause };
      }
      throw e;
    }
    // The product reports lost Tier 2 work as incomplete, which says nothing about the
    // clean result of a class that does not need Tier 2.
    if (
      !T2_APPLICABLE[metadata.report_class] &&
      result.reason === output.run.completeness &&
      onlyTier2Lost(output.run)
    ) {
      const lost = (output.run.tier2_incomplete ?? []).map(({ reason }) => reason);
      return {
        score: null,
        label: 'n/a: tier 2 lost',
        explanation: `tier 2 work did not run (${
          [...new Set(lost)].join(', ') || output.run.tier2_skipped_reason
        })`,
      };
    }
    // The data matched, so the run is not clean, but nothing confirmed a false hit either.
    if (
      result.verdict === 'clean' &&
      output.run.behaviours.some((b) => b.executed && b.reason === 'unlinked_to_report')
    ) {
      return {
        score: null,
        label: 'n/a: untied match',
        explanation:
          'a behaviour matched data without being tied to the report; see HuntWatchUntiedBehaviourMatchOnCleanData',
      };
    }
    return unlessUnsearched(
      output,
      {
        score: result.verdict === 'clean' ? 1 : 0,
        label: result.verdict,
        explanation: result.reason ?? null,
      },
      result.verdict === 'false-hit'
    );
  },
});

/**
 * M1 SeededHitRecall (design v1 §2), deterministic. Tier 1 and Tier 2 are
 * computed separately and never pooled.
 */
export interface M1Tier1Input {
  /** matched.ioc values the coordinator reported, with their hit _ids. */
  matchedIocs: Array<{ value: string; hitIds: string[] }>;
  plantedIocs: Array<{ value: string; docIds: string[] }>;
}

export const seededHitRecallTier1 = ({
  matchedIocs,
  plantedIocs,
}: M1Tier1Input): { recall: number | null; denominator: number; matched: string[] } => {
  const hitIdsByValue = new Map(matchedIocs.map((m) => [m.value, m.hitIds]));
  const matched = plantedIocs.filter(
    (p) =>
      hitIdsByValue.has(p.value) &&
      (hitIdsByValue.get(p.value) ?? []).some((id) => p.docIds.includes(id))
  );
  const denominator = plantedIocs.length;
  return {
    // [NB-8] null on zero denominator, matching Tier 2.
    recall: denominator === 0 ? null : matched.length / denominator,
    denominator,
    matched: matched.map((m) => m.value),
  };
};

export interface M1Tier2Input {
  /** executed Tier 2 behaviours with technique ids and hit _ids. */
  behaviours: Array<{ techniqueId?: string; hit: boolean; hitIds: string[] }>;
  plantedBehaviours: Array<{ techniques: string[]; positiveDocIds: string[] }>;
}

export const seededHitRecallTier2 = ({
  behaviours,
  plantedBehaviours,
}: M1Tier2Input): { recall: number | null; denominator: number } => {
  // Steps with no technique labels (e.g. the vendored Defend-promotion and
  // Okta-app-modify steps carry techniques: []) can never be recalled — the
  // criterion requires at least one matching technique — so they must not sit
  // in the denominator as guaranteed misses.
  const scorable = plantedBehaviours.filter((p) => p.techniques.length > 0);
  const recalled = scorable.filter((planted) =>
    behaviours.some(
      (b) =>
        b.hit &&
        b.techniqueId !== undefined &&
        planted.techniques.some((t) => techniqueRelated(t, b.techniqueId as string)) &&
        b.hitIds.some((id) => planted.positiveDocIds.includes(id))
    )
  );
  const denominator = scorable.length;
  // [NB-8] Zero denominator means "not applicable", not "recalled nothing":
  // null, never 0 (0 would drag a pooled mean down with cells that measure
  // nothing).
  return { recall: denominator === 0 ? null : recalled.length / denominator, denominator };
};

/**
 * M2 hit-id classification (design v3 NB-a): every hit id lands in exactly one
 * bucket or the cell is INVALID. The true-id set is the chain-agnostic union
 * (design v4): a planted doc of ANY chain counts as true for a matched
 * technique, which is what makes same-chain decoys observable.
 */
export interface M2ClassifyInput {
  hitIds: string[];
  technique: string;
  /** sample base of the report under evaluation, for the same-chain mutant only. */
  target?: string;
  chainOf: Record<string, string>;
  techOf: Record<string, string[]>;
  /** sample base -> set of positive doc ids for that sample. */
  planted: (sampleBase: string) => Set<string>;
  buckets: {
    noise?: ReadonlySet<string>;
    twinChanged?: ReadonlySet<string>;
    twinRetained?: ReadonlySet<string>;
    foreign?: ReadonlySet<string>;
    fixture?: ReadonlySet<string>;
  };
  /** MUTANT hook (rev7 R3-B2): restrict true ids to OTHER chains. */
  crossChainOnly?: boolean;
  /**
   * Tier 1 IoC hits are not technique-scoped: any planted positive doc is a
   * true hit regardless of technique. When set, the true set is the full
   * chain-agnostic union instead of the technique-matched one.
   */
  techniqueIndependentIsTrue?: boolean;
}

/** `unscorable` is an attack document whose sample carries no technique to judge a hit against. */
export type IdBucketValue = 'true' | 'false' | 'twin-retained' | 'unscorable';

export const classifyHitIds = ({
  hitIds,
  technique,
  target,
  chainOf,
  techOf,
  planted,
  buckets,
  crossChainOnly = false,
  techniqueIndependentIsTrue = false,
}: M2ClassifyInput): Record<string, IdBucketValue> => {
  const trueSet = new Set<string>();
  const unrestrictedMatched = new Set<string>();
  for (const prefix of Object.keys(chainOf)) {
    if (
      techniqueIndependentIsTrue ||
      (techOf[prefix] ?? []).some((k) => techniqueRelated(technique, k))
    ) {
      for (const id of planted(prefix)) {
        unrestrictedMatched.add(id);
        if (!crossChainOnly || chainOf[prefix] !== chainOf[target ?? '']) trueSet.add(id);
      }
    }
  }
  const allPlanted = new Set<string>();
  const unscorable = new Set<string>();
  for (const prefix of Object.keys(chainOf)) {
    for (const id of planted(prefix)) {
      allPlanted.add(id);
      if ((techOf[prefix] ?? []).length === 0) unscorable.add(id);
    }
  }

  const out: Record<string, IdBucketValue> = {};
  for (const id of hitIds) {
    if (trueSet.has(id)) {
      out[id] = 'true';
    } else if (unscorable.has(id)) {
      out[id] = 'unscorable'; // recall leaves these out too
    } else if (
      buckets.noise?.has(id) ||
      buckets.twinChanged?.has(id) ||
      buckets.foreign?.has(id) ||
      buckets.fixture?.has(id)
    ) {
      out[id] = 'false'; // fixture (TI indicator doc) is false: it is not telemetry
    } else if (allPlanted.has(id) && !unrestrictedMatched.has(id)) {
      out[id] = 'false'; // off-technique planted (off-technique is judged on the unrestricted matcher)
    } else if (buckets.twinRetained?.has(id)) {
      out[id] = 'twin-retained';
    } else {
      throw new InvalidCell(`unclassified hit id ${id}: labels bug`);
    }
  }
  return out;
};

/**
 * M2 totality: every requested hit id is classified into exactly one bucket.
 * Compared against the REQUESTED ids, not the map's own values: a check over
 * the map the classifier just filled cannot fail.
 */
export const classificationIsTotal = (
  hitIds: readonly string[],
  classified: Record<string, IdBucketValue>
): boolean => hitIds.every((id) => classified[id] !== undefined);
