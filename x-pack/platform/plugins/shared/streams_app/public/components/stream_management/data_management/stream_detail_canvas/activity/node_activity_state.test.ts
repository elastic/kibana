/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  SLOT_STATS_STATUS,
  type SlotStats,
} from '../../../../unit_stats/state_management/get_slot_stats';
import type { StatsEntry } from '../../../../unit_stats/state_management/types';
import { STATS_REQUEST_FAILED_ERROR_CODE } from '../../../../../services/unit_stats_client/map_stats_response';
import { STATS_STATUS } from '../../../../../services/unit_stats_client/types';
import {
  NODE_ACTIVITY_DATA,
  NODE_ACTIVITY_LOADING,
  NODE_ACTIVITY_NONE,
  NODE_ACTIVITY_REJECTING,
  NODE_ACTIVITY_STATE,
  readEntryActivity,
  readSlotActivity,
  type EntryReading,
  type NodeActivityState,
} from './node_activity_state';

const readStats = (stats: EntryReading): EntryReading => stats;

const entry = (
  status: StatsEntry<EntryReading>['status'],
  rate: number | null,
  isRejecting?: boolean
): StatsEntry<EntryReading> => ({ status, stats: { rate, isRejecting } });

describe('readEntryActivity', () => {
  describe('stats not in yet', () => {
    it.each<{ name: string; entry: StatsEntry<EntryReading> | undefined }>([
      { name: 'no entry', entry: undefined },
      { name: 'a loading entry', entry: { status: STATS_STATUS.loading } },
    ])('is loading for $name', ({ entry: value }) => {
      expect(readEntryActivity(value, readStats)).toEqual(NODE_ACTIVITY_LOADING);
    });
  });

  describe('a result with values', () => {
    it.each<{ name: string; entry: StatsEntry<EntryReading>; expected: NodeActivityState }>([
      {
        name: 'ready, rate above zero',
        entry: entry(STATS_STATUS.ready, 5),
        expected: NODE_ACTIVITY_DATA,
      },
      {
        name: 'ready, rate of zero',
        entry: entry(STATS_STATUS.ready, 0),
        expected: NODE_ACTIVITY_NONE,
      },
      {
        name: 'ready, no rate',
        entry: entry(STATS_STATUS.ready, null),
        expected: NODE_ACTIVITY_NONE,
      },
      {
        name: 'stale, rate above zero, from the last values',
        entry: entry(STATS_STATUS.stale, 5),
        expected: NODE_ACTIVITY_DATA,
      },
      {
        name: 'stale, rate of zero',
        entry: entry(STATS_STATUS.stale, 0),
        expected: NODE_ACTIVITY_NONE,
      },
      {
        name: 'stale, no rate',
        entry: entry(STATS_STATUS.stale, null),
        expected: NODE_ACTIVITY_NONE,
      },
      {
        name: 'no data',
        entry: { status: STATS_STATUS.noData, stats: { rate: null } },
        expected: NODE_ACTIVITY_NONE,
      },
      {
        name: 'ready, rate of zero, with requests failing',
        entry: entry(STATS_STATUS.ready, 0, true),
        expected: NODE_ACTIVITY_REJECTING,
      },
      {
        name: 'ready, no rate, with requests failing',
        entry: entry(STATS_STATUS.ready, null, true),
        expected: NODE_ACTIVITY_REJECTING,
      },
      {
        name: 'stale, rate of zero, with requests failing',
        entry: entry(STATS_STATUS.stale, 0, true),
        expected: NODE_ACTIVITY_REJECTING,
      },
      {
        name: 'ready, rate above zero, with requests failing',
        entry: entry(STATS_STATUS.ready, 5, true),
        expected: NODE_ACTIVITY_DATA,
      },
      {
        name: 'ready, rate of zero, with no requests failing',
        entry: entry(STATS_STATUS.ready, 0, false),
        expected: NODE_ACTIVITY_NONE,
      },
    ])('is $expected.state for $name', ({ entry: value, expected }) => {
      expect(readEntryActivity(value, readStats)).toEqual(expected);
    });

    it('is none for a result that has no stats', () => {
      expect(readEntryActivity({ status: STATS_STATUS.ready }, readStats)).toEqual(
        NODE_ACTIVITY_NONE
      );
    });
  });

  describe('a failed result', () => {
    it('is an error with the code and the reason of the entry', () => {
      expect(
        readEntryActivity(
          {
            status: STATS_STATUS.error,
            error: { code: 'forbidden', reason: 'Missing read privilege' },
          },
          readStats
        )
      ).toEqual({
        state: NODE_ACTIVITY_STATE.error,
        code: 'forbidden',
        reason: 'Missing read privilege',
      });
    });

    it('is an error with the request failed code when the entry has no error', () => {
      expect(readEntryActivity({ status: STATS_STATUS.error }, readStats)).toEqual({
        state: NODE_ACTIVITY_STATE.error,
        code: STATS_REQUEST_FAILED_ERROR_CODE,
        reason: '',
      });
    });
  });
});

describe('readSlotActivity', () => {
  const slot = (status: SlotStats['status'], eventsRate: number | null): SlotStats =>
    status === SLOT_STATS_STATUS.error
      ? {
          status,
          errorCode: 'unavailable',
          errorReason: 'Elasticsearch is unavailable',
          eventsRate: null,
          durationAverage: null,
        }
      : { status, eventsRate, durationAverage: null };

  it('has no activity for a slot with no saved processors, whatever the stats say', () => {
    for (const status of Object.values(SLOT_STATS_STATUS)) {
      expect(readSlotActivity(slot(status, 5), false)).toBeNull();
    }
  });

  it.each<{ name: string; slot: SlotStats; expected: NodeActivityState }>([
    {
      name: 'unknown',
      slot: slot(SLOT_STATS_STATUS.unknown, null),
      expected: NODE_ACTIVITY_LOADING,
    },
    {
      name: 'ready, rate above zero',
      slot: slot(SLOT_STATS_STATUS.ready, 5),
      expected: NODE_ACTIVITY_DATA,
    },
    {
      name: 'ready, rate of zero',
      slot: slot(SLOT_STATS_STATUS.ready, 0),
      expected: NODE_ACTIVITY_NONE,
    },
    {
      name: 'ready, no rate',
      slot: slot(SLOT_STATS_STATUS.ready, null),
      expected: NODE_ACTIVITY_NONE,
    },
    {
      name: 'stale, rate above zero',
      slot: slot(SLOT_STATS_STATUS.stale, 5),
      expected: NODE_ACTIVITY_DATA,
    },
    {
      name: 'stale, no rate',
      slot: slot(SLOT_STATS_STATUS.stale, null),
      expected: NODE_ACTIVITY_NONE,
    },
    {
      name: 'error, with its code and reason',
      slot: slot(SLOT_STATS_STATUS.error, null),
      expected: {
        state: NODE_ACTIVITY_STATE.error,
        code: 'unavailable',
        reason: 'Elasticsearch is unavailable',
      },
    },
  ])('is $expected.state for a slot with processors that is $name', ({ slot: value, expected }) => {
    expect(readSlotActivity(value, true)).toEqual(expected);
  });
});
