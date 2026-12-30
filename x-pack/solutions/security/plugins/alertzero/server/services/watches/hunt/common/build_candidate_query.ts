/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { HUNT_USABLE_FILTER } from '@kbn/alertzero-common';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import { HUNT_REPORTS_INDEX } from '../../../../../common/constants';
import { buildHuntSpaceFilterTerms } from './space_filter';
import { buildHuntInvestigationConversationId } from './hunt_investigation_id';
import { MIN_HUNT_RELEVANCE, NOTHING_TO_HUNT_FILTER } from './nothing_to_hunt_filter';
import {
  CURRENT_TECHNOLOGY_GATE_VERSION,
  TECHNOLOGY_GATE_SKIP_TTL_DAYS,
} from './technology_gate_version';

export interface CandidateQueryParams {
  trigger: 'manual' | 'scheduled';
  /** For manual bypass: hunt exactly these report ids (bypasses the hunt-once and nothing-to-hunt gates, still requires hunt-usable and excludes open proposals). */
  report_ids?: string[];
  spaceId: string;
  /** 1-10, default 10. */
  limit?: number;
  /**
   * Default 30; applies only when no report ids are named. Not clamped here: the route schema
   * (1 to 3650) is the only caller's gate.
   */
  lookbackDays?: number;
  /** The space's technology check setting. Off, every skip stamp counts as unhunted. Default on. */
  technologyGateEnabled?: boolean;
}

export interface CandidateQueryResult {
  ids: string[];
  skipped: Array<{
    id: string;
    reason: 'open_proposal' | 'already_hunted' | 'not_found' | 'not_usable';
  }>;
  total: number;
  truncated: boolean;
}

/** Injected rather than imported so the route owns the proposals-service wiring and tests can stub it. */
export type OpenProposalConversationIdsReader = (spaceId: string) => Promise<Set<string>>;

/** The route schema owns the bounds and default; this only covers callers that bypass it. */
const DEFAULT_CANDIDATE_LOOKBACK_DAYS = 30;

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 10;

/** Exclusion happens after the search, so asking for exactly `limit` could under-fill the page. */
const OVERFETCH_MULTIPLIER = 3;

/**
 * Pages one scheduled sweep walks before it stops and says so. Without a bound a
 * pool where every report carries an open Proposal would search until the pool ran
 * out; without paging at all the sweep could only ever see the first page, so a
 * top-ranked run of open Proposals would hide every eligible report behind it from
 * this and every later sweep alike.
 */
const MAX_SELECTION_PAGES = 5;

/** Whether the report's evidence element for this space says an earlier hunt left it partly unsearched. */
const hasPendingCoverage = (source: unknown, spaceId: string): boolean => {
  const evidence = (source as { evidence?: unknown } | undefined)?.evidence;
  const elements = Array.isArray(evidence) ? evidence : [evidence];
  return elements.some(
    (element) =>
      typeof element === 'object' &&
      element !== null &&
      (element as { space_id?: unknown }).space_id === spaceId &&
      (element as { coverage_pending?: unknown }).coverage_pending === true
  );
};

/**
 * Both callers below must fail closed: an empty result would read as "nothing
 * to hunt" and hide a broken index or store behind a clean 200.
 */
const failClosed = (logger: Logger, context: string, err: unknown): never => {
  const message = (err as Error).message;
  logger.error(`build_candidate_query: ${context}, refusing to select candidates. ${message}`);
  throw err;
};

/**
 * A 200 can still be a partial answer, and this selector reads the hit page *as* the
 * eligible pool — so a lost shard shrinks the pool with no sign that it did. The
 * paging loop reads a short page as a spent pool and stops early, and a named report
 * whose shard failed is reported `not_found` although it exists. Fail closed for the
 * same reason the reports index is not `ignore_unavailable`: an outage must never be
 * indistinguishable from a sweep that found nothing to hunt.
 */
