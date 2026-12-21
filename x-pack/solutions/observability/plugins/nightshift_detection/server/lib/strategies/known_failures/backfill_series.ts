/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { getErrorMessage } from '../../errors/get_error_message';
import { toSingleLine } from '../../errors/to_single_line';
import type { GeneratorContext } from '../types';
import { compileCountEvidenceQuery } from './compile_known_failure_query';
import { KNOWN_FAILURES_COUNTS_SOURCE, MAX_LOGGED_ERROR_LENGTH } from './constants';
import { MINUTE_COUNTS_FIELD, SERIES_FIELD, type StoredSeries } from './stored_series';
import { MINUTE_MS } from '../../../../common/time';

/** Time a tick spends filling series. The rest wait for the next tick, as warming up. */
const BACKFILL_BUDGET_MS = 30_000;
/** Count queries at once, so a wave of new series does not crowd the cluster. */
const BACKFILL_CONCURRENCY = 4;
/**
 * Most minutes one count query reads. Each piece is stored once counted, so a series whose whole
 * window does not fit in the budget goes on from there at the next tick instead of starting over.
 */
const BACKFILL_PIECE_MINUTES = 60;

/** A series and the minutes of it to count. */
export interface SeriesToFill {
  series: string;
  /** The query of a knowledge indicator with this series; its filters give the counts. */
  esql: string;
  /** `[from, to)` in epoch milliseconds, on minute boundaries. */
  from: number;
  to: number;
}

/**
 * The minutes of a series to count over `[start, end)`, from its first missing minute to its last.
 * A series with no stored count misses all of them. A stored series misses only the minutes before
 * its newest one: the minutes after it are its rule's to count on its next run. The minutes stored
 * between the first and the last missing one are counted again, which the read's MAX merge absorbs.
 */
export function findMissingRange({
  stored,
  start,
  end,
}: {
  stored?: StoredSeries;
  start: number;
  end: number;
}): { from: number; to: number } | undefined {
  if (!stored) {
    return { from: start, to: end };
  }
  const newest = Math.max(...stored.counts.keys());
  // The read keeps only the window's minutes, so a series with as many counts as minutes up to its
  // newest has no hole: most series, every tick, without walking the window.
  if (stored.counts.size === (newest - start) / MINUTE_MS + 1) {
    return undefined;
  }
  const missing = Array.from(
    { length: Math.max(0, (newest - start) / MINUTE_MS) },
    (_, index) => start + index * MINUTE_MS
  ).filter((minute) => !stored.counts.has(minute));
  return missing.length > 0
    ? { from: missing[0], to: missing[missing.length - 1] + MINUTE_MS }
    : undefined;
}

/**
 * Counts the missing minutes of each series, as the detection account, and stores them in
 * `.rule-events` beside its rule's counts, for the next tick's read. Series are filled in the order
 * given, within a time budget; what fails or is left is noted and logged, never thrown, so a
 * backfill never costs the tick its readings. A cancelled tick still fails.
 */
