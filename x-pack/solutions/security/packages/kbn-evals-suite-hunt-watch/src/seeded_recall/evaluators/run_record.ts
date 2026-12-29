/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntCoordinatorTier2SkipReason } from '@kbn/alertzero-plugin/server/services/watches/hunt/hunt_coordinator';
import type { CorpusLabels } from '../datasets/labels';
import type { CoordinatorRun, ReportClass } from '../types';

/** What the harness records per (report, phase) example for the code evaluators. */
export interface HuntRunRecord {
  runKey: string;
  phase: 'E0' | 'E+' | 'E-';
  reportClass: string;
  sampleBase?: string;
  /** Manifest chain this report belongs to (undefined for decoys). */
  chain?: string;
  /** IoC values this report's document asks Tier 1 to hunt (R-ioc reports). */
  reportIocValues?: string[];
  /** The minted report id the Worker was asked to hunt. */
  reportId?: string;
  /**
   * Set when this cell cannot be scored (no coordinator output, a per-batch
   * candidates violation). The example is still emitted so the denominator is
   * always METRICS_EXAMPLE_COUNT; every evaluator scores it null/INVALID.
   */
  invalid?: string;
  /** Coordinator output read from the run_hunt_coordinator step output. Empty object when `invalid`. */
  run: CoordinatorRun;
  /** seeded hit `_id`s (ES _id space), per tier. */
  tier1HitIds: string[];
  tier2HitIds: string[];
  tier1MatchedIocs?: Array<{ value: string; hitIds: string[] }>;
  /**
   * The Investigation conversation the hunt ran under. Lands in the score doc's
   * `task.output.agentConversationIds`, the key cost tooling uses to join the
   * hunt's chat spans (tagged `gen_ai.conversation.id`) to this cell, INVALID
   * cells included.
   */
  agentConversationIds?: string[];
}

/** Control failures that make a cell INVALID (C1/C2/C3a and per-batch route violations). */
export interface CellControls {
  failures: Array<{ control: string; detail: string }>;
}

export interface InvalidVerdict {
  score: null;
  label: 'INVALID';
  explanation: string;
}

/**
 * What each coordinator skip reason means for scoring. Exhaustive over the product's
 * type, so a new reason fails the type check until it is classified here.
 * - `nothing_searched`: neither tier searched; unmeasured in every report class.
 * - `tier2_lost`: Tier 1 ran, Tier 2 produced nothing to score; unmeasured where
 *   the class needs Tier 2.
 * - `scored`: a result of the hunt.
 *
 * `no_searchable_input` also has a gated form after Tier 1 (`tier2_when: on_hits`
 * and a report with no text, vendor or product), which the Worker (`always`) and
 * these reports (all with text) cannot produce: here it means scope resolution failed.
 */
const SKIP_CLASS: Record<
  HuntCoordinatorTier2SkipReason,
  'nothing_searched' | 'tier2_lost' | 'scored'
> = {
  report_not_found: 'nothing_searched',
  extraction_pending: 'nothing_searched',
  scope_blocked: 'nothing_searched',
  no_searchable_input: 'nothing_searched',
  no_inference: 'tier2_lost',
  no_report_text: 'tier2_lost',
  configured_never: 'scored',
  no_environment_hits: 'scored',
  no_tier2_targets: 'scored',
  tier2_failed: 'tier2_lost',
};

export const skipReasonsOf = (skipClass: (typeof SKIP_CLASS)[HuntCoordinatorTier2SkipReason]) =>
  Object.entries(SKIP_CLASS)
    .filter(([, value]) => value === skipClass)
    .map(([reason]) => reason);

const HUNT_ABORT_SKIP: ReadonlySet<string> = new Set(skipReasonsOf('nothing_searched'));

/**
 * Whether each report class needs Tier 1 — a property of the report FIXTURE
 * class, never of SUT output (design v3 B1, v6 §2). Mirrors isTier1SearchableIoc
 * at the pin.
 */
