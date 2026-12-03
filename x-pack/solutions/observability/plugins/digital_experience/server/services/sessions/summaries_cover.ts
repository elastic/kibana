/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPreviousPeriod } from '../../../common/mobile/kpis';
import { isWithinSessionsRetention, SESSIONS_LOOKBACK_DAYS } from '../../../common/sessions';
import type { SummariesReach } from './summaries_reach';

const HOUR_MS = 60 * 60 * 1000;

/**
 * The shortest time range the summaries give. A session counts with all its events, also those
 * outside the range, which a day hides: on synthtrace data the page loads, vitals and JS errors of
 * the Overview's panels were within 2% of the events from 24 hours, but up to 30% off over 2 hours.
 */
export const MIN_SUMMARIES_RANGE_MS = 24 * HOUR_MS;

/**
 * The largest share of the time range, at its end, that the summaries may leave out. They stop a
 * minute or two before now, which a day hides but an hour doesn't.
 */
export const MAX_UNSUMMARIZED_SHARE = 0.01;

/**
 * Whether the summaries can give `start`-`end`: it is at least `MIN_SUMMARIES_RANGE_MS` long and
 * they are kept from its start. A range they don't reach the end of, such as one up to now, takes
 * them only when its share they may leave out is at least as long as their lag threshold: then
 * their usual lag never switches a refreshed range between them and the events.
 */
export const summariesCoverPeriod = (
  start: number,
  end: number,
  summaries: SummariesReach | null,
  now: number = Date.now()
): boolean => {
  if (
    !summaries ||
    end - start < MIN_SUMMARIES_RANGE_MS ||
    !isWithinSessionsRetention(start, SESSIONS_LOOKBACK_DAYS, now)
  ) {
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
 * the range (`summariesCoverPeriod`) and are kept for the whole previous period too.
 */
export const summariesCover = (
  start: number,
  end: number,
  summaries: SummariesReach | null,
  now: number = Date.now()
): boolean =>
  summariesCoverPeriod(start, end, summaries, now) &&
  isWithinSessionsRetention(getPreviousPeriod(start, end).start, SESSIONS_LOOKBACK_DAYS, now);
