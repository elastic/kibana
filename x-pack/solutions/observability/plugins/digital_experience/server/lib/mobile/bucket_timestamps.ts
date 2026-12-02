/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { keyBy, sortBy, sortedUniq, sortedLastIndex } from 'lodash';
import moment from 'moment-timezone';
import type { HistogramInterval } from '../../../common/types/applications';

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** Wider than any UTC offset a zone ever had, so a local time is found among its neighbours. */
const MAX_OFFSET_MS = 16 * 60 * MINUTE_MS;
const UTC_OFFSET = /^([+-])(\d{2}):(\d{2})$/;

type CalendarUnit = Exclude<HistogramInterval['unit'], 's'>;

const MOMENT_START_OF: Readonly<Record<CalendarUnit, moment.unitOfTime.StartOf>> = {
  d: 'day',
  w: 'isoWeek',
  M: 'month',
  y: 'year',
};

/**
 * A zone's UTC offsets, each from its start: `starts[0]` is `-Infinity`, and consecutive offsets
 * differ, as Elasticsearch's (java.time's) transitions do.
 */
interface ZoneOffsets {
  starts: number[];
  offsets: number[];
}

const readZoneOffsets = (timeZone: string): ZoneOffsets => {
  const fixed = UTC_OFFSET.exec(timeZone);
  if (fixed) {
    const [, sign, hours, minutes] = fixed;
    const offset = (sign === '-' ? -1 : 1) * (Number(hours) * 60 + Number(minutes)) * MINUTE_MS;
    return { starts: [-Infinity], offsets: [offset] };
  }
  const zone = moment.tz.zone(timeZone);
  if (!zone) {
    throw new Error(`Unknown time zone [${timeZone}]`);
  }
  // moment-timezone counts minutes west of UTC, and splits periods java.time doesn't, e.g. on a
  // change of abbreviation only.
  const zoneOffsets: ZoneOffsets = { starts: [], offsets: [] };
  zone.offsets.forEach((minutesWest, index) => {
    const offset = Math.round(-minutesWest * MINUTE_MS);
    if (zoneOffsets.offsets.at(-1) !== offset) {
      zoneOffsets.starts.push(index === 0 ? -Infinity : zone.untils[index - 1]);
      zoneOffsets.offsets.push(offset);
    }
  });
  return zoneOffsets;
};

const zoneOffsetsCache = new Map<string, ZoneOffsets>();

const zoneOffsetsOf = (timeZone: string): ZoneOffsets => {
  const zoneOffsets = zoneOffsetsCache.get(timeZone) ?? readZoneOffsets(timeZone);
  zoneOffsetsCache.set(timeZone, zoneOffsets);
  return zoneOffsets;
};

/** The offset in effect at `utc`, by its index. */
const offsetIndexAt = ({ starts }: ZoneOffsets, utc: number): number =>
  sortedLastIndex(starts, utc) - 1;

const hasTransitionIn = (zone: ZoneOffsets, from: number, to: number): boolean =>
  offsetIndexAt(zone, from) !== offsetIndexAt(zone, to);

/** How Elasticsearch resolves a rounded local time that is missing or repeated in the zone. */
interface LocalTimeStrategy {
  inGap: (local: number, index: number) => number;
  beforeGap: (local: number, index: number) => number;
  inOverlap: (local: number, index: number) => number;
  beforeOverlap: (local: number, index: number) => number;
}

/**
 * Elasticsearch's `LocalTimeOffset#localToUtc`: a local time of the offset at `index`, or of one
 * before it, back to UTC, the local times a change skipped or repeated left to `strategy`.
 */
const localToUtc = (
  zone: ZoneOffsets,
  local: number,
  index: number,
  strategy: LocalTimeStrategy
): number => {
  const offset = zone.offsets[index];
  if (index === 0) {
    return local - offset;
  }
  const start = zone.starts[index];
  const previous = zone.offsets[index - 1];
  if (offset > previous) {
    if (local >= start + offset) {
      return local - offset;
    }
    return local >= start + previous
      ? strategy.inGap(local, index)
      : strategy.beforeGap(local, index);
  }
  if (local >= start + previous) {
    return local - offset;
  }
  return local >= start + offset
    ? strategy.inOverlap(local, index)
    : strategy.beforeOverlap(local, index);
};

