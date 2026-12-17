/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isUnlinkedExecution,
  type HuntCompleteness,
  type HuntIncompleteness,
  type HuntIncompleteReason,
} from '@kbn/alertzero-common';

/**
 * Gaps a later run could close on its own. Everything else is deterministic: the
 * same report produces the same gap every run, so leaving it eligible re-spends
 * the run forever without ever covering more.
 *
 * Model output the gates rejected belongs here, even though the gates themselves are
 * deterministic: generation and extraction are not, so a real technique that yielded
 * an out-of-scope query, an ungrounded query or a fabricated quote this run can yield
 * a usable one on the next. Treating those as final retires a technique that was never
 * searched, the failure this classifier exists to prevent — and the neighbouring case,
 * a generation call that failed outright, is already retried.
 *
 * `extraction_pending` closes on its own once the enrich workflow finishes, so a later
 * sweep hunts the report with real terms.
 *
 * `generation_budget` belongs here too: a technique the budget never reached was not
 * searched, and the next run skips the techniques the ledger records as searched, so
 * the budget now goes to exactly the ones this run left out and the report converges
 * instead of cycling. `collapsed` stays final: its artifacts were searched by a sibling.
 *
 * The line is whether a later run could plausibly cover the same technique. A technique
 * that is not in the catalog, input this run truncated, and rows it could not interpret
 * all stay final: those reproduce. Retries are not bounded here, because a bound needs an
 * attempt count kept alongside the report: `writeHuntEvidence` keeps it and retires a report
 * that stays retryable for `MAX_HUNT_RETRY_ATTEMPTS` runs, not counting runs whose retryable
 * gaps all came from the environment. The one bound here is: a technique an earlier run left
 * pending and this run's extraction did not return gets no further run (`finalTechniqueIds`).
 */
const RETRYABLE_REASONS: ReadonlySet<HuntIncompleteReason> = new Set<HuntIncompleteReason>([
  'search_partial',
  'index_unavailable',
  'generation_failed',
  'query_out_of_scope',
  'query_ungrounded',
  'quote_ungrounded',
  'execute_failed',
  'generation_budget',
  'catalog_unavailable',
  'extraction_pending',
]);

export const isRetryableIncompleteReason = (reason: HuntIncompleteReason): boolean =>
  RETRYABLE_REASONS.has(reason);

/**
 * Whether a gap is a match the hunt could not tie to the report. The query ran, so nothing was
 * left unsearched, and the same rows come back, so it never keeps a report retryable. It is not
 * settled either: when the report is retried for another reason the technique is searched again,
 * because IOC Hunt may have matched an indicator on that host by then, and a retry that skipped
 * it would report no gap for it and read as clean.
 */
export const isUnlinkedMatch = (reason: HuntIncompleteReason): boolean =>
  isUnlinkedExecution({ inconclusive_reason: reason });

/**
 * Reasons that stop being retryable when Tier 1 mapped nothing to search
 * (`no_searchable_terms`) and the report also handed Tier 2 no indicators. Grounding
 * checks a generated query against report text plus every indicator value (including
 * hashes Tier 1 could not search). A short-prose KEV body with an empty IOC list fails
 * that gate the same way every sweep, so treating `query_ungrounded` as retryable
 * re-spends a Tier 2 call without ever retiring the report (seen live). Keep it
 * retryable when indicators remain (an unsearchable hash is still a grounding literal)
 * or when Tier 1 is techniques-only (`no_environment_hits`): those runs still have
 * prose or indicator literals a later generation can anchor to.
 */
export const FINAL_WHEN_NOTHING_SEARCHABLE: ReadonlySet<HuntIncompleteReason> =
  new Set<HuntIncompleteReason>(['query_ungrounded']);

interface HuntCompletenessContext {
  /** Reasons that are deterministic for this particular run; see `FINAL_WHEN_NOTHING_SEARCHABLE`. */
  treatAsFinal?: ReadonlySet<HuntIncompleteReason>;
  /**
   * Techniques this run gives up on: a gap that names one is final, whatever its reason. The
   * gap is still reported; it just no longer keeps the report eligible for another run.
   */
  finalTechniqueIds?: ReadonlySet<string>;
}

const keepsReportRetryable = (
  { reason, technique_id: techniqueId }: HuntIncompleteness,
  { treatAsFinal, finalTechniqueIds }: HuntCompletenessContext
): boolean =>
  isRetryableIncompleteReason(reason) &&
  !treatAsFinal?.has(reason) &&
  !(techniqueId !== undefined && finalTechniqueIds?.has(techniqueId));

/**
 * Collapses a run's coverage gaps into the one value a caller decides on.
 *
 * A retryable gap wins over a deterministic one because retrying still gains
 * something: the next run closes the transient half and reports the remainder as
 * `incomplete_final`, so the report settles instead of cycling.
 */
export const huntCompletenessOf = (
  gaps: readonly HuntIncompleteness[],
  context: HuntCompletenessContext = {}
): HuntCompleteness => {
  if (gaps.length === 0) return 'complete';
  return gaps.some((gap) => keepsReportRetryable(gap, context))
    ? 'incomplete_retryable'
    : 'incomplete_final';
};

/**
 * The distinct reasons of the gaps that keep the report retryable, judged in the same context as
 * {@link huntCompletenessOf}. A reason name alone is not enough: the same reason is final for a
 * technique this run gave up on.
 */
export const retryableReasonsOf = (
  gaps: readonly HuntIncompleteness[],
  context: HuntCompletenessContext = {}
): HuntIncompleteReason[] => [
  ...new Set(gaps.filter((gap) => keepsReportRetryable(gap, context)).map(({ reason }) => reason)),
];

/**
 * Whether the report stays eligible for a later run. Deliberately true for
 * `incomplete_final`: the report is retired because re-running it cannot cover
 * more, which is not the same as the run having searched the environment. Callers
 * recording a hunt outcome must read `completeness` for that distinction rather
 * than treating this flag as "clean".
 */
export const completedSuccessfully = (completeness: HuntCompleteness): boolean =>
  completeness !== 'incomplete_retryable';
