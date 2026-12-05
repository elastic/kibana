/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StarterChartId } from './starter_configs';

interface SamplePoint {
  timestamp: string;
  count: number;
}

export interface StarterSampleData {
  /** Bucketed rows, absent for charts that show a single value */
  points?: readonly SamplePoint[];
  /** Single value shown by charts without a time bucket */
  total?: number;
  interval: '1h' | '1d';
  /** moment format of the time column */
  timestampFormat: string;
  timestampLabel: string;
}

const COUNT_LABEL = 'Count of records';

const requestsOverTime: readonly SamplePoint[] = [
  { timestamp: '2026-11-02', count: 820 },
  { timestamp: '2026-11-03', count: 1230 },
  { timestamp: '2026-11-04', count: 1025 },
  { timestamp: '2026-11-05', count: 1640 },
  { timestamp: '2026-11-06', count: 1435 },
  { timestamp: '2026-11-07', count: 2050 },
  { timestamp: '2026-11-08', count: 1230 },
  { timestamp: '2026-11-09', count: 2460 },
  { timestamp: '2026-11-10', count: 1640 },
];

const requestsByDate: readonly SamplePoint[] = [
  { timestamp: '2026-11-10T12:00:00', count: 1284 },
  { timestamp: '2026-11-10T13:00:00', count: 967 },
  { timestamp: '2026-11-10T14:00:00', count: 1412 },
  { timestamp: '2026-11-10T15:00:00', count: 1108 },
];

const requestVolume: readonly SamplePoint[] = [
  { timestamp: '2026-11-10T12:00:00', count: 757 },
  { timestamp: '2026-11-10T13:00:00', count: 1059 },
  { timestamp: '2026-11-10T14:00:00', count: 908 },
  { timestamp: '2026-11-10T15:00:00', count: 1211 },
  { timestamp: '2026-11-10T16:00:00', count: 1135 },
  { timestamp: '2026-11-10T17:00:00', count: 1362 },
  { timestamp: '2026-11-10T18:00:00', count: 1211 },
  { timestamp: '2026-11-10T19:00:00', count: 984 },
  { timestamp: '2026-11-10T20:00:00', count: 1362 },
  { timestamp: '2026-11-10T21:00:00', count: 1513 },
  { timestamp: '2026-11-10T22:00:00', count: 1362 },
  { timestamp: '2026-11-10T23:00:00', count: 1210 },
];

/** Static data each starter chart is previewed with. */
export const STARTER_SAMPLE_DATA: Record<StarterChartId, StarterSampleData> = {
  line: {
    points: requestsOverTime,
    interval: '1d',
    timestampFormat: 'MMM D',
    timestampLabel: 'timestamp per day',
  },
  metric: {
    total: 14074,
    interval: '1h',
    timestampFormat: 'MMM D, HH:mm',
    timestampLabel: 'timestamp per hour',
  },
  table: {
    points: requestsByDate,
    interval: '1h',
    timestampFormat: 'MMM D, HH:mm',
    timestampLabel: 'timestamp per hour',
  },
  bar: {
    points: requestVolume,
    interval: '1h',
    timestampFormat: 'HH:mm',
    timestampLabel: 'timestamp per hour',
  },
};

export const SAMPLE_COUNT_LABEL = COUNT_LABEL;
