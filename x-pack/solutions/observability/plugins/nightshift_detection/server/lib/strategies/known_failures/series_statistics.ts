/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAD_SCALE } from '../../../utils/stats_utils';
import { KNOWN_FAILURES_SETTINGS } from './constants';
import type { KnownFailureChange, KnownFailureMeasurement } from './known_failure_row';
import type { StoredSeries } from './stored_series';
import { MINUTE_MS } from '../../../../common/time';

/** What one tick measures of a stored series, before it is tied to a rule. */
export type SeriesMeasurement = Omit<KnownFailureMeasurement, 'rule_id'>;

/**
 * Measures a stored series as a Known failures rule run used to measure its own window, so the
 * judgement reads the same numbers: the newest minutes, the normal level of the hour before them
 * without its spikes, the latest step or trend change with the levels around it, and the recent and
 * earlier levels. The window ends at the series' newest stored minute.
 *
 * The newest minutes start at the previous tick's window, at least `newest_minutes`, so a minute is
 * judged whether its rule run stored it before or after the previous tick read the series, plus the
 * minutes a breach looks back on to be confirmed, so it is confirmed by one the previous tick judged
 * alone. A minute judged twice is reported once. A minute no document counted is left out of every level instead of
 * read as zero: zero would be a dip, then a step.
 *
 * Returns `undefined` when the hour before the newest minutes holds no count to measure a normal
 * level from.
 */
export function measureStoredSeries({
  stored,
  windowFrom,
}: {
  stored: StoredSeries;
  /** Start of the tick's window, in epoch milliseconds. */
  windowFrom: number;
}): SeriesMeasurement | undefined {
  const {
    window_minutes: windowMinutes,
    newest_minutes: newestMinutes,
    baseline_minutes: baselineMinutes,
    recent_minutes: recentMinutes,
    earlier_minutes: earlierMinutes,
    rule_every_minutes: everyMinutes,
    confirmation: { within_minutes: confirmationMinutes },
  } = KNOWN_FAILURES_SETTINGS;
  const minutes = [...stored.counts]
    .map(([minute, count]) => ({ minute, count }))
    .sort((left, right) => left.minute - right.minute);
  const end = minutes[minutes.length - 1].minute + MINUTE_MS;
  const windowStart = end - windowMinutes * MINUTE_MS;
  // From the previous tick's window: that tick may have read the series before its rule run stored
  // the newest minutes, and this one after. A breach there may only be confirmed by one here, so the
  // minutes a breach looks back on come too. A tick that catches up is covered by its window, which
  // starts where the previous tick stopped. The hour cap only keeps the baseline in the window if a
  // window ever spans more than an hour.
  const newestStart = Math.max(
    Math.min(end - newestMinutes * MINUTE_MS, windowFrom - everyMinutes * MINUTE_MS) -
      (confirmationMinutes - 1) * MINUTE_MS,
    end - baselineMinutes * MINUTE_MS
  );
  const countsIn = ({ from, to = end }: { from: number; to?: number }) =>
    minutes.filter(({ minute }) => minute >= from && minute < to).map(({ count }) => count);

  const baselineCounts = countsIn({
    from: newestStart - baselineMinutes * MINUTE_MS,
    to: newestStart,
  });
  const baseline = measureBaseline(baselineCounts);
  if (!baseline) {
    return undefined;
  }

  return {
    minutes: minutes.filter(({ minute }) => minute >= newestStart),
    baseline,
    change: measureChange({ stored, windowStart, countsIn }),
    recent_median: median(countsIn({ from: end - recentMinutes * MINUTE_MS })),
    earlier_median: median(
      countsIn({ from: windowStart, to: windowStart + earlierMinutes * MINUTE_MS })
    ),
  };
}

/**
 * The normal level of an hour of counts: its median and median absolute deviation, then the mean
 * and population standard deviation of the minutes that are not spikes, so one incident does not
 * widen the threshold for the hour after it.
 */
function measureBaseline(counts: number[]): KnownFailureMeasurement['baseline'] | undefined {
  if (counts.length === 0) {
    return undefined;
  }
  const {
    mad_k: madK,
    min_delta: minDelta,
    trim_factor: trimFactor,
  } = KNOWN_FAILURES_SETTINGS.baseline;
  const baselineMedian = median(counts);
  const mad = median(counts.map((count) => Math.abs(count - baselineMedian)));
  const spikeAbove = baselineMedian + trimFactor * Math.max(madK * MAD_SCALE * mad, minDelta);
  // A spike is above the median, so at least the median's own minutes are kept.
  const kept = counts.filter((count) => count <= spikeAbove);
  const mean = kept.reduce((sum, count) => sum + count, 0) / kept.length;
  const variance = kept.reduce((sum, count) => sum + (count - mean) ** 2, 0) / kept.length;
  return { median: baselineMedian, mad, mean, std_dev: Math.sqrt(variance) };
}

/**
 * The latest step or trend change, with the median from the change before it, or the window start,
 * up to it, and the median from it on. The latest, not the most significant: an older, larger change
 * must not hide a new rise.
 */
function measureChange({
  stored: { levelChanges },
  windowStart,
  countsIn,
}: {
  stored: StoredSeries;
  windowStart: number;
  countsIn: (range: { from: number; to?: number }) => number[];
}): KnownFailureChange | undefined {
  const inWindow = levelChanges.filter(({ at }) => at >= windowStart);
  const latest = inWindow[inWindow.length - 1];
  if (!latest) {
    return undefined;
  }
  const before = countsIn({
    from: inWindow[inWindow.length - 2]?.at ?? windowStart,
    to: latest.at,
  });
  const after = countsIn({ from: latest.at });
  if (before.length === 0) {
    return undefined;
  }
  return {
    at: latest.at,
    type: latest.type,
    pvalue: latest.pvalue,
    before_median: median(before),
    before_minutes: before.length,
    after_median: median(after),
  };
}

/** The middle count, or the mean of the two middle ones, as Elasticsearch's `MEDIAN` gives it. */
export function median(counts: number[]): number {
  const sorted = [...counts].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
