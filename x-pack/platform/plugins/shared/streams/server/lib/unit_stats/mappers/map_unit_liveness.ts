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
  UNIT_HEARTBEAT_LOOKBACK_MS,
} from '../constants';
import { stringOrNull, type EsqlRow } from './esql_rows';

/** The newest heartbeat time from the row of the heartbeat query. Null when there is none. */
export const readHeartbeatLastSeen = (rows: EsqlRow[]): string | null =>
  stringOrNull(rows[0]?.[STATS_COLUMN.lastSeen]);

/**
 * The liveness of a unit, from its newest heartbeat in the lookback and when the unit was first
 * published. The first match wins:
 * 1. A heartbeat no older than the down threshold is `up`, with that heartbeat as `last_seen`. A
 *    new unit that has come up is `up` too, whatever the come-up period says.
 * 2. A unit first published within the come-up period is `no_heartbeat`, as it may still be
 *    starting, unless it already sent a heartbeat since it was first published: it has come up, so
 *    it skips to rule 3. Only a stale or missing heartbeat reaches this rule, as a fresh one is `up`
 *    above. `last_seen` is the time of that stale heartbeat, or null when there is none.
 * 3. Any heartbeat in the lookback is then `down`, with that heartbeat as `last_seen`.
 * 4. A unit first published within the lookback, with no heartbeat, is `down` with no `last_seen`:
 *    it never came up.
 * 5. Anything else is `no_heartbeat`, with no `last_seen`.
 *
 * A unit with no `firstPublishedAt` (not published yet, or stored before the attribute existed), or
 * with one that is not a date, counts as an old unit, so rules 2 and 4 do not apply. With no
 * heartbeat it is `no_heartbeat` by rule 5, and with a stale one it is `down` by rule 3.
 */
export const toUnitLiveness = ({
  lastSeen,
  firstPublishedAt,
  now,
}: {
  lastSeen: string | null;
  firstPublishedAt: string | undefined;
  now: Date;
}): StreamsUnit.HealthResponse['liveness'] => {
  const nowMs = now.getTime();
  // NaN when `firstPublishedAt` is missing or not a date, which is never less than a period.
  const publishedAgoMs = nowMs - Date.parse(firstPublishedAt ?? '');

  if (lastSeen !== null && nowMs - Date.parse(lastSeen) <= UNIT_HEARTBEAT_DOWN_THRESHOLD_MS) {
    return { state: 'up', last_seen: lastSeen };
  }

  // A heartbeat since the first publish means the unit already came up, so it is out of the period.
  const hasComeUp = lastSeen !== null && Date.parse(lastSeen) >= Date.parse(firstPublishedAt ?? '');

  if (publishedAgoMs < NEW_UNIT_COME_UP_PERIOD_MS && !hasComeUp) {
    return { state: 'no_heartbeat', last_seen: lastSeen };
  }

  if (lastSeen !== null) {
    return { state: 'down', last_seen: lastSeen };
  }

  if (publishedAgoMs < UNIT_HEARTBEAT_LOOKBACK_MS) {
    return { state: 'down', last_seen: null };
  }

  return { state: 'no_heartbeat', last_seen: null };
};
