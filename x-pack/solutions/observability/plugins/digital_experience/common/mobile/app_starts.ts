/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RESULT_COLUMNS } from './fields';

/** The event EDOT Android and EDOT iOS write once a launch shows its first frame. */
export const APP_START_EVENT = 'elastic.app.start';

/** The `start.type` values the views read, in order; `hot` is reserved by the SDKs and left out. */
export const START_TYPE_LIST = ['cold', 'warm'] as const;
export type StartType = (typeof START_TYPE_LIST)[number];

/**
 * Starts above this are left out: a process started in the background (by a push, a background
 * fetch or iOS prewarm) draws its first frame only when the user opens the app, so its duration
 * says nothing about how fast the app starts, and a few of them would pull an average far up.
 */
export const MAX_APP_START_MS = 60_000;

const START_COLUMNS = {
  cold: { avg: 'coldStart', count: 'coldStarts' },
  warm: { avg: 'warmStart', count: 'warmStarts' },
} as const satisfies Record<StartType, Record<string, keyof typeof RESULT_COLUMNS>>;

/**
 * The average and count columns of the cold and warm starts. Optional: ES|QL drops a column that is
 * null in every row, and an average is null without starts.
 */
export interface AppStartStats {
  [RESULT_COLUMNS.coldStart]?: number | null;
  [RESULT_COLUMNS.coldStarts]?: number | null;
  [RESULT_COLUMNS.warmStart]?: number | null;
  [RESULT_COLUMNS.warmStarts]?: number | null;
}

export interface AppStartSeriesRow extends AppStartStats {
  [RESULT_COLUMNS.bucket]: string;
}

/** The average and count of `type` in a row of app start stats; the average is null without starts. */
export const toAppStart = (
  row: AppStartStats | undefined,
  type: StartType
): { avg: number | null; count: number } => {
  const { avg, count } = START_COLUMNS[type];
  const starts = row?.[RESULT_COLUMNS[count]] ?? 0;
  return { avg: starts > 0 ? (row?.[RESULT_COLUMNS[avg]] ?? null) : null, count: starts };
};
