/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MINUTE_MS } from '../../../../common/time';

/**
 * The `CHANGE_POINT` types that move the level for longer than a minute. A `spike` or `dip` lasts
 * one minute, which the baseline check covers, and as the latest change it would hide an earlier
 * step from every later run. The other types (`distribution_change`, `non_stationary`, `stationary`,
 * `indeterminable`) say nothing about a rise.
 */
const IS_LEVEL_CHANGE = 'change_point_type IN ("step_change", "trend_change")';

/** The `data` leaf a Known failures count document stores its series key in. */
export const SERIES_FIELD = 'series';
/** The `data` leaf holding a document's `<minute start>=<count>` strings. */
export const MINUTE_COUNTS_FIELD = 'newest_minute_counts';

/** A `minute_counts` value of {@link compileStoredSeriesCommands}: `<offset>=<count>`. */
const PACKED_MINUTE_COUNT = /^(\d+)=(\d+)$/;
/** A `level_changes` value of {@link compileStoredSeriesCommands}: `<offset>=<type>=<p-value>`. */
const PACKED_LEVEL_CHANGE = /^(\d+)=([a-z_]+)=(.+)$/;

/** A step or trend change `CHANGE_POINT` found in a stored series. */
export interface StoredLevelChange {
  /** Start of the minute the change begins at, in epoch milliseconds. */
  at: number;
  type: string;
  pvalue: number;
}

/** A series rebuilt from the counts stored in `.rule-events`, one count per minute. */
export interface StoredSeries {
  series: string;
  /** Count by minute start, in epoch milliseconds. A minute no document counted is absent. */
  counts: Map<number, number>;
  /** Oldest first. */
  levelChanges: StoredLevelChange[];
}

/**
 * The commands that rebuild every stored series over `[start, end)` (epoch milliseconds, minute
 * boundaries), after the `.rule-events` read has kept the space's count documents. A minute counted
 * by several documents (runs that overlap, a backfill) keeps its largest count, whatever the order
 * they were written in: a later recount only adds documents that arrived late. `CHANGE_POINT` runs
 * per series in Elasticsearch; the medians are left to the generator, which needs the change point
 * first and would cost another pass of the read here.
 *
 * One row per series: the minutes as `<offset>=<count>` strings, offset in minutes from `start`, so
 * a six-hour series stays a few kilobytes, and the level changes as `<offset>=<type>=<p-value>`.
 */
export function compileStoredSeriesCommands({
  start,
  end,
}: {
  start: number;
  end: number;
}): string[] {
  const from = `TO_DATETIME(${start})`;
  return [
    `EVAL series = FIELD_EXTRACT(data, "${SERIES_FIELD}")`,
    'WHERE series IS NOT NULL',
    `EVAL minute_count = FIELD_EXTRACT(data, "${MINUTE_COUNTS_FIELD}")`,
    'MV_EXPAND minute_count',
    'DISSECT minute_count "%{minute_text}=%{count_text}"',
    'EVAL minute = TO_DATETIME(minute_text), count = TO_LONG(count_text)',
    `WHERE minute >= ${from} AND minute < TO_DATETIME(${end})`,
    'STATS count = MAX(count) BY series, minute',
    'CHANGE_POINT count ON minute AS change_point_type, change_point_pvalue BY series',
    [
      `EVAL offset = DATE_DIFF("minute", ${from}, minute)`,
      'minute_count = CONCAT(TO_STRING(offset), "=", TO_STRING(count))',
      `level_change = CASE(${IS_LEVEL_CHANGE}, CONCAT(TO_STRING(offset), "=", change_point_type, "=", TO_STRING(change_point_pvalue)))`,
    ].join(', '),
    'STATS minute_counts = VALUES(minute_count), level_changes = VALUES(level_change) BY series',
  ];
}

/**
 * Decodes a row of {@link compileStoredSeriesCommands}, or returns `undefined` when it is not one,
 * so a malformed row is left out instead of read as a quiet series.
 */
export function decodeStoredSeries({
  row,
  start,
}: {
  row: Record<string, unknown>;
  /** The `start` the commands were compiled with. */
  start: number;
}): StoredSeries | undefined {
  const { series, minute_counts: minuteCounts, level_changes: levelChanges } = row;
  if (typeof series !== 'string') {
    return undefined;
  }
  const counts = new Map<number, number>();
  // A loop, so one malformed count drops the whole series at once instead of reading as quiet.
  for (const packed of toStrings(minuteCounts)) {
    const match = PACKED_MINUTE_COUNT.exec(packed);
    const count = Number(match?.[2]);
    if (!match || !Number.isSafeInteger(count)) {
      return undefined;
    }
    const minute = start + Number(match[1]) * MINUTE_MS;
    // The read already keeps a minute's largest count; kept here too, should two strings share a minute.
    counts.set(minute, Math.max(counts.get(minute) ?? 0, count));
  }
  if (counts.size === 0) {
    return undefined;
  }

  const changes = toStrings(levelChanges).flatMap((packed): StoredLevelChange[] => {
    const match = PACKED_LEVEL_CHANGE.exec(packed);
    const pvalue = Number(match?.[3]);
    return match && Number.isFinite(pvalue)
      ? [{ at: start + Number(match[1]) * MINUTE_MS, type: match[2], pvalue }]
      : [];
  });
  return {
    series,
    counts,
    levelChanges: changes.sort((left, right) => left.at - right.at),
  };
}

/** A one-value `VALUES` comes back as a plain string, and an empty one as `null`. */
function toStrings(value: unknown): string[] {
  return [value].flat().filter((one): one is string => typeof one === 'string');
}
