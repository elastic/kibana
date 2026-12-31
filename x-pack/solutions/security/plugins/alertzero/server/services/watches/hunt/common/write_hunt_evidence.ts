/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { HuntCompleteness, HuntIncompleteReason } from '@kbn/alertzero-common';
import { HUNT_REPORTS_INDEX } from '../../../../../common/constants';
import { MAX_HUNT_TECHNIQUE_IDS } from './hunt_technique_limit';
import {
  CURRENT_TECHNOLOGY_GATE_VERSION,
  technologyGateSkipExpiredBefore,
} from './technology_gate_version';

export type LastHuntStatus = 'hit' | 'clean' | 'incomplete';

/** The reason a gate skip records on the report. */
export const TECHNOLOGY_GATE_SKIP_REASON = 'no_data_for_technology';

/** Longest `hunt_skip_detail` the stamp stores. */
export const MAX_SKIP_DETAIL_LENGTH = 500;

/**
 * Consecutive retryable runs after which a report that never settled is retired as `incomplete`.
 * A poll give-up counts toward it even when a slow environment caused it: a hunt that outlives the
 * poll loses its result either way, and a manual run replays a retired report. A Behavior Hunt
 * that could not run counts for the same reason, even when a connector outage caused it: the
 * coordinator reports it as `generation_failed`, which does not tell an outage apart from a call
 * that fails on this report every time. One that had no model to run on does not count: that says
 * nothing about the report, so the coordinator names no reason for it.
 */
export const MAX_HUNT_RETRY_ATTEMPTS = 3;

/**
 * Retryable gaps caused by the environment rather than the report, so they never count toward
 * {@link MAX_HUNT_RETRY_ATTEMPTS}. `generation_failed` and `execute_failed` are left out on
 * purpose: they usually mean the generated query failed validation or execution, which repeats.
 * `generation_failed` also covers a Behavior Hunt that could not run at all; see
 * {@link MAX_HUNT_RETRY_ATTEMPTS}.
 */
const ENVIRONMENT_GAP_REASONS: ReadonlySet<HuntIncompleteReason> = new Set<HuntIncompleteReason>([
  'index_unavailable',
  'search_partial',
  'catalog_unavailable',
  'extraction_pending',
]);

/**
 * Whether a retryable run counts toward the retry bound: it does unless every gap that kept it
 * retryable came from the environment. Missing reasons count, so the bound holds for a caller
 * that sends none.
 */
export const countsTowardRetryBound = (
  retryableReasons?: readonly HuntIncompleteReason[]
): boolean =>
  !retryableReasons?.length ||
  retryableReasons.some((reason) => !ENVIRONMENT_GAP_REASONS.has(reason));

/**
 * Collapses the coordinator's hit/completeness pair to exactly the three statuses
 * `HUNT_STATUS_LABELS` in the threat attachment renders. A hit wins over everything else; absent
 * one, `clean` is a claim about the environment that only a run which covered what it was asked to
 * can make, so anything short of `complete` is `incomplete` rather than `clean`.
 */
export const deriveLastHuntStatus = ({
  hasConfirmedHit,
  completeness,
}: {
  hasConfirmedHit: boolean;
  completeness: HuntCompleteness;
}): LastHuntStatus => {
  if (hasConfirmedHit) return 'hit';
  if (completeness === 'complete') return 'clean';
  return 'incomplete';
};

