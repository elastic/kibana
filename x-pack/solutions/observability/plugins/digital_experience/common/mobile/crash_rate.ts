/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import type { ESQLAstExpression } from '@elastic/esql/types';
import { CRASH_EVENTS } from '../otel_data';
import { SENT_LATE } from './crash_time';
import type { RESULT_COLUMNS } from './fields';
import { inValues } from './fields';
import { shareOf } from './series';

/** Whether a document is an on-time crash reported by EDOT Android or EDOT iOS. */
export const isCrashEvent = (): ESQLAstExpression =>
  esql.exp`${inValues('eventName', CRASH_EVENTS)} AND NOT COALESCE(${esql.exp(SENT_LATE)}, false)`;

export interface CrashRateSeriesRow {
  [RESULT_COLUMNS.bucket]: string;
  [RESULT_COLUMNS.sessions]?: number;
  [RESULT_COLUMNS.crashedSessions]?: number;
}

/** Share of sessions with a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without sessions. */
export const crashRateOf = (sessions: number, crashedSessions: number): number | null =>
  shareOf(sessions, crashedSessions);

/** Share without a crash, clamped to [0, 1] for `COUNT_DISTINCT` estimates; `null` without a denominator. */
export const crashFreeShareOf = (total: number, crashed: number): number | null => {
  const rate = crashRateOf(total, crashed);
  return rate === null ? null : 1 - rate;
};
