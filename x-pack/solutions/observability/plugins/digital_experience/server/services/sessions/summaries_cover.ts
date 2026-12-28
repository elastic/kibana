/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { escapeStringValue } from '@kbn/esql-utils';
import { getPreviousPeriod } from '../../../common/mobile/kpis';
import type { SummariesReach } from './summaries_reach';

const HOUR_MS = 60 * 60 * 1000;

/**
 * The shortest time range the summaries are tried for. A session counts with all its events, also
 * those outside the range, and how much that adds depends on how long the sessions last: each
 * search bounds it itself (`withinEdgeShare`). Below this, the bound fails so often that the
 * summaries search would only delay the events'.
 */
export const MIN_SUMMARIES_RANGE_MS = 6 * HOUR_MS;

/**
 * The largest share of a count that may come from the sessions crossing the range's edges, which
 * bounds how much the summaries can add to the events' count.
 */
export const MAX_EDGE_SHARE = 0.02;

/**
 * The smallest count the bound applies to: a smaller one, like a browser row with a few page loads,
 * moves by more than 2% with one session, and is shown as it is.
 */
export const MIN_BOUNDED_COUNT = 50;

const esqlDate = (time: number): string =>
  `TO_DATETIME(${escapeStringValue(new Date(time).toISOString())})`;

/**
 * The ES|QL condition of the summaries of the sessions that cross the range's edges: those that
 * started before it or end after it. They are the only ones with events outside the range, so what
 * they hold bounds what the summaries count beyond the events.
 */
export const crossingEdgesCondition = (start: number, end: number): string =>
  `start_time < ${esqlDate(start)} OR end_time > ${esqlDate(end)}`;

/** A count of the summaries, and the part of it from the sessions crossing the range's edges. */
export interface EdgeCount {
  total: number;
  crossing: number;
  /**
   * The recorded count behind a `total` extrapolated for sampling, which `MIN_BOUNDED_COUNT` is
   * meant for: a country with 6 sampled sessions at a rate of 0.1 counts 60, but one session is
   * still more than 2% of it.
   */
  recorded?: number;
}

/**
 * Whether every count that is at least `MIN_BOUNDED_COUNT` has at most `MAX_EDGE_SHARE` of it from
 * the sessions crossing the range's edges: then the summaries count at most that much more than the
 * events, and a percentile of theirs is a percentile of the events' within as many points.
 */
export const withinEdgeShare = (counts: readonly EdgeCount[]): boolean =>
  counts.every(
    ({ total, crossing, recorded = total }) =>
      recorded < MIN_BOUNDED_COUNT || crossing <= MAX_EDGE_SHARE * total
  );

/**
 * The largest share of the time range, at its end, that the summaries may leave out. They stop a
 * minute or two before now, which a day hides but an hour doesn't.
 */
export const MAX_UNSUMMARIZED_SHARE = 0.01;

/** Older task state lacks the actual start of coverage, so keep the rebuild lookback for it. */
export const retainedSummaries = (summaries: SummariesReach | null): SummariesReach | null =>
  summaries && { ...summaries, from: summaries.summarizedFrom ?? summaries.from };

/**
 * Whether the summaries can be tried for `start`-`end`: it is at least `MIN_SUMMARIES_RANGE_MS`
 * long and they reach back to its start (`from`, which retention moves forward); their search then
 * bounds what they add (`withinEdgeShare`). A range they don't reach the end of, such as one up to
 * now, takes them only when its share they may leave out is at least as long as their lag
 * threshold: then their usual lag never switches a refreshed range between them and the events.
 */
export const summariesCoverPeriod = (
  start: number,
  end: number,
  summaries: SummariesReach | null
): boolean => {
  if (!summaries || end - start < MIN_SUMMARIES_RANGE_MS || start < summaries.from) {
    return false;
  }
  if (end <= summaries.until) {
    return true;
  }
  const allowance = MAX_UNSUMMARIZED_SHARE * (end - start);
  return allowance >= summaries.lagThresholdMs && end - summaries.until <= allowance;
};

/**
 * Whether the summaries can give the KPIs of `start`-`end` and of the period before it: they cover
 * the range (`summariesCoverPeriod`) and reach back through the whole previous period too.
 */
export const summariesCover = (
  start: number,
  end: number,
  summaries: SummariesReach | null
): boolean =>
  summariesCoverPeriod(start, end, summaries) &&
  summaries != null &&
  getPreviousPeriod(start, end).start >= summaries.from;
