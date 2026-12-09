/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLSingleAstItem } from '@elastic/esql/types';
import type { ComparedValue } from '../types/applications';
import type { AppStartStats } from './app_starts';
import { crashedSessionsStat, crashedUsersStat } from './crash_rate';
import type { RESULT_COLUMNS } from './fields';
import { mobileColumn, nonEmpty, resultColumn, sessionsStat } from './fields';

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

const usersStat = () =>
  esql.exp`${resultColumn('users')} = COUNT_DISTINCT(${nonEmpty(mobileColumn('installationId'))})`;
const exceptionsStat = () =>
  esql.exp`${resultColumn('exceptions')} = COUNT(${mobileColumn('exceptionType')})`;

/** The KPIs as `STATS` fields: sessions, users, exceptions and crash counts; an unmapped field counts 0. */
export const kpiStats = (): ESQLSingleAstItem[] => [
  sessionsStat(),
  usersStat(),
  exceptionsStat(),
  crashedSessionsStat(),
  crashedUsersStat(),
];

/** The sessions, exceptions and crashed sessions of `kpiStats`, for bucketed rate charts. */
export const releaseSeriesStats = (): ESQLSingleAstItem[] => [
  sessionsStat(),
  exceptionsStat(),
  crashedSessionsStat(),
];

/** The KPI row of the mobile session summaries. A column every row has null for is dropped, so any can be missing. */
export interface KpiRow extends AppStartStats {
  [RESULT_COLUMNS.docs]: number;
  [RESULT_COLUMNS.sessions]: number;
  [RESULT_COLUMNS.users]: number;
  [RESULT_COLUMNS.exceptions]: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
  [RESULT_COLUMNS.crashedUsers]?: number;
}
