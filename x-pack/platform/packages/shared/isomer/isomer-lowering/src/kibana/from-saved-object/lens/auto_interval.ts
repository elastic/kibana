/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// Kibana's `TimeBuckets.getInterval` for a Lens date histogram: `calc_auto_interval.ts`, `calc_es_interval.ts` and
// `time_buckets.ts` under `src/platform/plugins/shared/data/common/search/aggs/buckets/lib/time_buckets/`.

/** `histogram:barTarget` and `histogram:maxBars`. */
export interface HistogramSettings {
  barTarget: number;
  maxBars: number;
}

export const DEFAULT_HISTOGRAM_SETTINGS: HistogramSettings = { barTarget: 50, maxBars: 1000 };

/** Lens's interval when it has no time range to size `auto` by. */
const DEFAULT_INTERVAL = '1h';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** `moment.duration` lengths, which count a month as 30 days and a year as 365. */
const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: SECOND,
  m: MINUTE,
  h: HOUR,
  d: DAY,
  w: WEEK,
  M: 30 * DAY,
  y: 365 * DAY,
};

/** `boundsDescendingRaw`: a per-bucket target below `bound` picks the `interval` of the row above it. */
const BOUNDS_DESCENDING: ReadonlyArray<{ bound: number; interval: number }> = [
  { bound: Infinity, interval: UNIT_MS.y },
  { bound: UNIT_MS.y, interval: UNIT_MS.M },
  { bound: 3 * WEEK, interval: WEEK },
  { bound: WEEK, interval: DAY },
  { bound: 24 * HOUR, interval: 12 * HOUR },
  { bound: 6 * HOUR, interval: 3 * HOUR },
  { bound: 2 * HOUR, interval: HOUR },
  { bound: 45 * MINUTE, interval: 30 * MINUTE },
  { bound: 20 * MINUTE, interval: 10 * MINUTE },
  { bound: 9 * MINUTE, interval: 5 * MINUTE },
  { bound: 3 * MINUTE, interval: MINUTE },
  { bound: 45 * SECOND, interval: 30 * SECOND },
  { bound: 15 * SECOND, interval: 10 * SECOND },
  { bound: 7.5 * SECOND, interval: 5 * SECOND },
  { bound: 5 * SECOND, interval: SECOND },
  { bound: 500, interval: 100 },
];

const normalizeMinimumInterval = (targetMs: number) =>
  Number.isNaN(targetMs) ? 0 : Math.max(Math.floor(targetMs), 1);

export const calcAutoIntervalNear = (targetBucketCount: number, durationMs: number): number => {
  const target = durationMs / targetBucketCount;
  const lowerBoundIndex = BOUNDS_DESCENDING.findIndex(({ bound }) => bound <= target);
  return lowerBoundIndex !== -1
    ? BOUNDS_DESCENDING[lowerBoundIndex - 1]!.interval
    : normalizeMinimumInterval(target);
};

export const calcAutoIntervalLessThan = (maxBucketCount: number, durationMs: number): number => {
  const max = durationMs / maxBucketCount;
  return (
    BOUNDS_DESCENDING.find(({ interval }) => interval <= max)?.interval ??
    normalizeMinimumInterval(max)
  );
};

/**
 * `dateMath.unitsDesc`, where `w` only takes a value of 1. A duration of milliseconds is never a whole number of
 * moment's months or years (`as('M')` counts 146097 days per 4800 months), so those never match.
 */
const UNITS_DESC = ['w', 'd', 'h', 'm', 's', 'ms'] as const;
const LARGE_MAX = UNITS_DESC.indexOf('w');

/** `convertDurationToNormalizedEsInterval`: the largest unit the duration is a whole number of. */
const normalizedEsInterval = (durationMs: number): { value: number; unit: string } => {
  for (const [index, unit] of UNITS_DESC.entries()) {
    const value = durationMs / UNIT_MS[unit]!;
    if (value >= 1 && Math.floor(value) === value && (index > LARGE_MAX || value === 1)) {
      return { value, unit };
    }
  }
  return { value: durationMs, unit: 'ms' };
};

/** Kibana's interval syntax, e.g. `3h` or `d`; a missing count is 1. */
const parseInterval = (interval: string): { value: number; unit: string } | undefined => {
  const match = /^(\d+)?\s*(ms|s|m|h|d|w|M|y)$/.exec(interval.trim());
  return match ? { value: Number(match[1] ?? 1), unit: match[2]! } : undefined;
};

/** A month or a year as ES|QL's words, since `BUCKET` readers lowercase units and `M` would read as minutes. */
const CALENDAR_WORDS: Record<string, string> = { M: 'month', y: 'year' };

const esqlSpan = ({ value, unit }: { value: number; unit: string }) =>
  CALENDAR_WORDS[unit]
    ? `${value} ${CALENDAR_WORDS[unit]}${value === 1 ? '' : 's'}`
    : `${value}${unit}`;

/**
 * The span a Lens date histogram buckets by, as a `BUCKET` argument: `auto` sized to `barTarget` buckets over the
 * time range, and any interval scaled up so the range holds no more than `maxBars`.
 */
export const dateHistogramSpan = (
  interval: string | undefined,
  durationMs: number | undefined,
  { barTarget, maxBars }: HistogramSettings = DEFAULT_HISTOGRAM_SETTINGS
): string => {
  const explicit = interval && interval !== 'auto' ? parseInterval(interval) : undefined;
  if (interval && interval !== 'auto' && !explicit) {
    return interval;
  }
  if (!durationMs) {
    return explicit ? esqlSpan(explicit) : DEFAULT_INTERVAL;
  }
  const intervalMs = explicit
    ? explicit.value * UNIT_MS[explicit.unit]!
    : calcAutoIntervalNear(barTarget, durationMs);
  const minInterval = calcAutoIntervalLessThan(maxBars, durationMs);
  if (intervalMs < minInterval) {
    return esqlSpan(normalizedEsInterval(minInterval));
  }
  return esqlSpan(explicit ?? normalizedEsInterval(intervalMs));
};
