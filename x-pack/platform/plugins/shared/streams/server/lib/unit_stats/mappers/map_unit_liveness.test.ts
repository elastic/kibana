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
} from '../constants';
import { readHeartbeatLastSeen, toUnitLiveness } from './map_unit_liveness';

const now = new Date('2026-11-25T12:00:00.000Z');

const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();

const STALE_MS = UNIT_HEARTBEAT_DOWN_THRESHOLD_MS * 10;
const OLD_MS = NEW_UNIT_COME_UP_PERIOD_MS * 100;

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
  const liveness = (input: {
    lastSeen?: string | null;
    firstPublishedAt?: string | undefined;
    canReport?: boolean;
  }) =>
    toUnitLiveness({
      lastSeen: null,
      firstPublishedAt: ago(OLD_MS),
      canReport: true,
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

    it('is up whatever the creation time says', () => {
      const lastSeen = ago(30_000);

      expect(liveness({ lastSeen, firstPublishedAt: ago(1_000) }).state).toBe('up');
      expect(liveness({ lastSeen, firstPublishedAt: ago(OLD_MS) }).state).toBe('up');
      expect(liveness({ lastSeen, firstPublishedAt: undefined }).state).toBe('up');
    });

    it('is up for a unit that cannot report but sends a heartbeat', () => {
      const lastSeen = ago(30_000);

      expect(liveness({ lastSeen, canReport: false })).toEqual({
        state: 'up',
        last_seen: lastSeen,
      });
    });
  });

  describe('a unit that cannot report', () => {
    it('is no heartbeat with no last seen, with or without an old heartbeat', () => {
      const expected = { state: 'no_heartbeat', last_seen: null };

      expect(liveness({ canReport: false })).toEqual(expected);
      expect(liveness({ canReport: false, lastSeen: ago(STALE_MS) })).toEqual(expected);
    });

    it('is no heartbeat however old or recent the creation time is', () => {
      const expected = { state: 'no_heartbeat', last_seen: null };

      expect(liveness({ canReport: false, firstPublishedAt: ago(1_000) })).toEqual(expected);
      expect(liveness({ canReport: false, firstPublishedAt: ago(OLD_MS) })).toEqual(expected);
    });
  });

  describe('the come-up period', () => {
    it('is no heartbeat for a unit first published within the period, with no heartbeat', () => {
      expect(liveness({ firstPublishedAt: ago(1_000) })).toEqual({
        state: 'no_heartbeat',
        last_seen: null,
      });
    });

    it('is no heartbeat, keeping the old heartbeat time, for a stale unit first published just now', () => {
      const lastSeen = ago(STALE_MS);

      expect(liveness({ lastSeen, firstPublishedAt: ago(1_000) })).toEqual({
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
          canReport: true,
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

  describe('down', () => {
    it('is down, with its heartbeat time, for an old heartbeat and an old unit', () => {
      const lastSeen = ago(STALE_MS);

      expect(liveness({ lastSeen })).toEqual({ state: 'down', last_seen: lastSeen });
    });

    it('is down when the creation time is missing or not a date', () => {
      const lastSeen = ago(STALE_MS);
      const expected = { state: 'down', last_seen: lastSeen };

      expect(liveness({ lastSeen, firstPublishedAt: undefined })).toEqual(expected);
      expect(liveness({ lastSeen, firstPublishedAt: 'not a date' })).toEqual(expected);
    });
  });

  describe('no heartbeat', () => {
    it('is no heartbeat for an old unit that never reported in the lookback', () => {
      expect(liveness({})).toEqual({ state: 'no_heartbeat', last_seen: null });
    });

    it('is no heartbeat when the creation time is missing or not a date', () => {
      const expected = { state: 'no_heartbeat', last_seen: null };

      expect(liveness({ firstPublishedAt: undefined })).toEqual(expected);
      expect(liveness({ firstPublishedAt: 'not a date' })).toEqual(expected);
    });
  });
});
