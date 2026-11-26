/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const TIME_RANGE_DAYS = { '24h': 1, '7d': 7, '30d': 30 } as const;

export type TimeRange = keyof typeof TIME_RANGE_DAYS;

export const TIME_RANGE_OPTIONS = Object.keys(TIME_RANGE_DAYS) as readonly TimeRange[];

const HOUR_MS = 3_600_000;

/** The preset closest to a picked range: the tile and grid queries only know the three presets. */
export const toPresetRange = (from: string, to: string): TimeRange => {
  const hours = (Date.parse(to) - Date.parse(from)) / HOUR_MS;
  if (!(hours > 36)) return '24h';
  return hours <= 10 * 24 ? '7d' : '30d';
};

/** One date-math start shared by every grid and tile query, so they agree; ES|QL still pushes it down. */
export const buildLookback = (range: TimeRange): string => `NOW() - ${TIME_RANGE_DAYS[range]} days`;