const assertCompleteAnswer = (
  logger: Logger,
  response: estypes.SearchResponse,
  label: string
): void => {
  const failedShards = response._shards?.failed ?? 0;
  if (response.timed_out === true || failedShards > 0) {
    throw failClosed(
      logger,
      `the ${label} answered only partially`,
      new Error(
        response.timed_out === true
          ? `the ${label} timed out`
          : `${failedShards} of ${response._shards?.total} shards failed on the ${label}`
      )
    );
  }
};

/**
 * The clauses only a scheduled sweep applies, kept together so the held-back count can reuse
 * exactly the ones the selection used.
 */
const buildScheduledClauses = (
  spaceId: string,
  lookbackDays: number,
  technologyGateEnabled: boolean
): {
  notHunted: estypes.QueryDslQueryContainer;
  nothingToHunt: estypes.QueryDslQueryContainer;
  inLookback: estypes.QueryDslQueryContainer;
} => {
  const lookbackRange = { gte: `now-${lookbackDays}d` };
  const skipStamp = { term: { 'evidence.last_hunt_status': 'not_applicable' } };
  return {
    notHunted: {
      bool: {
        must_not: [
          {
            nested: {
              path: 'evidence',
              query: {
                bool: {
                  filter: [
                    { term: { 'evidence.space_id': spaceId } },
                    { exists: { field: 'evidence.last_hunted_at' } },
                  ],
                  must_not: [
                    { term: { 'evidence.coverage_pending': true } },
                    // A skip stamp is not a hunt when the setting is off, when an older gate
                    // version wrote it, or when it has expired: the report is hunted, or the gate
                    // decides again.
                    technologyGateEnabled
                      ? {
                          bool: {
                            filter: [skipStamp],
                            should: [
                              {
                                range: {
                                  'evidence.hunt_skip_version': {
                                    lt: CURRENT_TECHNOLOGY_GATE_VERSION,
                                  },
                                },
                              },
                              {
                                range: {
                                  'evidence.last_hunted_at': {
                                    lt: `now-${TECHNOLOGY_GATE_SKIP_TTL_DAYS}d`,
                                  },
                                },
                              },
                            ],
                            minimum_should_match: 1,
                          },
                        }
                      : skipStamp,
                  ],
                },
              },
            },
          },
        ],
      },
    },
    nothingToHunt: {
      bool: {
        filter: [NOTHING_TO_HUNT_FILTER],
        must_not: [
          {
            nested: {
              path: 'evidence',
              query: {
                bool: {
                  filter: [
                    { term: { 'evidence.space_id': spaceId } },
                    { term: { 'evidence.coverage_pending': true } },
                  ],
                },
              },
            },
          },
        ],
      },
    },
    inLookback: {
      bool: {
        minimum_should_match: 1,
        should: [
          { range: { 'content.published_at': lookbackRange } },
          {
            bool: {
              filter: [{ range: { '@timestamp': lookbackRange } }],
              must_not: [{ exists: { field: 'content.published_at' } }],
            },
          },
        ],
      },
    },
  };
};

/**
 * The held-back count runs before the selection is returned, so it gets one short attempt. A
 * stalled count must not hold the already-selected reports past the caller's own timeout.
 */
const HELD_BACK_COUNT_TIMEOUT_MS = 5_000;

/**
 * Tells an operator how many reports the nothing-to-hunt gate kept out of this sweep. Best effort:
 * the selection is already made, so a failed or partial count is a warning and never fails the
 * sweep. A sweep that held nothing back says so at debug only.
 */