/**
 * Scripted per-space upsert into the nested `evidence` array. Update API (not Bulk): Bulk rejects
 * scripts on indices with `semantic_text`. Sets only the hunt keys on the matched (or newly
 * appended) element, never the whole element: `evidence` is shared with the Attribute Alerts task,
 * which sets a disjoint set of keys (`alert_hits*`) on the same per-space element. A blind replace
 * here would erase that space's alert-attribution fields.
 *
 * Two groups of keys with different lifetimes. The stamp (`last_hunt_*`) is written only when
 * `params.stamp` is true: it is the hunt-once gate and a run that must be retried has to leave it
 * unset. The coverage ledger (`hunted_technique_ids`, `pending_technique_ids`,
 * `coverage_pending`) is written on every run: searched ids are unioned with what earlier runs
 * recorded, so a later run can skip them, and the cap keeps the array within the contract's bound.
 * The pending ids are the techniques a later run still owes, replaced by each run that reached
 * Tier 2 (it saw every earlier pending id) and left alone by one that did not. They exist only
 * while coverage is pending, so a settled report carries none.
 *
 * Two guards keep the stored state honest. A continuation (the element is `coverage_pending`, and
 * the run did not replay the whole report) never downgrades a `hit`: it skipped the techniques the hit came from, so its own `clean` or
 * `incomplete` says nothing against the finding, and the hit keeps its status, run id and count
 * (`last_hunted_at` still moves). And a ledger that cannot hold the whole union settles
 * `coverage_pending` instead of leaving it set: ids past the cap are dropped, so a report that
 * stayed pending would re-search the same techniques on every sweep and never gain ground. That
 * settle also stamps, whatever the run found: the candidate gate retires a report only on
 * `last_hunted_at`, so a settled flag without a stamp would leave the report in the pool, re-hunting
 * the techniques the cap dropped on every sweep.
 *
 * `hunt_retry_count` bounds the retries. A retryable gap is classed retryable because a later run
 * *could* close it, but model output the gates rejected often repeats on the same report text, and
 * an unbounded retry would keep the same reports at the top of every sweep. The count is the run of
 * consecutive retryable runs that searched nothing new:
 * - a retryable run on an element that is still unsettled (never stamped, or stamped with coverage
 *   pending) adds one, or restarts at one when it grew the ledger, since that run made progress;
 * - a retryable run that `params.count_run` excludes (its retryable gaps all came from the
 *   environment) keeps the count as it was, even when it grew the ledger: it neither adds one nor
 *   resets it, so runs that alternate between an outage and a failure that repeats still reach
 *   the bound, and an outage the coordinator reports as an environment gap never uses up an
 *   attempt (a give-up, or a Behavior Hunt that could not run, still does; see
 *   {@link MAX_HUNT_RETRY_ATTEMPTS});
 * - a retryable run on a settled element is the first of a new run, so it starts at one rather
 *   than inheriting an old count. A run with no result is the exception, whether it gave up
 *   (`params.gave_up`) or finished with nothing but the attempt to record (`params.attempt_only`):
 *   it leaves a settled element as it was, uncounted and not reopened, and the update is a noop;
 * - an `attempt_only` run also leaves a `hit` with coverage pending as it was. Counting it would
 *   retire the report on a run that found nothing, and packaging would close the Investigation of
 *   a confirmed hit as a hunt with no hit;
 * - a run that stamps, or that the ledger cap settles, resets it to zero.
 * Restarting on progress means a report whose model output varies can keep retrying for as long
 * as each run searches a technique no earlier run did. That is new coverage rather than a repeat,
 * and it is bounded by the techniques the report names and by `max_ids`; the candidate sort keeps
 * such a report behind every report that was never hunted.
 * At `max_retries` the run settles coverage and stamps the report, the same way the ledger cap
 * does, and the count stays at the value it reached so the read-back can say why it settled. An
 * element that already carries a stamp keeps its result (like `keepHit`): retiring a report only
 * ends its retries, it never turns an earlier `hit` or `clean` into `incomplete`.
 *
 * A third mode, `params.not_applicable`, is the technology gate's skip stamp. It writes
 * `not_applicable`, the `hunt_skip_*` fields and a settled ledger, and changes nothing on an
 * element that already carries a stamp or any hunt work, except a skip from an older gate version
 * or an expired one (`staleSkip`), which it overwrites. A real hunt treats any skip stamp as
 * unsettled, so a re-hunt of one is bounded by the retry count like a first hunt. A real hunt that
 * stamps clears the skip fields.
 */
