/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';

/** Tier 1 (environment IOC search) statuses; mirrors the Hunt result schema in `@kbn/alertzero-common`. */
export type HuntTier1Status =
  | 'scope_blocked'
  | 'no_searchable_terms'
  | 'no_environment_hits'
  | 'environment_hits_found';

/** How the hunt reports a Behavior Hunt match that nothing ties to the report. */
export type HuntMatchOutcome = HuntUnlinkedMatchValidation['outcome'];

/** Run-level outcome labels from the Worker's `resolve_run_outcome` step. */
export type HuntRunOutcome = 'completed' | 'partial' | 'failed';

export type HuntCohort = 'golden' | 'hard' | 'canary' | 'holdout';

/**
 * Expected structural result for one report in a run. Scored by the CODE evaluators.
 *
 * Omission convention: an optional field a row leaves out is unpinned. Its evaluator returns
 * `N/A` and the judge is told the value is open. Absence is never implied by omission; it is
 * pinned explicitly (`pendingProposals: 0`, `sseAttachment: false`, `investigationStatus:
 * 'none'`), so a reader can tell "not measured" from "measured and expected to be nothing".
 */
export interface HuntReportExpectation {
  reportId: string;
  hasConfirmedHit: boolean;
  /** Tier 1 status. Omitted when the report is never hunted (blocked scope, unknown id). */
  tier1Status?: HuntTier1Status;
  /** Tiers that must be among the confirmed finding's `hit_sources`; `['tier2']` pins Behavior Hunt confirmation. */
  hitSources?: Array<'tier1' | 'tier2'>;
  /** Whether any Tier 2 behavior executes. `false` for prose-only reports with nothing searchable. */
  tier2Executed?: boolean;
  /**
   * Pending `respond` Proposals on the report's Investigation: an exact count, or a minimum of
   * at least one. `0` means the run created no Proposal in any status, not merely none pending.
   * Omit it where the count is genuinely out of scope (an IOC-only hit that may or may not carry
   * an actionable principal, a multi-candidate row where convergence decides which Investigation
   * holds the shared Proposal). `{ min: 0 }` is always true and is rejected by
   * `src/dataset_contract.test.ts`.
   */
  pendingProposals?: number | { min: number };
  /**
   * Whether the report's hunt-once stamp (`last_hunted_at` on its `evidence[]` element) is written.
   * The hunt child sends every finished run to the `write_hunt_evidence` route, which stamps when
   * the run found a confirmed hit, whatever the completeness, or when the coordinator's
   * `completed_successfully` is true (`complete` or `incomplete_final`). A retryable run with no
   * hit is not stamped, so the report stays eligible; it may still record a coverage ledger, which
   * is not a stamp. That is not the child's own `status`, which is `retired_incomplete` for a
   * settled `incomplete_final` run (hit or not) or a retryable run its write settled by the
   * ledger cap, and `partial` for a retryable run its write did not settle, a hit-bearing one
   * included, so a hunt that stamped a report can still report
   * `partial`.
   * `iff_completed_successfully` is for rows where the hunt may legitimately end partial, and
   * expects the stamp exactly under that rule.
   */
  evidenceWritten: boolean | 'iff_completed_successfully';
  /** Whether a schema-valid SSE attachment is expected on the Investigation. */
  sseAttachment: boolean;
  /**
   * The outcomes a Behavior Hunt match nothing ties to the report may take: a "Needs review"
   * finding at low or a Suspected hit at the model's severity, each with one pending
   * recommendation and no action. `none` pins that no match is flagged. Omit it where the match
   * depends on the subject model's query.
   */
  matchOutcome?: 'none' | HuntMatchOutcome[];
  /**
   * Investigation conversation `metadata.status`, or `none` when no Investigation is created.
   * Omitted where the Worker's behavior is not pinned (canary).
   */
  investigationStatus?: 'open' | 'closed' | 'none';
  /**
   * Coordinator `completeness`. Omitted when the run may settle as either final or retryable
   * (capability rows). Pin `incomplete_final` only when every gap on the path is deterministic.
   */
  completeness?: 'complete' | 'incomplete_final' | 'incomplete_retryable';
  /**
   * Reasons that must appear on `coordinator.incomplete`. Each listed reason must be present;
   * extra gaps on the run are allowed. Omit when gaps are not pinned.
   */
  gapReasons?: string[];
}

export interface HuntExpected {
  /**
   * Acceptable run outcomes. Strict rows list one; hard hit rows accept `completed` or `partial`.
   * Omitted where the Worker's label is not pinned yet (blocked scope, unknown id): those rows are
   * gated on the scope gate / skip reason / zero writes instead.
   */
  outcome?: HuntRunOutcome[];
  /**
   * Expected `incomplete_stage` for a run that does not complete, e.g. `hunt` or `packaging`.
   * Checked only when the actual outcome is not `completed`, so a row that accepts `completed`
   * or `partial` can still pin where a partial run is allowed to stop. Required on every row
   * whose `outcome` admits `partial` (enforced by `src/dataset_contract.test.ts`).
   */
  incompleteStage?: string;
  /** Whether the scope gate short-circuits before find-or-create (`index_scope_blocked`). */
  indexScopeBlocked: boolean;
  /** Expected skip reasons from candidate selection, e.g. `not_found`. */
  skipped?: string[];
  /**
   * When true, the CODE `Proposal Convergence` evaluator requires that actioned
   * Proposals for the same subject (the agent/process or identity packaging keys it
   * by, plus the action workflow and process key where applicable) are minted once
   * across this run's Investigations,
   * and that at least one converging Investigation (or the live Proposal's comment)
   * records the "Also raised by" / "no second Proposal" convergence text. Used by
   * multi-candidate rows that share principals across report ids.
   */
  proposalConvergence?: boolean;
  reports: HuntReportExpectation[];
}

/**
 * Faults the task injects after `resetHuntReport` and before the run. Each one is a condition the
 * product can meet in the field, staged deterministically:
 *  - `investigation_locked`: the report's Investigation conversation already exists as a private
 *    conversation owned by another user, so the Worker's `find_or_create` cannot read it, the hunt
 *    child skips the coordinator, and the run ends `failed` with nothing written.
 */
export type HuntFault = 'investigation_locked';

/**
 * How a row's CODE misses gate the run (see `assertCodeScoresPass`):
 *  - `invariant`: a contract every subject model must hold (scope gate, fault handling, no
 *    Proposal without a hit or a match to review). A miss fails any model.
 *  - `capability`: the pinned outcome needs the subject model to ground its Tier 2 query, so it
 *    separates strong models from weak ones. A miss fails reference models only and is reported
 *    for every other model.
 * An untagged row is `invariant`.
 */
export type HuntGate = 'invariant' | 'capability';

// The index signature keeps this assignable to the `Example` metadata constraint
// (`Record<string, unknown>`); an interface has no implicit one.
export interface HuntRowMetadata {
  [key: string]: unknown;
  gate?: HuntGate;
}

export interface HuntWatchExample {
  id: string;
  cohort: HuntCohort;
  /** Forwarded to every evaluator by the executor, unlike `id`. */
  metadata?: HuntRowMetadata | null;
  input: {
    spaceId: string;
    /** Named report ids for the manual trigger. */
    reportIds: string[];
    /** Fault to stage before the run; see `HuntFault`. */
    fault?: HuntFault;
  };
  output: {
    expected: HuntExpected;
    /** LLM rubric criteria (reported, not gated). */
    criteria: string[];
  };
}
