/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer, SortResults } from '@elastic/elasticsearch/lib/api/types';
import type { Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { SavedObjectsRawDocSource } from '@kbn/core-saved-objects-api-server';
import { CASE_SAVED_OBJECT } from '../../../common/constants';
import type { CasePersistedAttributes } from '../../common/types/case';
import type { CasesAnalyticsV2WriterContract } from '../writer';
import {
  RECONCILIATION_NAMESPACES_ALL,
  RECONCILIATION_PAGE_SIZE,
  RECONCILIATION_SUMMARY_TOP_N_SPACES,
} from './constants';

// `PAGE_SIZE` / `NAMESPACES_ALL` / `SUMMARY_TOP_N_SPACES` are shared across
// all three reconciliation runners — see `./constants` for the rationale.
const PAGE_SIZE = RECONCILIATION_PAGE_SIZE;
const NAMESPACES_ALL = RECONCILIATION_NAMESPACES_ALL as string[];
const SUMMARY_TOP_N_SPACES = RECONCILIATION_SUMMARY_TOP_N_SPACES;

export interface RunReconciliationDeps {
  /** Internal SO client (no request scope). Used to walk every case across every space. */
  savedObjectsClient: SavedObjectsClientContract;
  writer: CasesAnalyticsV2WriterContract;
  logger: Logger;
  /**
   * ISO timestamp from the previous successful tick. Only cases updated
   * after this point are walked. `undefined` on the first run (backfill
   * mode, walks every case). `/reset` clears the cursor to force a
   * backfill later.
   */
  lastRunAt: string | undefined;
  /**
   * Optional sleep between pages, in milliseconds. Default `0` (yield via
   * `setImmediate` only — see the inter-page yield comment below).
   *
   * Sourced from `xpack.cases.analyticsV2.resetPageDelayMs` and applied
   * only when this runner is invoked from the reset task. The periodic
   * task path leaves it at `0` because the periodic tick is `O(delta)` —
   * bounded and fast, with no need to throttle.
   *
   * Administrators on shared or capacity-constrained clusters can raise this
   * so a post-reset backfill trickles into ES instead of running at full
   * throttle for the duration of the walk.
   */
  pageDelayMs?: number;
  /**
   * Optional progress callback fired after each page's bulk-upsert
   * completes successfully. `processed` is the cumulative count for the
   * current walk (not a per-page delta) so callers implementing
   * throttled progress reporting can write the latest value into task
   * state without bookkeeping.
   *
   * Periodic-task callers omit this — the periodic tick is short enough
   * that mid-run progress isn't useful, and any callback overhead would
   * compound across thousands of ticks per day. The reset task is the
   * only caller; it wires this up to a wall-clock-throttled
   * `bulkUpdateState` so `/state.active_reset.state` reflects live
   * progress during long backfills.
   *
   * Synchronous and non-blocking: callbacks must not do I/O directly
   * (the runner doesn't await them). The reset task's wiring keeps the
   * SO write off the critical path via a fire-and-forget throttled
   * wrapper.
   */
  onPageComplete?: (info: { processed: number }) => void;
  /**
   * Optional cooperative-cancellation signal from Task Manager. Checked at
   * the top of every page; when aborted the walk throws before fetching or
   * dispatching the next page. Throwing (rather than returning the
   * tick-start cursor) is deliberate: it routes through the caller's
   * per-surface catch so the cursor stays pinned and the un-walked window
   * is re-walked on the next tick, instead of being silently skipped.
   */
  signal?: AbortSignal;
}

export interface RunReconciliationResult {
  /** ISO timestamp to persist as the next `last_run_at`. */
  newLastRunAt: string;
  /** Count of cases re-emitted during the tick. Logged + reported via /state. */
  processed: number;
}

const casesChangedSince = (lastRunAt?: string): QueryDslQueryContainer | undefined => {
  if (!lastRunAt) return undefined;
  // Case writes can use refresh:false. A write just before the last tick may not have been
  // searchable when its PIT opened. Re-read a short window; the mirrored writes are idempotent.
  const updatedSince = { gt: `${lastRunAt}||-30s` };
  // Observable edits bump the SO timestamp without changing case activity. SO find's KQL
  // cannot address a root field when the case maps an attribute of the same name.
  return {
    bool: {
      should: [
        { range: { updated_at: updatedSince } },
        { range: { [`${CASE_SAVED_OBJECT}.updated_at`]: updatedSince } },
        {
          bool: {
            must_not: { exists: { field: `${CASE_SAVED_OBJECT}.updated_at` } },
            filter: { range: { [`${CASE_SAVED_OBJECT}.created_at`]: updatedSince } },
          },
        },
      ],
      minimum_should_match: 1,
    },
  };
};

/**
 * Single reconciliation tick. Walks every case saved object updated since
 * the last successful tick and re-emits its analytics doc via the writer.
 *
 * Acts as the durability backstop for the primary write path (SO-service
 * hooks), which logs and swallows errors so analytics never blocks the
 * user's request. A transient ES blip can leave a case un-mirrored; every
 * tick re-walks recent activity and `writer.upsertCase` is idempotent,
 * so misses repair on the next tick.
 *
 * Uses PIT + `searchAfter` rather than `find` paging because the SO
 * `find` API caps at `index.max_result_window` (~10k); a backfill from an
 * empty cursor can exceed that. PIT + `searchAfter` has no such cap.
 *
 * On successful drain, `last_run_at` advances to the tick start time
 * captured before any I/O — cases updated during the tick land in the
 * next tick's window. The caller persists the returned cursor.
 */
export async function runReconciliation({
  savedObjectsClient,
  writer,
  logger,
  lastRunAt,
  pageDelayMs = 0,
  onPageComplete,
  signal,
}: RunReconciliationDeps): Promise<RunReconciliationResult> {
  // Capture the cursor before any I/O so updates during this tick fall into the next window.
  const tickStartedAt = new Date().toISOString();
  const query = casesChangedSince(lastRunAt);

  // Open a PIT so paging is consistent against a fixed snapshot of the
  // index — concurrent writes don't shift the results. `NAMESPACES_ALL`
  // is required for the same reason as on the page reads below: under an
  // unscoped internal SO client, omitting it scopes the snapshot to the
  // `default` namespace.
  const pit = await savedObjectsClient.openPointInTimeForType(CASE_SAVED_OBJECT, {
    namespaces: NAMESPACES_ALL,
  });
  let pitId = pit.id;

  let processed = 0;
  let searchAfter: SortResults | undefined;
  // Per-space counts for the summary log line. Lets administrators answer
  // "where did the missing case live?" without an extra query.
  const processedBySpace = new Map<string, number>();

  try {
    while (true) {
      // Cooperative cancellation: bail before each page's read + bulk
      // dispatch. Throwing routes through the caller's catch, which pins
      // the cursor so the un-walked remainder is re-walked next tick.
      if (signal?.aborted) {
        throw new Error(
          `cases-analyticsV2: cases reconciliation aborted after processed=${processed}; cursor left pinned for re-walk`
        );
      }

      const page = await savedObjectsClient.search<
        SavedObjectsRawDocSource & { [CASE_SAVED_OBJECT]: CasePersistedAttributes }
      >({
        type: CASE_SAVED_OBJECT,
        query,
        namespaces: NAMESPACES_ALL,
        size: PAGE_SIZE,
        sort: ['_shard_doc'],
        pit: { id: pitId, keep_alive: '5m' },
        search_after: searchAfter,
        track_total_hits: false,
        allow_partial_search_results: false,
      });

      pitId = page.pit_id ?? pitId;
      // The SO search API returns a zero-shard empty response on 404 (e.g. an expired PIT).
      // Treat that as a failed walk too, so we never advance past unread cases.
      if (page.timed_out || page._shards.failed > 0 || page._shards.total === 0) {
        throw new Error('Incomplete case reconciliation search');
      }
      const hits = page.hits.hits;
      if (hits.length === 0) {
        break;
      }
      const cases = hits.map(({ _id: rawId, _source: source }) => {
        if (!rawId?.startsWith(`${CASE_SAVED_OBJECT}:`) || !source?.[CASE_SAVED_OBJECT]) {
          throw new Error('Missing case source or id in reconciliation search');
        }
        return {
          id: rawId.slice(CASE_SAVED_OBJECT.length + 1),
          type: CASE_SAVED_OBJECT,
          attributes: source[CASE_SAVED_OBJECT],
          namespaces: source.namespaces,
          references: source.references ?? [],
        };
      });

      // Dispatch the page as a single `_bulk` request and await it before
      // fetching the next page:
      //   1. Bulk dispatch collapses N ES `index` requests into one,
      //      keeping the connection pool from saturating on cold-start or
      //      post-reset walks that can span tens of thousands of cases.
      //   2. Awaiting between pages bounds concurrency to one in-flight
      //      bulk per runner. A fanout loop could push thousands of
      //      writes into ES while the runner kept paging, overflowing the
      //      indexing queue (429s) and exhausting the writer's retry
      //      budget — reconciliation would then drop docs the next tick
      //      has to repair.
      //
      // `bulkUpsertCasesAwait` throws on bulk-level failure or retry
      // exhaustion (retryable per-item failures like 429s count as
      // retryable). The throw aborts the tick before the cursor is
      // persisted, so the next tick re-walks the same window. Permanent
      // per-item failures (e.g. mapper errors) are logged inside the
      // writer but do not throw; those cases can't be repaired by
      // reconciliation and rely on the case's next update to retry.
      await writer.bulkUpsertCasesAwait(cases);

      for (const so of cases) {
        processed++;
        // Bucket by space for the summary log. Cases SOs are
        // `multiple-isolated`, so `namespaces` is always a single-element
        // array; `?? 'default'` is a safety net for the theoretical
        // empty-array edge case.
        const space = so.namespaces?.[0] ?? 'default';
        processedBySpace.set(space, (processedBySpace.get(space) ?? 0) + 1);
      }

      // Live progress signal for callers wiring this into `/state`. Fired
      // after the bulk-upsert and counts loop so the reported value
      // reflects what's actually been mirrored to ES, not what was merely
      // read from the SO store. Fire-and-forget: the callback must not
      // throw or do I/O directly, and the runner doesn't await it.
      onPageComplete?.({ processed });

      // Partial page = end of the result set; no point in another round-trip.
      if (hits.length < PAGE_SIZE) {
        break;
      }
      searchAfter = hits[hits.length - 1].sort;
      if (!searchAfter?.length)
        throw new Error('Missing sort cursor in case reconciliation search');

      // Yield to the event loop between pages. Each await on `search` /
      // `bulkUpsert` only yields for the duration of its I/O; on a warm
      // cache or healthy cluster the I/O resolves fast enough that the
      // next page's CPU work (doc-build + operations array + ES client
      // NDJSON serialization) runs back-to-back, accumulating a single
      // long ELU span that trips Kibana's "Event loop utilization
      // exceeded threshold" warning and starves concurrent requests.
      //
      //   - `pageDelayMs == 0` (default; periodic-task path): yield via
      //     `setImmediate`. Schedules onto the macrotask queue after
      //     pending I/O so other requests waiting on I/O are serviced
      //     before the next page begins. Sub-millisecond.
      //   - `pageDelayMs > 0` (reset-task path with administrator-tuned
      //     throttle): sleep for the configured duration. Trades
      //     wall-clock walk time for reduced ES indexing pressure during
      //     a long backfill. See `xpack.cases.analyticsV2.resetPageDelayMs`.
      if (pageDelayMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, pageDelayMs));
      } else {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }
  } finally {
    // Always close the PIT — leaked PITs hold ES resources until they expire.
    await savedObjectsClient.closePointInTime(pitId);
  }

  // Top-N spaces by processed count. Bounded selection keeps the log
  // line readable at thousands of spaces.
  const perSpaceSummary = formatTopSpaces(processedBySpace);

  logger.info(
    `cases-analyticsV2: reconciliation processed=${processed}${perSpaceSummary} lastRunAt=${
      lastRunAt ?? '<none>'
    } newLastRunAt=${tickStartedAt}`
  );

  return { newLastRunAt: tickStartedAt, processed };
}