const EVIDENCE_SCRIPT = `
if (!(ctx._source.evidence instanceof List)) { ctx._source.evidence = new ArrayList(); }
List targets = new ArrayList();
for (def candidate : ctx._source.evidence) {
  if (candidate.space_id == params.space_id) { targets.add(candidate); }
}
if (targets.isEmpty()) {
  Map created = new HashMap();
  created.space_id = params.space_id;
  created.hunted_technique_ids = new ArrayList();
  created.pending_technique_ids = new ArrayList();
  ctx._source.evidence.add(created);
  targets.add(created);
}
boolean wrote = false;
for (def el : targets) {
  boolean staleSkip = el.last_hunt_status == 'not_applicable' && (el.hunt_skip_version == null || ((Number) el.hunt_skip_version).intValue() < params.current_gate_version || (el.last_hunted_at != null && ((String) el.last_hunted_at).compareTo(params.skip_expired_before) < 0));
  if (params.not_applicable) {
    boolean hunted = (el.last_hunted_at != null && !staleSkip) || el.coverage_pending == true
      || (el.hunted_technique_ids instanceof List && !el.hunted_technique_ids.isEmpty())
      || (el.pending_technique_ids instanceof List && !el.pending_technique_ids.isEmpty());
    if (hunted) { continue; }
    wrote = true;
    el.last_hunted_at = params.last_hunted_at;
    el.last_hunt_status = 'not_applicable';
    el.last_hunt_run_id = params.last_hunt_run_id;
    el.last_hunt_event_hit_count = 0;
    el.coverage_pending = false;
    el.pending_technique_ids = new ArrayList();
    el.hunt_retry_count = 0;
    el.hunt_skip_reason = params.skip_reason;
    el.hunt_skip_detail = params.skip_detail;
    el.hunt_skip_version = params.skip_version;
    continue;
  }
  boolean unsettled = el.last_hunted_at == null || el.coverage_pending == true || el.last_hunt_status == 'not_applicable';
  if (params.gave_up && !unsettled) { continue; }
  if (params.attempt_only && (!unsettled || el.last_hunt_status == 'hit')) { continue; }
  wrote = true;
  boolean keepHit = !params.replayed_whole_report && el.coverage_pending == true && el.last_hunt_status == 'hit' && params.last_hunt_status != 'hit';
  int ledgerBefore = el.hunted_technique_ids instanceof List ? el.hunted_technique_ids.size() : 0;
  Set ids = new LinkedHashSet();
  if (el.hunted_technique_ids instanceof List) { ids.addAll(el.hunted_technique_ids); }
  ids.addAll(params.searched_technique_ids);
  List capped = new ArrayList();
  for (def id : ids) { if (capped.size() < params.max_ids) { capped.add(id); } }
  el.hunted_technique_ids = capped;
  boolean pending = params.coverage_pending && ids.size() <= params.max_ids;
  boolean settledByCap = params.coverage_pending && !pending;
  int retries = 0;
  if (!params.stamp && !settledByCap) {
    int previous = unsettled && el.hunt_retry_count instanceof Number ? ((Number) el.hunt_retry_count).intValue() : 0;
    if (!params.count_run) { retries = previous; }
    else if (capped.size() > ledgerBefore) { retries = 1; }
    else { retries = previous + 1; }
  }
  boolean settledByRetries = retries >= params.max_retries;
  if (settledByRetries) { pending = false; }
  el.hunt_retry_count = retries;
  boolean keepResult = keepHit || (settledByRetries && el.last_hunted_at != null && el.last_hunt_status != 'not_applicable');
  if (params.stamp || settledByCap || settledByRetries) {
    el.last_hunted_at = params.last_hunted_at;
    if (!keepResult) {
      el.last_hunt_status = params.last_hunt_status;
      el.last_hunt_run_id = params.last_hunt_run_id;
      el.last_hunt_event_hit_count = params.last_hunt_event_hit_count;
      el.remove('hunt_skip_reason');
      el.remove('hunt_skip_detail');
      el.remove('hunt_skip_version');
    }
  }
  el.coverage_pending = pending;
  if (!pending) {
    el.pending_technique_ids = new ArrayList();
  } else if (params.pending_technique_ids != null) {
    List pendingIds = new ArrayList();
    for (def id : params.pending_technique_ids) { if (pendingIds.size() < params.max_ids) { pendingIds.add(id); } }
    el.pending_technique_ids = pendingIds;
  }
}
if (!wrote) { ctx.op = 'noop'; }
`.trim();

