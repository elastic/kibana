/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  NEW_UNIT_COME_UP_PERIOD_MS,
  STATS_COLUMN,
  UNIT_HEARTBEAT_DOWN_THRESHOLD_MS,
  UNIT_HEARTBEAT_LOOKBACK_MS,
} from '../constants';
import { readHeartbeatLastSeen, toUnitLiveness } from './map_unit_liveness';

const now = new Date('2026-11-25T12:00:00.000Z');

const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

const MINUTE_MS = 60 * 1000;
const STALE_MS = UNIT_HEARTBEAT_DOWN_THRESHOLD_MS * 10;
const OLD_MS = UNIT_HEARTBEAT_LOOKBACK_MS * 2;

describe('readHeartbeatLastSeen', () => {
  it('is null when the query returned no row', () => {
    expect(readHeartbeatLastSeen([])).toBeNull();
  });

  it('is null when the row has no last seen, as with no match in the lookback', () => {
    expect(readHeartbeatLastSeen([{ [STATS_COLUMN.lastSeen]: null }])).toBeNull();
  });

  it('is the last seen time of the row', () => {
    const lastSeen = ago(30_000);

    expect(readHeartbeatLastSeen([{ [STATS_COLUMN.lastSeen]: lastSeen }])).toBe(lastSeen);
  });
});

describe('toUnitLiveness', () => {
  /** An old unit with no heartbeat, unless the input says otherwise. */
  const liveness = (input: { lastSeen?: string | null; firstPublishedAt?: string | undefined }) =>
    toUnitLiveness({
      lastSeen: null,
      firstPublishedAt: ago(OLD_MS),
      now,
      ...input,
    });

  describe('up', () => {
    it('is up, with its heartbeat time, for a recent heartbeat', () => {
      const lastSeen = ago(30_000);

      expect(liveness({ lastSeen })).toEqual({ state: 'up', last_seen: lastSeen });
    });

    it('is up at exactly the down threshold, and not past it', () => {
      expect(liveness({ lastSeen: ago(UNIT_HEARTBEAT_DOWN_THRESHOLD_MS) }).state).toBe('up');
      expect(liveness({ lastSeen: ago(UNIT_HEARTBEAT_DOWN_THRESHOLD_MS + 1) }).state).not.toBe(
        'up'
      );
    });

    it('is up whatever the first publish time says', () => {
      const lastSeen = ago(30_000);

      expect(liveness({ lastSeen, firstPublishedAt: ago(1_000) }).state).toBe('up');
      expect(liveness({ lastSeen, firstPublishedAt: ago(OLD_MS) }).state).toBe('up');
      expect(liveness({ lastSeen, firstPublishedAt: undefined }).state).toBe('up');
    });
  });

  describe('the come-up period', () => {
    it('is no heartbeat for a unit first published within the period, with no heartbeat', () => {
      expect(liveness({ firstPublishedAt: ago(1_000) })).toEqual({
        state: 'no_heartbeat',
        last_seen: null,
      });
    });

    it('is no heartbeat, with the stale heartbeat time, for a stale unit first published just now', () => {
      const lastSeen = ago(STALE_MS);

      expect(liveness({ lastSeen, firstPublishedAt: ago(1_000) })).toEqual({
        state: 'no_heartbeat',
        last_seen: lastSeen,
      });
    });

    it('is down, with the heartbeat time, for a stale heartbeat sent since the first publish', () => {
      const lastSeen = ago(3 * MINUTE_MS);

      expect(liveness({ lastSeen, firstPublishedAt: ago(8 * MINUTE_MS) })).toEqual({
        state: 'down',
        last_seen: lastSeen,
      });
    });

    it('is no heartbeat for a stale heartbeat from before the first publish', () => {
      const lastSeen = ago(8 * MINUTE_MS);

      expect(liveness({ lastSeen, firstPublishedAt: ago(5 * MINUTE_MS) })).toEqual({
        state: 'no_heartbeat',
        last_seen: lastSeen,
      });
    });

    it('ends at the come-up period, and not before', () => {
      const lastSeen = ago(STALE_MS);

      expect(
        liveness({ lastSeen, firstPublishedAt: ago(NEW_UNIT_COME_UP_PERIOD_MS - 1) }).state
      ).toBe('no_heartbeat');
      expect(liveness({ lastSeen, firstPublishedAt: ago(NEW_UNIT_COME_UP_PERIOD_MS) }).state).toBe(
        'down'
      );
    });

    it('gives a stale new unit no heartbeat until the period ends, then down', () => {
      const lastSeen = ago(STALE_MS);
      const publishedAt = new Date(now.getTime() - 1_000);
      const at = (elapsedMs: number) =>
        toUnitLiveness({
          lastSeen,
          firstPublishedAt: publishedAt.toISOString(),
          now: new Date(now.getTime() + elapsedMs),
        });

      expect(at(0).state).toBe('no_heartbeat');
      expect(at(NEW_UNIT_COME_UP_PERIOD_MS - 1_001).state).toBe('no_heartbeat');
      expect(at(NEW_UNIT_COME_UP_PERIOD_MS - 1_000)).toEqual({
        state: 'down',
        last_seen: lastSeen,
      });
    });
  });

  describe('down, with a heartbeat', () => {
    it('is down, with its heartbeat time, for a stale heartbeat on an old unit', () => {
      const lastSeen = ago(STALE_MS);

      expect(liveness({ lastSeen })).toEqual({ state: 'down', last_seen: lastSeen });
    });

    it('is down when the first publish time is missing or not a date', () => {
      const lastSeen = ago(STALE_MS);
      const expected = { state: 'down', last_seen: lastSeen };

      expect(liveness({ lastSeen, firstPublishedAt: undefined })).toEqual(expected);
      expect(liveness({ lastSeen, firstPublishedAt: 'not a date' })).toEqual(expected);
    });
  });

  describe('down, with no heartbeat: a unit that never came up', () => {
    const neverCameUp = { state: 'down', last_seen: null };

    it('is down once the come-up period has ended', () => {
      expect(liveness({ firstPublishedAt: ago(11 * MINUTE_MS) })).toEqual(neverCameUp);
    });

    it('starts at the come-up period, and not before', () => {
      expect(liveness({ firstPublishedAt: ago(NEW_UNIT_COME_UP_PERIOD_MS) })).toEqual(neverCameUp);
      expect(liveness({ firstPublishedAt: ago(NEW_UNIT_COME_UP_PERIOD_MS - 1) }).state).toBe(
        'no_heartbeat'
      );
    });

    it('lasts until just under the lookback', () => {
      expect(liveness({ firstPublishedAt: ago(UNIT_HEARTBEAT_LOOKBACK_MS - 1) })).toEqual(
        neverCameUp
      );
    });
  });

  describe('no heartbeat', () => {
    const noHeartbeat = { state: 'no_heartbeat', last_seen: null };

    it('is no heartbeat for a unit first published a lookback ago or more, with no heartbeat', () => {
      expect(liveness({ firstPublishedAt: ago(UNIT_HEARTBEAT_LOOKBACK_MS) })).toEqual(noHeartbeat);
      expect(liveness({ firstPublishedAt: ago(OLD_MS) })).toEqual(noHeartbeat);
    });

    it('is no heartbeat when the first publish time is missing or not a date', () => {
      expect(liveness({ firstPublishedAt: undefined })).toEqual(noHeartbeat);
      expect(liveness({ firstPublishedAt: 'not a date' })).toEqual(noHeartbeat);
    });
  });
});