/** java.time's `ZoneRules#getValidOffsets`: none in a gap, the earlier first in an overlap. */
const validOffsetsAt = (zone: ZoneOffsets, local: number): number[] => {
  const { starts, offsets } = zone;
  const valid: number[] = [];
  const last = offsetIndexAt(zone, local + MAX_OFFSET_MS);
  for (
    let index = Math.max(offsetIndexAt(zone, local - MAX_OFFSET_MS), 0);
    index <= last;
    index++
  ) {
    const from = starts[index] + offsets[index];
    const to = index + 1 < starts.length ? starts[index + 1] + offsets[index] : Infinity;
    if (local >= from && local < to) {
      valid.push(offsets[index]);
    }
  }
  return valid;
};

/** The transition a local time missing from the zone falls in. */
const gapStartAt = (zone: ZoneOffsets, local: number): number => {
  const { starts, offsets } = zone;
  const last = offsetIndexAt(zone, local + MAX_OFFSET_MS);
  for (
    let index = Math.max(offsetIndexAt(zone, local - MAX_OFFSET_MS), 1);
    index <= last;
    index++
  ) {
    if (local >= starts[index] + offsets[index - 1] && local < starts[index] + offsets[index]) {
      return starts[index];
    }
  }
  throw new Error(`No gap at local time [${local}]`);
};

/** The first instant of a local time, the transition when the zone skipped it. */
const firstInstantOf = (zone: ZoneOffsets, local: number): number => {
  const [earliest] = validOffsetsAt(zone, local);
  return earliest === undefined ? gapStartAt(zone, local) : local - earliest;
};

const toLocal = (zone: ZoneOffsets, utc: number): number =>
  utc + zone.offsets[offsetIndexAt(zone, utc)];

const floorTo = (value: number, interval: number): number =>
  Math.floor(value / interval) * interval;

/** A bucket's start, and the start of the bucket after a bucket's. */
interface Rounding {
  round: (utc: number) => number;
  next: (key: number) => number;
}

/** Elasticsearch's `TimeUnitRounding` to midnight: days, ISO weeks, months and years. */
const calendarRounding = (zone: ZoneOffsets, unit: CalendarUnit): Rounding => {
  const floorLocal = (local: number): number =>
    unit === 'd'
      ? floorTo(local, DAY_MS)
      : moment.utc(local).startOf(MOMENT_START_OF[unit]).valueOf();
  const strategy: LocalTimeStrategy = {
    inGap: (_, index) => zone.starts[index],
    beforeGap: (local, index) => localToUtc(zone, local, index - 1, strategy),
    inOverlap: (local, index) => localToUtc(zone, local, index - 1, strategy),
    beforeOverlap: (local, index) => localToUtc(zone, local, index - 1, strategy),
  };
  return {
    round: (utc) =>
      localToUtc(zone, floorLocal(toLocal(zone, utc)), offsetIndexAt(zone, utc), strategy),
    next: (key) =>
      firstInstantOf(
        zone,
        moment
          .utc(floorLocal(toLocal(zone, key)))
          .add(1, unit)
          .valueOf()
      ),
  };
};

/**
 * Elasticsearch's `TimeIntervalRounding#JavaTimeRounding#round`: a rounded local time before the
 * offset in effect began is rounded again from just before that change.
 */
const javaTimeIntervalRound = (zone: ZoneOffsets, interval: number, utc: number): number => {
  const roundedLocal = floorTo(toLocal(zone, utc), interval);
  const valid = validOffsetsAt(zone, roundedLocal);
  if (valid.length === 0) {
    return gapStartAt(zone, roundedLocal);
  }
  const index = offsetIndexAt(zone, utc);
  const offsetStart = zone.starts[index];
  for (let offsetIndex = valid.length - 1; offsetIndex >= 0; offsetIndex--) {
    const instant = roundedLocal - valid[offsetIndex];
    if (index > 0 && instant < offsetStart) {
      return javaTimeIntervalRound(zone, interval, offsetStart - 1);
    }
    if (utc >= instant) {
      return instant;
    }
  }
  return roundedLocal - valid[0];
};

