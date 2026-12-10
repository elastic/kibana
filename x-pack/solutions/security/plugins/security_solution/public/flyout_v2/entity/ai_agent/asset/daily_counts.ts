/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionKind } from '../../../../../common/entity_analytics/ai_security/sessions/session_summary';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';

export interface DayCount {
  /** The day in the viewer's time zone, as `YYYY-MM-DD`. */
  readonly day: string;
  /** Sessions that started this day and have an alert or a policy finding. */
  readonly withEvidence: number;
  readonly withoutEvidence: number;
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** The day a time falls on in the viewer's time zone. */
export const getDayKey = (time: string | number | Date): string => {
  const date = new Date(time);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

/**
 * One count per day, for `days` days ending on the day of `now`, oldest first. A session counts once, on the
 * day it started, in the part of the bar for sessions with an alert or a finding or the part for those without.
 * A day with no session is a zero, and a session outside the window is not counted.
 */
export const getDailyCounts = (
  sessions: readonly SessionRecord[],
  hasEvidence: (session: SessionRecord) => boolean,
  days: number,
  now: Date | number = Date.now()
): DayCount[] => {
  const today = new Date(now);
  const counts = new Map<string, { withEvidence: number; withoutEvidence: number }>();
  for (let back = days - 1; back >= 0; back--) {
    counts.set(getDayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - back)), {
      withEvidence: 0,
      withoutEvidence: 0,
    });
  }
  for (const session of sessions) {
    const count = counts.get(getDayKey(session.start));
    if (count) count[hasEvidence(session) ? 'withEvidence' : 'withoutEvidence']++;
  }
  return [...counts.entries()].map(([day, count]) => ({ day, ...count }));
};

/** The kind of every session when they share one, else undefined: the unit the chart can name. */
export const getSharedKind = (sessions: readonly SessionRecord[]): SessionKind | undefined => {
  const kinds = new Set(sessions.map(({ kind }) => kind));
  return kinds.size === 1 ? [...kinds][0] : undefined;
};
