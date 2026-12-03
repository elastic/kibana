/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';
import {
  NEW_UNIT_COME_UP_PERIOD_MS,
  STATS_COLUMN,
  UNIT_HEARTBEAT_DOWN_THRESHOLD_MS,
} from '../constants';
import { stringOrNull, type EsqlRow } from './esql_rows';

/** The newest heartbeat time from the row of the heartbeat query. Null when there is none. */
export const readHeartbeatLastSeen = (rows: EsqlRow[]): string | null =>
  stringOrNull(rows[0]?.[STATS_COLUMN.lastSeen]);

/**
 * The liveness of a unit, from its newest heartbeat in the lookback and when the unit was first
 * published. The first match wins:
 * 1. A heartbeat no older than the down threshold is `up`, even for a unit that cannot report.
 * 2. A unit that cannot report is `no_heartbeat`. It has no heartbeat to wait for.
 * 3. A new unit, first published within the come-up period, is `no_heartbeat`, as it may still be
 *    starting.
 * 4. Any heartbeat in the lookback is then `down`.
 * 5. Anything else is `no_heartbeat`.
 * A `firstPublishedAt` that is missing or not a date counts as an old one.
 */
export const toUnitLiveness = ({
  lastSeen,
  firstPublishedAt,
  canReport,
  now,
}: {
  lastSeen: string | null;
  firstPublishedAt: string | undefined;
  canReport: boolean;
  now: Date;
}): StreamsUnit.HealthResponse['liveness'] => {
  const nowMs = now.getTime();

  if (lastSeen !== null && nowMs - Date.parse(lastSeen) <= UNIT_HEARTBEAT_DOWN_THRESHOLD_MS) {
    return { state: 'up', last_seen: lastSeen };
  }

  if (!canReport) {
    return { state: 'no_heartbeat', last_seen: null };
  }

  // A missing or unparseable `firstPublishedAt` gives NaN, which is never less than the period.
  if (nowMs - Date.parse(firstPublishedAt ?? '') < NEW_UNIT_COME_UP_PERIOD_MS) {
    return { state: 'no_heartbeat', last_seen: lastSeen };
  }

  if (lastSeen !== null) {
    return { state: 'down', last_seen: lastSeen };
  }

  return { state: 'no_heartbeat', last_seen: null };
};