/**
 * Top-N per-space counts formatted as ` by_space={a=10, b=8, ...}` for
 * the summary log. Returns an empty string when no cases were processed.
 *
 * Uses a bounded partial-sort so cost stays `O(S × N)` rather than
 * `O(S log S)` at thousands of spaces.
 */
function formatTopSpaces(processedBySpace: Map<string, number>): string {
  if (processedBySpace.size === 0) return '';

  const top: Array<[string, number]> = [];
  for (const entry of processedBySpace) {
    if (top.length < SUMMARY_TOP_N_SPACES) {
      top.push(entry);
    } else {
      let minIdx = 0;
      for (let i = 1; i < top.length; i++) {
        if (top[i][1] < top[minIdx][1]) minIdx = i;
      }
      if (entry[1] > top[minIdx][1]) top[minIdx] = entry;
    }
  }
  top.sort((a, b) => b[1] - a[1]);

  let summary = ' by_space={';
  for (let i = 0; i < top.length; i++) {
    if (i > 0) summary += ', ';
    summary += `${top[i][0]}=${top[i][1]}`;
  }
  if (processedBySpace.size > SUMMARY_TOP_N_SPACES) {
    summary += `, ... +${processedBySpace.size - SUMMARY_TOP_N_SPACES} more`;
  }
  summary += '}';
  return summary;
}