interface LedgerElement {
  space_id?: string;
  coverage_pending?: boolean;
  hunt_retry_count?: number;
  last_hunt_status?: LastHuntStatus | 'not_applicable';
}

interface LedgerSource {
  evidence?: LedgerElement[];
}

export interface WriteHuntEvidenceParams {
  spaceId: string;
  reportId: string;
  runId: string;
  hasConfirmedHit: boolean;
  completeness: HuntCompleteness;
  /** Tier 1's total-hits count for this run; `0` says the run searched and found nothing. */
  totalHits: number;
  /** Techniques this run searched, unioned into the report's per-space coverage ledger. */
  searchedTechniqueIds?: string[];
  /**
   * Techniques this run could not search but a later one still should. Replaces what the report
   * recorded; leave it undefined when Tier 2 did not run, which keeps the recorded list.
   */
  pendingTechniqueIds?: string[];
  /**
   * Whether this run replayed the whole report (a manual run that skipped nothing). Its result then
   * replaces an earlier finding even while coverage was pending, provided the replay itself finished
   * `complete`: a replay that left part of the report unsearched cannot overrule a hit. Otherwise a
   * pending `hit` is kept.
   */
  replayedWholeReport?: boolean;
  /**
   * The coordinator's `retryable_reasons`: the reasons of the gaps that kept the run retryable.
   * Decides whether a retryable run counts toward the retry bound, and so whether a run that
   * searched nothing is written at all; see {@link countsTowardRetryBound}.
   */
  retryableReasons?: HuntIncompleteReason[];
  /**
   * The hunt child stopped polling before the coordinator finished, so it has no result to record.
   * The other result fields are ignored: the attempt is written as `incomplete_retryable` with no
   * hit and no ids, so it counts toward {@link MAX_HUNT_RETRY_ATTEMPTS}. A report that is already
   * settled is left as it was.
   */
  gaveUp?: boolean;
}

/** What a give-up records whatever else the caller sent: an attempt, with no result. */
const GAVE_UP_RUN = {
  hasConfirmedHit: false,
  completeness: 'incomplete_retryable',
  totalHits: 0,
  searchedTechniqueIds: undefined,
  pendingTechniqueIds: undefined,
  replayedWholeReport: undefined,
  retryableReasons: undefined,
} as const satisfies Partial<WriteHuntEvidenceParams>;

/**
 * Whether a run settles the report's hunt-once gate. A confirmed hit always does, whatever the
 * completeness: the hit is a finding, and a report that has produced one is not unhunted. A run
 * that found nothing settles it only when repeating it could not cover more, i.e. anything but
 * `incomplete_retryable`.
 */
export const shouldStampHunt = ({
  hasConfirmedHit,
  completeness,
}: {
  hasConfirmedHit: boolean;
  completeness: HuntCompleteness;
}): boolean => hasConfirmedHit || completeness !== 'incomplete_retryable';

/** The script reads these on every call, so a real hunt names them and turns the gate mode off. */
const NOT_A_GATE_STAMP = {
  not_applicable: false,
  current_gate_version: CURRENT_TECHNOLOGY_GATE_VERSION,
  skip_reason: null,
  skip_detail: null,
  skip_version: null,
} as const;