/** Elasticsearch's `TimeIntervalRounding#JavaTimeRounding#nextRoundingValue`, a search on `round`. */
const searchNextRoundingValue = (
  round: (utc: number) => number,
  interval: number,
  utc: number
): number => {
  const previousRound = round(utc);
  let increment = interval;
  let from = previousRound;
  for (let iterations = 1; iterations < 100; iterations++) {
    from += increment;
    const rounded = round(from);
    if (rounded <= previousRound) {
      if (increment < 0) {
        increment = Math.trunc(-increment / 2);
      }
      continue;
    }
    if (round(rounded - 1) > previousRound) {
      if (increment > 0) {
        increment = Math.trunc(-increment / 2);
      }
      continue;
    }
    return rounded;
  }
  return round(from);
};

/**
 * Elasticsearch's `TimeIntervalRounding`: the local time floored to the interval since the epoch,
 * back to UTC. Over a transition, the next bucket is searched as Elasticsearch searches it, as a
 * bucket next to a change of offset can be shorter or longer than the interval.
 */
const fixedRounding = (
  zone: ZoneOffsets,
  interval: number,
  { min, max }: { min: number; max: number }
): Rounding => {
  const strategy: LocalTimeStrategy = {
    inGap: (_, index) => zone.starts[index],
    beforeGap: (local, index) => localToUtc(zone, local, index - 1, strategy),
    inOverlap: (local, index) => local - zone.offsets[index],
    beforeOverlap: (_, index) =>
      localToUtc(
        zone,
        floorTo(zone.starts[index] + zone.offsets[index - 1] - 1, interval),
        index - 1,
        strategy
      ),
  };
  const round = (utc: number): number =>
    localToUtc(zone, floorTo(toLocal(zone, utc), interval), offsetIndexAt(zone, utc), strategy);
  if (!hasTransitionIn(zone, min - interval, max + interval)) {
    const offset = zone.offsets[offsetIndexAt(zone, min)];
    return { round, next: (key) => floorTo(key + offset, interval) + interval - offset };
  }
  return {
    round,
    next: (key) =>
      searchNextRoundingValue((utc) => javaTimeIntervalRound(zone, interval, utc), interval, key),
  };
};

/**
 * Every bucket of the range, empty ones included, without a search: the keys a `date_histogram`
 * with `extended_bounds` from `start` to `end - 1` returns, and that ES|QL's `BUCKET` and `TBUCKET`
 * give the documents, with the same interval and time zone.
 */
export const bucketTimestampsOf = ({
  start,
  end,
  interval: { value, unit },
  timeZone,
}: {
  start: number;
  end: number;
  interval: HistogramInterval;
  timeZone: string;
}): number[] => {
  const zone = zoneOffsetsOf(timeZone);
  const roundingOver = (range: { min: number; max: number }): Rounding =>
    unit === 's' ? fixedRounding(zone, value * SECOND_MS, range) : calendarRounding(zone, unit);
  // `extended_bounds` includes its max, the range doesn't
  const max = end - 1;
  const { round } = roundingOver({ min: start, max });
  const first = round(start);
  const last = round(max);
  const { next } = roundingOver({ min: first, max: last });

  const timestamps: number[] = [];
  for (let key = first; key <= last;) {
    timestamps.push(key);
    const nextKey = next(key);
    if (nextKey <= key) {
      throw new Error(`The bucket after [${key}] in [${timeZone}] does not start after it`);
    }
    key = nextKey;
  }
  return timestamps;
};

/** Every bucket of the range and of the points, sorted, so a chart never draws across an empty one. */
export const allBucketTimestamps = (
  bucketTimestamps: readonly number[],
  pointTimestamps: readonly number[]
): number[] => sortedUniq(sortBy([...bucketTimestamps, ...pointTimestamps]));

/** A point per timestamp: the series' own, or `emptyPoint` where it has none. */
export const fillBuckets = <TPoint extends { timestamp: number }>(
  points: readonly TPoint[],
  timestamps: readonly number[],
  emptyPoint: (timestamp: number) => TPoint
): TPoint[] => {
  const byTimestamp = keyBy(points, 'timestamp');
  return timestamps.map((timestamp) => byTimestamp[timestamp] ?? emptyPoint(timestamp));
};