const logHeldBackCount = async (
  esClient: ElasticsearchClient,
  logger: Logger,
  spaceId: string,
  filter: estypes.QueryDslQueryContainer[]
): Promise<void> => {
  try {
    const { count, _shards: shards } = await esClient.count(
      {
        index: HUNT_REPORTS_INDEX,
        ignore_unavailable: false,
        query: { bool: { filter } },
      },
      { requestTimeout: HELD_BACK_COUNT_TIMEOUT_MS, maxRetries: 0 }
    );
    const failedShards = shards?.failed ?? 0;
    if (failedShards > 0) {
      logger.warn(
        `build_candidate_query: could not count reports held back as nothing to hunt. ` +
          `${failedShards} of ${shards?.total} shards failed on the count`
      );
      return;
    }
    const message =
      `build_candidate_query: space=${spaceId} ${count} report(s) held back: nothing to hunt ` +
      `(relevance below ${MIN_HUNT_RELEVANCE}, no indicators, no techniques)`;
    if (count > 0) {
      logger.info(message);
    } else {
      logger.debug(message);
    }
  } catch (err) {
    logger.warn(
      `build_candidate_query: could not count reports held back as nothing to hunt. ${
        (err as Error).message
      }`
    );
  }
};

export const buildCandidateQuery = async (
  esClient: ElasticsearchClient,
  logger: Logger,
  params: CandidateQueryParams,
  readOpenProposalConversationIds?: OpenProposalConversationIdsReader
): Promise<CandidateQueryResult> => {
  const { trigger, report_ids, spaceId, limit: rawLimit } = params;
  const limit = Math.min(rawLimit ?? DEFAULT_LIMIT, MAX_LIMIT);
  const lookbackDays = params.lookbackDays ?? DEFAULT_CANDIDATE_LOOKBACK_DAYS;

  const namedIds =
    trigger === 'manual' && report_ids && report_ids.length > 0 ? report_ids : undefined;

  const scheduledClauses = buildScheduledClauses(
    spaceId,
    lookbackDays,
    params.technologyGateEnabled ?? true
  );

  const filterClauses: estypes.QueryDslQueryContainer[] = [
    buildHuntSpaceFilterTerms(spaceId),
    HUNT_USABLE_FILTER,
  ];

  if (namedIds) {
    // Manual bypass lifts the hunt-once gate for these ids (replay semantics); the
    // hunt-usable bar above and the open-proposal guard below still apply.
    filterClauses.push({ ids: { values: namedIds } });
  } else {
    // Scheduled trigger: the gate is four clauses, usable (above), never hunted in this space,
    // not nothing-to-hunt, and published inside the lookback (all below).
    //
    // Hunt outcomes live in the per-space nested `evidence[]` array on
    // `.kibana-threat-reports` (mapping v30 merged the former top-level
    // `attribution` and `feedback` objects into it). There is no top-level
    // `feedback` field, and the template is `dynamic: strict`, so an `exists`
    // on `feedback.last_hunted_at` matches nothing and the `must_not` would
    // always pass, letting every sweep re-hunt the whole pool. The nested form
    // below is the only one that actually gates.
    //
    // A hunted report is retired unless it is flagged `coverage_pending`: an earlier run searched
    // only part of it (techniques past the generation budget, or a transient gap) and recorded the
    // rest as still to do. A report without the flag, including every one hunted before the flag
    // existed, stays retired. A pending report is still subject to the publish-date lookback below,
    // on purpose: with no attempt counter, the window is what stops a report whose gap never clears
    // from being retried forever. The hunt narrative says so.
    filterClauses.push(scheduledClauses.notHunted);

    // A report enrich scored as unlikely to have anything to hunt is not selected, unless an earlier
    // run left it pending a retry in this space. Named ids skip this so an analyst can still replay it.
    filterClauses.push({ bool: { must_not: [scheduledClauses.nothingToHunt] } });

    // Publish-date lookback. `should` with `minimum_should_match: 1` lets a report with
    // `content.published_at` be judged on it alone, while a report without one falls back
    // to ingest time. The fallback is permanent, not a migration shim: it covers documents
    // ingested before the field existed and RSS entries whose feed gave no date, which
    // never get the field. Named ids skip this clause so an analyst can replay an old report.
    filterClauses.push(scheduledClauses.inLookback);
  }

  // A report that ended retryable keeps its rank, so ranking alone would hand it the same
  // top slot every sweep and a handful of stuck reports would crowd out every new one.
  // Fewer retries sorts first: a retry only takes a slot no unhunted report wants. The
  // `unmapped_type` keeps an index the mapping migration has not reached yet sortable,
  // rather than failing the whole sweep.
  //
  // `corroborated_rank_score` is nested under `evidence` too, so it needs a nested
  // sort bound to this space's element. Sorting it as a top-level field silently
  // does nothing. `rank_score` is genuinely top level and sorts as written.
  const sort: estypes.SortCombinations[] = [
    {
      'evidence.hunt_retry_count': {
        order: 'asc',
        missing: 0,
        unmapped_type: 'integer',
        nested: {
          path: 'evidence',
          filter: { term: { 'evidence.space_id': spaceId } },
        },
      },
    },
    {
      'evidence.corroborated_rank_score': {
        order: 'desc',
        missing: 0,
        nested: {
          path: 'evidence',
          filter: { term: { 'evidence.space_id': spaceId } },
        },
      },
    },
    { rank_score: { order: 'desc', missing: 0 } },
    { '@timestamp': { order: 'desc' } },
  ];

  // Manual selection has to see every named id, not just the first `limit` of them:
  // an id the search never reached is indistinguishable from an absent one below, and
  // would be reported as `not_found` although it exists. The request schema bounds
  // `report_ids`, so this stays small. Only the scheduled sweep needs overfetch
  // headroom, and only it pages.
  const pageSize = namedIds ? namedIds.length : limit * OVERFETCH_MULTIPLIER;

  const runSearch = async (excludedIds: string[]) => {
    try {
      return await esClient.search({
        index: HUNT_REPORTS_INDEX,
        size: pageSize,
        // The reports index is required, not optional. Ignoring it when it is
        // unavailable turns a missing index into a successful empty page, and an
        // empty candidate pool reads exactly like "nothing is eligible to hunt".
        // Let the search fail instead, so `failClosed` reports it as the outage it
        // is.
        ignore_unavailable: false,
        track_total_hits: true,
        // Only the per-space ledger flag, which decides whether an open Proposal parks the report.
        _source: ['evidence.space_id', 'evidence.coverage_pending'],
        sort,
        query: {
          bool: {
            filter: filterClauses,
            ...(excludedIds.length > 0 && { must_not: [{ ids: { values: excludedIds } }] }),
          },
        },
      });
    } catch (err) {
      throw failClosed(logger, 'ES search failed', err);
    }
  };

  const searchPage = async (excludedIds: string[]) => {
    const response = await runSearch(excludedIds);
    assertCompleteAnswer(logger, response, 'candidate search');
    return response;
  };

  const lookupExistingIds = async (missingIds: string[]): Promise<Set<string>> => {
    let response: estypes.SearchResponse;
    try {
      response = await esClient.search({
        index: HUNT_REPORTS_INDEX,
        size: missingIds.length,
        ignore_unavailable: false,
        track_total_hits: false,
        _source: false,
        query: {
          bool: {
            filter: [buildHuntSpaceFilterTerms(spaceId), { ids: { values: missingIds } }],
          },
        },
      });
    } catch (err) {
      throw failClosed(logger, 'ES named report lookup failed', err);
    }
    assertCompleteAnswer(logger, response, 'named report lookup');
    return new Set(
      (response.hits.hits ?? [])
        .map((h) => h._id)
        .filter((id): id is string => typeof id === 'string')
    );
  };

  // A report whose Hunt Proposal is still awaiting a decision is excluded from selection,
  // so an unattended sweep cannot revisit reports while their approval gates are parked.
  const skipped: CandidateQueryResult['skipped'] = [];
  let openProposalConversationIds: Set<string> | undefined;
  if (readOpenProposalConversationIds) {
    try {
      openProposalConversationIds = await readOpenProposalConversationIds(spaceId);
    } catch (err) {
      throw failClosed(logger, 'could not read open proposals', err);
    }
  }

  const ids: string[] = [];
  // Every id this sweep has looked at, excluded from the next page. `from` would be
  // the obvious way to page and is the wrong one here: nothing writes
  // `corroborated_rank_score` or `rank_score` yet, so reports tie at `missing: 0` and
  // the sort is not stable between requests, which lets `from` return a report twice
  // or step over one entirely. Excluding by id takes the examined prefix out of the
  // result set instead, so neither can happen and the window never deepens.
  const examined: string[] = [];
  let total = 0;
  let poolExhausted = false;

  for (let page = 0; page < MAX_SELECTION_PAGES; page++) {
    const response = await searchPage([...examined]);
    const pageIds = (response.hits.hits ?? [])
      .map((h) => h._id)
      .filter((id): id is string => typeof id === 'string');
    const coveragePendingIds = new Set(
      (response.hits.hits ?? [])
        .filter((h) => hasPendingCoverage(h._source, spaceId))
        .map((h) => h._id)
    );

    if (page === 0) {
      // Read before any id exclusion narrows it, so `total` keeps meaning every report
      // matching the selection filter, which is what `truncated` is measured against.
      total =
        typeof response.hits.total === 'number'
          ? response.hits.total
          : (response.hits.total?.value ?? pageIds.length);
    }

    for (const id of pageIds) {
      examined.push(id);
      // A report an earlier run left partly unsearched is resumed even with a Proposal open:
      // the Investigation is one per (space, report), and a finding on a subject that already has
      // a live Proposal converges onto it rather than minting a second.
      if (
        openProposalConversationIds &&
        !coveragePendingIds.has(id) &&
        openProposalConversationIds.has(
          buildHuntInvestigationConversationId({ spaceId, reportId: id })
        )
      ) {
        skipped.push({ id, reason: 'open_proposal' });
        continue;
      }
      if (ids.length < limit) {
        ids.push(id);
      }
    }

    if (namedIds) break;
    // A short page has nothing after it, so the pool is genuinely spent rather than
    // merely unexamined. The difference is what the warning below turns on.
    if (pageIds.length < pageSize) {
      poolExhausted = true;
      break;
    }
    if (ids.length >= limit) break;
  }

  // Named ids the filtered search did not return are reported rather than silently
  // dropped. One ids-only lookup splits them: an id that exists in this space but fails
  // the hunt-usable bar is `not_usable`, one that does not exist is `not_found`. From the
  // caller's side an unknown id and an id in another space are both `not_found`.
  if (namedIds) {
    const matched = new Set(examined);
    const missingIds = namedIds.filter((id) => !matched.has(id));
    if (missingIds.length > 0) {
      const existingIds = await lookupExistingIds(missingIds);
      for (const id of missingIds) {
        skipped.push({ id, reason: existingIds.has(id) ? 'not_usable' : 'not_found' });
      }
    }
  }

  if (!namedIds && !poolExhausted && ids.length < limit) {
    logger.warn(
      `build_candidate_query: stopped after ${MAX_SELECTION_PAGES} pages having examined ` +
        `${examined.length} reports, with ${ids.length} of ${limit} candidates selected and ` +
        `${skipped.length} skipped for open Proposals. Eligible reports may sit past the examined ` +
        `prefix; they are reachable by the next sweep only once some of those Proposals are decided.`
    );
  }

  // Only reports the search returned were ever counted in `total`, so only those can be
  // subtracted from it. A named id that matched nothing was never in there to begin with.
  const examinedIds = new Set(examined);
  const skippedFromSearch = skipped.filter(({ id }) => examinedIds.has(id)).length;
  const truncated = ids.length < total - skippedFromSearch;

  if (!namedIds) {
    await logHeldBackCount(esClient, logger, spaceId, [
      buildHuntSpaceFilterTerms(spaceId),
      HUNT_USABLE_FILTER,
      scheduledClauses.notHunted,
      scheduledClauses.inLookback,
      scheduledClauses.nothingToHunt,
    ]);
  }

  logger.debug(
    `build_candidate_query: trigger=${trigger} space=${spaceId} ids=${ids.length} skipped=${skipped.length} total=${total} truncated=${truncated}`
  );

  return { ids, skipped, total, truncated };
};