/** What a write did to the report, read back from the stored evidence. */
export interface WriteHuntEvidenceResult {
  /** A bound (the ledger cap or the retry bound) settled and stamped a run that wanted to continue. */
  settledByCap: boolean;
  /**
   * This run confirmed no hit, and the report still carries a `hit` an earlier run recorded, which
   * the script kept. A give-up that retires such a report must not report a hit-free result.
   */
  keptHit: boolean;
  /**
   * The write changed the report. False when it left the report as it was: a run with nothing to
   * record, a run with no result on a report an earlier run already settled, or a finished run with
   * only its attempt to record on a report that carries a hit.
   */
  recorded: boolean;
}

/**
 * Records a hunt run on a report's per-space evidence: stamps the hunt-once gate (`last_hunted_at`
 * and siblings) when {@link shouldStampHunt} says the run settles it, and always updates the
 * coverage ledger. Internal user: `.kibana-threat-reports` is plugin-owned and hidden, and Kibana
 * feature privileges grant no Elasticsearch privileges on it, so the calling user's client fails
 * for every non-superuser. Update, not upsert: the caller only reaches this after loading the
 * report by this same id, so a missing doc must fail loudly rather than materialize a partial row.
 */
export const writeHuntEvidence = async (
  esClient: ElasticsearchClient,
  params: WriteHuntEvidenceParams,
  logger: Logger
): Promise<WriteHuntEvidenceResult> => {
  const {
    spaceId,
    reportId,
    runId,
    hasConfirmedHit,
    completeness,
    totalHits,
    searchedTechniqueIds = [],
    pendingTechniqueIds,
    replayedWholeReport = false,
    retryableReasons,
    gaveUp = false,
  }: WriteHuntEvidenceParams = params.gaveUp ? { ...params, ...GAVE_UP_RUN } : params;
  const stamp = shouldStampHunt({ hasConfirmedHit, completeness });
  // A retryable run that found nothing, searched nothing and left nothing pending has no stamp and
  // no ids to record. It still records its attempt when it counts toward the retry bound: a
  // give-up, or a run with a gap that can repeat, such as a Behavior Hunt that could not run
  // (`generation_failed`). Without that, a report Behavior Hunt fails on every time is hunted again
  // on every sweep. A run that names no reason (a blocked scope, no model for Behavior Hunt) or
  // only environment gaps writes nothing.
  const recordsAttempt =
    gaveUp || (Boolean(retryableReasons?.length) && countsTowardRetryBound(retryableReasons));
  const hasNoResult =
    !stamp && searchedTechniqueIds.length === 0 && (pendingTechniqueIds ?? []).length === 0;
  if (hasNoResult && !recordsAttempt) {
    return { settledByCap: false, keptHit: false, recorded: false };
  }

  const coveragePending = completeness === 'incomplete_retryable';
  const response = await esClient.update<unknown, unknown, LedgerSource>({
    index: HUNT_REPORTS_INDEX,
    id: reportId,
    retry_on_conflict: 3,
    // Read back only the ledger and the status, to tell whether a bound settled a run that wanted
    // to continue and whether the report kept an earlier hit.
    _source_includes: [
      'evidence.space_id',
      'evidence.coverage_pending',
      'evidence.hunt_retry_count',
      'evidence.last_hunt_status',
    ],
    script: {
      lang: 'painless',
      source: EVIDENCE_SCRIPT,
      params: {
        space_id: spaceId,
        stamp,
        last_hunted_at: new Date().toISOString(),
        last_hunt_status: deriveLastHuntStatus({ hasConfirmedHit, completeness }),
        last_hunt_run_id: runId,
        last_hunt_event_hit_count: totalHits,
        searched_technique_ids: searchedTechniqueIds,
        pending_technique_ids: pendingTechniqueIds ?? null,
        replayed_whole_report: replayedWholeReport && completeness === 'complete',
        coverage_pending: coveragePending,
        count_run: countsTowardRetryBound(retryableReasons),
        gave_up: gaveUp,
        attempt_only: hasNoResult && !gaveUp,
        max_ids: MAX_HUNT_TECHNIQUE_IDS,
        max_retries: MAX_HUNT_RETRY_ATTEMPTS,
        ...NOT_A_GATE_STAMP,
        skip_expired_before: technologyGateSkipExpiredBefore(),
      },
    },
  });

  const stored = response.get?._source?.evidence?.find((element) => element.space_id === spaceId);
  // True when either bound retired the report, since both retire it the same way. A noop (a run
  // with no result on a report that was already settled) retired nothing, whatever the read-back
  // says.
  const settledByCap =
    response.result !== 'noop' && coveragePending && stored?.coverage_pending === false;
  const keptHit = !hasConfirmedHit && stored?.last_hunt_status === 'hit';
  const recorded = response.result !== 'noop';
  if (!settledByCap) return { settledByCap, keptHit, recorded };

  // A cap settle resets the count to zero, so a count at the bound always means retirement.
  if (!stamp && (stored.hunt_retry_count ?? 0) >= MAX_HUNT_RETRY_ATTEMPTS) {
    const lastGaps = retryableReasons?.length
      ? ` Last run's retryable gaps: ${retryableReasons.join(', ')}.`
      : '';
    logger.warn(
      `Hunt for report ${reportId} in space ${spaceId} ended retryable ${stored.hunt_retry_count} ` +
        `runs in a row, so the report was retired as incomplete instead of being retried again.` +
        lastGaps
    );
  } else {
    logger.warn(
      `Hunt coverage ledger for report ${reportId} in space ${spaceId} holds more than ` +
        `${MAX_HUNT_TECHNIQUE_IDS} techniques, so coverage was settled with techniques still unsearched.`
    );
  }
  return { settledByCap, keptHit, recorded };
};