export async function fillSeries({
  context,
  toFill,
  notes,
}: {
  context: GeneratorContext;
  toFill: SeriesToFill[];
  /** Filled with what the backfill could not do. */
  notes: string[];
}): Promise<void> {
  if (toFill.length === 0) {
    return;
  }
  const { abortSignal, logger } = context;
  // A listener added after the abort would never fire, and the counts would outlive the tick.
  abortSignal.throwIfAborted();
  // One controller that the budget and a cancelled tick both abort, as the engine's run budget: no
  // `AbortSignal.any`, which keeps its sources' listeners until they are garbage collected.
  const budget = new AbortController();
  const budgetTimer = setTimeout(() => budget.abort(), BACKFILL_BUDGET_MS);
  const abortBackfill = () => budget.abort();
  abortSignal.addEventListener('abort', abortBackfill, { once: true });

  let outcomes: Array<'filled' | 'failed' | 'left'>;
  try {
    outcomes = await pMap(
      toFill,
      async (one): Promise<'filled' | 'failed' | 'left'> => {
        if (budget.signal.aborted) {
          return 'left';
        }
        try {
          await fillOne({ context, one, signal: budget.signal });
          return 'filled';
        } catch (error) {
          if (abortSignal.aborted) {
            throw error;
          }
          if (budget.signal.aborted) {
            return 'left';
          }
          // The raw error stays in the log: notes reach readers without Elasticsearch privileges.
          logger.warn(
            `Could not fill the missing minutes of a Known failures series: ${toSingleLine(
              getErrorMessage(error)
            ).slice(0, MAX_LOGGED_ERROR_LENGTH)}`
          );
          return 'failed';
        }
      },
      { concurrency: BACKFILL_CONCURRENCY }
    );
  } finally {
    clearTimeout(budgetTimer);
    abortSignal.removeEventListener('abort', abortBackfill);
  }

  const failed = outcomes.filter((outcome) => outcome === 'failed').length;
  const left = outcomes.filter((outcome) => outcome === 'left').length;
  if (failed > 0) {
    notes.push(
      `could not count the missing minutes of ${failed} Known failures series, so they wait for the next tick, see the Kibana server log`
    );
  }
  if (left > 0) {
    notes.push(
      `ran out of the ${
        BACKFILL_BUDGET_MS / 1000
      } s for counting missing minutes with ${left} Known failures series left, so they wait for the next tick`
    );
  }
}

/**
 * Counts a series' missing minutes in pieces of {@link BACKFILL_PIECE_MINUTES}, newest first, and
 * stores each piece once counted. Newest first, so a series cut short still starts after its window
 * does and stays warming up: oldest first would leave a hole in the middle that the next tick judges
 * around. A piece that fails stops the series, so its older pieces are never stored past a hole.
 */
async function fillOne({
  context,
  one: { series, esql, from, to },
  signal,
}: {
  context: GeneratorContext;
  one: SeriesToFill;
  signal: AbortSignal;
}): Promise<void> {
  for (let pieceTo = to; pieceTo > from; pieceTo -= BACKFILL_PIECE_MINUTES * MINUTE_MS) {
    // The budget may run out between two pieces, when no query is waiting to be aborted.
    signal.throwIfAborted();
    await fillPiece({
      context,
      piece: {
        series,
        esql,
        from: Math.max(from, pieceTo - BACKFILL_PIECE_MINUTES * MINUTE_MS),
        to: pieceTo,
      },
      signal,
    });
  }
}

async function fillPiece({
  context: { esClient, ruleEvents, cpsEnabled },
  piece: { series, esql, from, to },
  signal,
}: {
  context: GeneratorContext;
  piece: SeriesToFill;
  signal: AbortSignal;
}): Promise<void> {
  // Whole or not at all: a shard missing from a count would store too low a minute, and the MAX
  // merge would keep it until a run recounts it.
  const { columns, values } = await esClient.esql.query(
    {
      query: compileCountEvidenceQuery({ esql, from, to, cpsEnabled, bucketMinutes: 1 }),
      allow_partial_results: false,
    },
    { signal }
  );
  const matchesAt = columns.findIndex(({ name }) => name === 'matches');
  const periodAt = columns.findIndex(({ name }) => name === 'period');
  const minuteCounts = values
    .flatMap((row) => {
      const [count, period] = [row[matchesAt], row[periodAt]];
      return typeof count === 'number' && typeof period === 'string'
        ? [`${new Date(period).toISOString()}=${count}`]
        : [];
    })
    .sort();
  if (minuteCounts.length === 0) {
    return;
  }
  // Stamped at the end of the minutes it counts, so the read of a window that holds any of them,
  // bounded on when documents were written, finds it.
  await ruleEvents.write({
    source: KNOWN_FAILURES_COUNTS_SOURCE,
    fingerprint: series,
    timestamp: new Date(to).toISOString(),
    data: { [SERIES_FIELD]: series, [MINUTE_COUNTS_FIELD]: minuteCounts },
  });
}
