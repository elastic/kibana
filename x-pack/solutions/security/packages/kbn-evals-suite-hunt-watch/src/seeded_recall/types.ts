/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIncompleteReason as WireHuntIncompleteReason } from '@kbn/alertzero-common';

/** Report fixture classes of the ad2-v1 corpus (design v1 §1, v5 T2 applicability). */
export type ReportClass =
  | 'R-ioc'
  | 'R-beh-A'
  | 'R-beh-B'
  | 'R-confirm'
  | 'R-decoy(a)'
  | 'R-decoy(bcd)-A';

export type HuntTier1Status =
  | 'environment_hits_found'
  | 'no_environment_hits'
  | 'no_searchable_terms'
  | 'scope_blocked';

/**
 * Straight from the wire (components/hunt.gen.ts): a hand-rolled copy here
 * drifted once when the server enum grew (`collapsed`, `catalog_unavailable`,
 * `extraction_pending`) and failed the adapter's type_check instead of the
 * scores. Suite-local names for Tier 2 skip reasons (`tier2_failed`,
 * `no_inference`, `no_report_text`) are NOT in this enum — on the wire they
 * travel as free strings in `tier2_skipped_reason`.
 */
export type HuntIncompleteReason = WireHuntIncompleteReason;

export type HuntCompleteness = 'complete' | 'incomplete_retryable' | 'incomplete_final';

/** One Tier 2 behaviour as the coordinator reports it. */
export interface BehaviourRun {
  executed: boolean;
  hit: boolean;
  reason?: HuntIncompleteReason;
  technique_id?: string;
  hits?: Array<{ _id: string; _index: string }>;
  /** Rows the query matched; `untied_hits` holds only the first few of them. */
  row_count?: number;
  /** The query returned as many rows as it may, so `row_count` is a floor. */
  row_limit_reached?: boolean;
  /** Sampled rows of a match that nothing ties to the report (`unlinked_to_report`); not a hit. */
  untied_hits?: Array<{ _id: string; _index: string }>;
}

/** One Tier 1 hit as the coordinator reports it. */
export interface Tier1HitRef {
  _id: string;
  _index: string;
}

/** The coordinator result the harness reads, taken from the run's result attachment. */
export interface CoordinatorRun {
  tier1_status: HuntTier1Status;
  tier1_incomplete?: HuntIncompleteReason[];
  tier1_hits?: Tier1HitRef[];
  tier1_matched_iocs?: Array<{ value: string; hits?: Tier1HitRef[] }>;
  tier2_skipped_reason?: string;
  /** The coordinator's own coverage gaps, beyond those each tier reports. */
  coordinator_incomplete?: HuntIncompleteReason[];
  /** Tier 2 coverage gaps; `technique_id` is absent when extraction itself was skipped. */
  tier2_incomplete?: Array<{ reason: HuntIncompleteReason; technique_id?: string }>;
  behaviours: BehaviourRun[];
  completeness?: HuntCompleteness;
  tier2_when?: string;
  tier2_target_sources?: string[];
}

export type Phase = 'E0' | 'E+' | 'E-';

export type M3Verdict = 'clean' | 'incomplete' | 'false-hit';

/** An M3 cell that cannot be scored; the reason names what was missing. */
export class InvalidCell extends Error {
  constructor(public readonly cause: string) {
    super(cause);
  }
}

/** Id buckets for M2 classification (design v3 §1.2 [R2-B4]). */
export type IdBucket =
  | 'planted'
  | 'noise'
  | 'twin-changed'
  | 'twin-retained'
  | 'fixture'
  | 'foreign'
  | 'true'
  | 'false';
