/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComparedValue } from '../types/applications';
import type { AppStartStats } from './app_starts';
import type { RESULT_COLUMNS } from './fields';

/** The period of equal length that ends where `[start, end)` starts. */
export const getPreviousPeriod = (
  startMs: number,
  endMs: number
): { start: number; end: number } => ({ start: startMs - (endMs - startMs), end: startMs });

/** `current` against `previous`; the delta is missing when either is. */
export const toComparedValue = (
  current: number | null,
  previous: number | null
): ComparedValue => ({
  value: current,
  previous,
  delta: current !== null && previous !== null ? current - previous : null,
});

/** The KPI row of the mobile session summaries. A column every row has null for is dropped, so any can be missing. */
export interface KpiRow extends AppStartStats {
  [RESULT_COLUMNS.docs]: number;
  [RESULT_COLUMNS.sessions]: number;
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.exceptions]: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
  [RESULT_COLUMNS.crashedUsers]?: number;
  [RESULT_COLUMNS.failedHttpRequests]?: number;
  [RESULT_COLUMNS.requestLatency]?: number;
}
