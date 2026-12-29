/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { sumBy } from 'lodash';
import { termQuery } from '@kbn/observability-plugin/server';
import { EVENT_OUTCOME } from '../../../common/es_fields/apm';
import { EventOutcome } from '../../../common/event_outcome';

/**
 * A region of the latency map: a time window in epoch milliseconds, a duration range in
 * microseconds and, when it is about failures, the failed traces alone. A part left out
 * does not narrow.
 */
export interface TraceSelection {
  start?: number;
  end?: number;
  minDuration?: number;
  maxDuration?: number;
  failedOnly?: boolean;
}

/** The window of the range a selection keeps: its own, never outside the range. */
export const getSelectionWindow = (
  { start, end }: { start: number; end: number },
  selection: TraceSelection = {}
): { start: number; end: number } => ({
  start: Math.max(start, selection.start ?? start),
  end: Math.min(end, selection.end ?? end),
});

/**
 * What of a selection filters documents, whether they are events or metrics: its window and
 * the failed outcome. The window ends before its last millisecond, as a column of the map
 * does: metric documents are stamped on the minute, and one on the end of the window is of
 * the minute after. Unless the window ends with the range, whose own end it then keeps.
 */
export const getSelectionDocumentFilters = (
  range: { start: number; end: number },
  selection: TraceSelection = {}
): QueryDslQueryContainer[] => {
  const window = getSelectionWindow(range, selection);
  const gte = window.start > range.start ? window.start : undefined;
  const lt = window.end < range.end ? window.end : undefined;
  const windowFilter: QueryDslQueryContainer[] =
    gte !== undefined || lt !== undefined
      ? [{ range: { '@timestamp': { gte, lt, format: 'epoch_millis' } } }]
      : [];
  const failedFilter = selection.failedOnly ? termQuery(EVENT_OUTCOME, EventOutcome.failure) : [];
  return [...windowFilter, ...failedFilter];
};

/** The duration range of a selection, if it has one: `from` inclusive, `to` exclusive. */
export const getSelectionDurationRange = ({ minDuration, maxDuration }: TraceSelection = {}):
  | { from?: number; to?: number }
  | undefined => {
  const from = minDuration !== undefined && minDuration > 0 ? minDuration : undefined;
  return from === undefined && maxDuration === undefined ? undefined : { from, to: maxDuration };
};

/** How many steps a duration range is read in to estimate the mean of what is inside it. */
export const DURATION_ESTIMATE_STEPS = 32;

/**
 * Durations from `from` to `to` in equal steps on a log scale, as durations spread: the
 * points at which the rank of a duration histogram is read.
 */
export const getDurationEstimatePoints = (
  from: number,
  to: number,
  steps = DURATION_ESTIMATE_STEPS
): number[] => {
  const low = Math.max(from, 1);
  const high = Math.max(to, low);
  if (high === low) {
    return [low];
  }
  const ratio = (high / low) ** (1 / steps);
  // The last point is `high` itself, not `low * ratio ** steps`, which may drift from it.
  return Array.from({ length: steps + 1 }, (_, step) =>
    step === steps ? high : low * ratio ** step
  );
};

/**
 * The mean of the durations between the first and the last point, from the share of
 * durations at or under each point (a percentile rank): each step weighs as the share
 * inside it, at its middle on the log scale. Undefined when no duration is inside.
 *
 * A duration histogram has no sum of a part of its values, so the mean of a part is an
 * estimate: within half a step of the true one, and closer the more steps the values span.
 */
export const estimateMeanDuration = (
  points: number[],
  ranks: Array<number | null>
): number | undefined => {
  const stepsInside = points
    .slice(0, -1)
    .map((lower, step) => ({
      share: (ranks[step + 1] ?? 0) - (ranks[step] ?? 0),
      middle: Math.sqrt(lower * points[step + 1]),
    }))
    .filter(({ share }) => share > 0);

  const totalShare = sumBy(stepsInside, 'share');
  if (totalShare === 0) {
    return undefined;
  }
  return sumBy(stepsInside, ({ share, middle }) => share * middle) / totalShare;
};

/** How many of a group's durations are inside a selection, and how many it has in all. */
export interface SelectionPopulation {
  selected: number;
  total: number;
}

/**
 * The mean of the durations of a group known to have some inside a selection, which the
 * ranks alone may not show. A selection holds the durations from its lower bound up to its
 * upper one, `[from, to)`, while the ranks tell the share in `(from, to]`: durations exactly
 * on the lower bound have no share. With the population, the ones inside the selection that
 * the ranks do not account for are those on the bound, the first point, and weigh in at it.
 */
export const estimateSelectedMeanDuration = (
  points: number[],
  ranks: Array<number | null>,
  population?: SelectionPopulation
): number | undefined => {
  const innerMean = estimateMeanDuration(points, ranks);
  const areRanksKnown = ranks.length > 0 && ranks.every((rank) => rank !== null);
  if (!areRanksKnown) {
    return innerMean;
  }
  if (!population || population.selected <= 0) {
    return innerMean ?? points[0];
  }

  const innerShare = Math.max(0, ((ranks[ranks.length - 1] ?? 0) - (ranks[0] ?? 0)) / 100);
  const innerCount = Math.min(population.selected, innerShare * population.total);
  const boundCount = population.selected - innerCount;
  if (innerMean === undefined) {
    return points[0];
  }
  return (boundCount * points[0] + innerCount * innerMean) / population.selected;
};