export interface WriteTechnologyGateStampParams {
  spaceId: string;
  reportId: string;
  runId: string;
  /** What the gate checked, shortened to {@link MAX_SKIP_DETAIL_LENGTH} characters. */
  skipDetail: string;
}

/**
 * Records that the technology gate skipped the report, through the same script a hunt uses.
 * Records nothing when the report already carries a stamp, unless it is a skip from an older gate
 * version. The caller reports `no_data` only when `recorded` is true.
 */
export const writeTechnologyGateStamp = async (
  esClient: ElasticsearchClient,
  { spaceId, reportId, runId, skipDetail }: WriteTechnologyGateStampParams,
  logger: Logger
): Promise<{ recorded: boolean }> => {
  const response = await esClient.update({
    index: HUNT_REPORTS_INDEX,
    id: reportId,
    retry_on_conflict: 3,
    script: {
      lang: 'painless',
      source: EVIDENCE_SCRIPT,
      params: {
        space_id: spaceId,
        stamp: false,
        last_hunted_at: new Date().toISOString(),
        last_hunt_status: 'not_applicable',
        last_hunt_run_id: runId,
        last_hunt_event_hit_count: 0,
        searched_technique_ids: [],
        pending_technique_ids: null,
        replayed_whole_report: false,
        coverage_pending: false,
        count_run: false,
        gave_up: false,
        attempt_only: false,
        max_ids: MAX_HUNT_TECHNIQUE_IDS,
        max_retries: MAX_HUNT_RETRY_ATTEMPTS,
        not_applicable: true,
        current_gate_version: CURRENT_TECHNOLOGY_GATE_VERSION,
        skip_expired_before: technologyGateSkipExpiredBefore(),
        skip_reason: TECHNOLOGY_GATE_SKIP_REASON,
        skip_detail: skipDetail.slice(0, MAX_SKIP_DETAIL_LENGTH),
        skip_version: CURRENT_TECHNOLOGY_GATE_VERSION,
      },
    },
  });
  const recorded = response.result !== 'noop';
  if (!recorded) {
    logger.debug(
      `Technology gate stamp for report ${reportId} in space ${spaceId} found it settled`
    );
  }
  return { recorded };
};
