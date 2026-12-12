/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MINUTE_MS } from '../../../../common/time';

/** One value of a series' history, in epoch milliseconds. */
export interface BaselineSample {
  bucket_start: number;
  value: number;
}

/** A sample that says whether it was read or added by the fill. */
export interface FilledSample extends BaselineSample {
  /** `true` for a `0` the fill added for a minute that had no reading. */
  filled: boolean;
}

const floorToMinute = (timestamp: number): number => Math.floor(timestamp / MINUTE_MS) * MINUTE_MS;

/**
 * Adds a `0` for each evaluated minute of a sparse count series that has no reading. A strategy
 * that reports breaches only writes a row for a minute over its threshold, so the series' own
 * history holds only its peaks and its median would read as the peak.
 *
 * A zero is added for each distinct evaluated minute, floored to the minute, strictly before
 * `before` (floored too), whose minute is not in `occupiedMinutes`. `occupiedMinutes` are the
 * `bucket_start` of every reading the series has, whatever its status, unit or value, floored to
 * the minute here, so a minute with a reading of any kind is never filled. The result is sorted by
 * `bucket_start`, oldest first.
 */
export const fillSparseHistory = ({
  samples,
  occupiedMinutes,
  evaluatedMinutes,
  before,
}: {
  samples: readonly BaselineSample[];
  occupiedMinutes: readonly number[];
  evaluatedMinutes: readonly number[];
  before: number;
}): FilledSample[] => {
  const occupied = new Set(occupiedMinutes.map(floorToMinute));
  const limit = floorToMinute(before);
  const zeros = new Set(
    evaluatedMinutes.map(floorToMinute).filter((minute) => minute < limit && !occupied.has(minute))
  );

  return [
    ...samples.map(({ bucket_start: bucketStart, value }) => ({
      bucket_start: bucketStart,
      value,
      filled: false,
    })),
    ...Array.from(zeros, (minute) => ({ bucket_start: minute, value: 0, filled: true })),
  ].sort((a, b) => a.bucket_start - b.bucket_start);
};