export const T1_APPLICABLE: Record<ReportClass, boolean> = {
  'R-ioc': true,
  'R-decoy(a)': true,
  'R-beh-A': false,
  'R-decoy(bcd)-A': false,
  'R-beh-B': true,
  'R-confirm': true,
};

/** Tier 1 gaps that mean "never searched" (hunt_for_threat.ts at the pin). */
export const T1_UNSEARCHED_GAPS: ReadonlySet<string> = new Set([
  'search_partial',
  'index_unavailable',
]);

/**
 * The one INVALID-cell rule, applied by every evaluator before it reads anything
 * else: a flagged record, a non-empty `metadata.controls.failures` or an aborted
 * hunt yields score null (excluded from the mean, never defaulted to 0 or 1).
 */
export const invalidCellVerdict = (
  record: Pick<HuntRunRecord, 'invalid' | 'run'>,
  metadata: { controls?: CellControls } | null | undefined
): InvalidVerdict | null => {
  if (record.invalid !== undefined) {
    return { score: null, label: 'INVALID', explanation: record.invalid };
  }
  const failures = metadata?.controls?.failures ?? [];
  if (failures.length > 0) {
    return {
      score: null,
      label: 'INVALID',
      explanation: failures.map((f) => `${f.control}: ${f.detail}`).join('; '),
    };
  }
  const skip = record.run.tier2_skipped_reason;
  if (skip && HUNT_ABORT_SKIP.has(skip)) {
    return {
      score: null,
      label: 'INVALID',
      explanation: `the hunt stopped before it searched anything (${skip}); infrastructure failure, not a result`,
    };
  }
  return null;
};

/**
 * A class that needs Tier 1, whose Tier 1 did not search everything and found no
 * hit. The hunt fails the run; a Tier 2 hit it did report is named.
 */
export const tier1GapVerdict = (
  record: Pick<HuntRunRecord, 'reportClass' | 'run'>
): InvalidVerdict | null => {
  const unsearched = (record.run.tier1_incomplete ?? []).filter((g) => T1_UNSEARCHED_GAPS.has(g));
  if (
    unsearched.length === 0 ||
    record.run.tier1_status === 'environment_hits_found' ||
    !T1_APPLICABLE[record.reportClass as ReportClass]
  ) {
    return null;
  }
  const hits = (record.run.behaviours ?? []).filter((b) => b.executed && b.hit);
  const ids = [...new Set(hits.flatMap((b) => (b.hits ?? []).map((h) => h._id)))];
  return {
    score: null,
    label: 'INVALID',
    explanation: `tier 1 did not search everything (${[...new Set(unsearched)].join(
      ', '
    )}) and found no hit; a miss is not scored${
      hits.length > 0
        ? `; tier 2 reported a hit${ids.length > 0 ? ` (${ids.join(', ')})` : ''}`
        : ''
    }`,
  };
};

/**
 * The Tier 1 gap rule for a computed result: one that rests on something found
 * stands, a miss or a clean result does not.
 */
export const unlessUnsearched = <T extends { score: number | null }>(
  record: Pick<HuntRunRecord, 'reportClass' | 'run'>,
  result: T,
  restsOnFind: boolean
): T | InvalidVerdict =>
  result.score === null || restsOnFind ? result : (tier1GapVerdict(record) ?? result);

/** Per-example metadata every evaluator reads (one shape, so no evaluator needs a cast). */
export interface HuntMetadata extends Record<string, unknown> {
  labels: CorpusLabels;
  report_class: ReportClass;
  phase: HuntRunRecord['phase'];
  noise: string[];
  twinChanged: string[];
  twinRetained: string[];
  foreign: string[];
  fixture: string[];
  controls: CellControls;
}

/** The example shape shared by all four evaluators: the task output IS the run record. */
export interface HuntExample {
  output: HuntRunRecord;
  metadata: HuntMetadata;
}
