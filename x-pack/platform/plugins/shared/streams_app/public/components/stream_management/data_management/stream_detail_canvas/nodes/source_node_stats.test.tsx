/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  STATS_STATUS,
  type SourceStatsView,
} from '../../../../../services/unit_stats_client/types';
import {
  EMPTY_SOURCE_REQUESTS,
  EMPTY_SOURCE_STATS,
} from '../../../../../services/unit_stats_client/map_stats_response';
import { STATS_BATCH_DEBOUNCE_MS } from '../../../../unit_stats/state_management/constants';
import type { StatsEntry } from '../../../../unit_stats/state_management/types';
import {
  LIVENESS_STATE,
  type UnitHealth,
} from '../../../../unit_stats/unit_health/unit_health_stream';
import { COMPONENT_WITH_ACTIVITY_KIND } from '../activity/component_with_activity_kind';
import { SourceNodeStats } from './source_node_stats';

const mockUseSourceStats = jest.fn();
const mockUseUnitHealth = jest.fn();
const mockUseIsAwaitingActivity = jest.fn();

jest.mock('../../../../unit_stats/state_management/use_stats_manager', () => ({
  useSourceStats: (id: string | undefined) => mockUseSourceStats(id),
}));

jest.mock('../../../../unit_stats/unit_health/unit_health_provider', () => ({
  useUnitHealth: () => mockUseUnitHealth(),
}));

jest.mock('../activity/use_is_awaiting_activity', () => ({
  useIsAwaitingActivity: (kind: string, key: string) => mockUseIsAwaitingActivity(kind, key),
}));

const statsWithRate = (acceptedRate: number | null): SourceStatsView => ({
  ...EMPTY_SOURCE_STATS,
  acceptedRate,
});

const refused = { rate: 0.5, unit: '{request}', percentage: 100 };
const REFUSING: SourceStatsView['requests'] = {
  rate: 0.5,
  failed: {
    ...EMPTY_SOURCE_REQUESTS.failed,
    total: refused,
    authentication: refused,
    breakdown: [{ statusCode: 401, ...refused }],
  },
};
const THROTTLED: SourceStatsView['requests'] = {
  rate: 0.5,
  failed: {
    ...EMPTY_SOURCE_REQUESTS.failed,
    total: refused,
    throttled: refused,
    breakdown: [{ statusCode: 429, ...refused }],
  },
};
const PARTIAL_ERROR = { code: 'error', reason: 'The source requests query failed.' };

interface Options {
  health?: UnitHealth;
  isAwaitingActivity?: boolean;
}

const renderFooter = (
  entry: StatsEntry<SourceStatsView> | undefined,
  { health = LIVENESS_STATE.up, isAwaitingActivity = false }: Options = {}
) => {
  mockUseSourceStats.mockReturnValue(entry);
  mockUseUnitHealth.mockReturnValue(health);
  mockUseIsAwaitingActivity.mockReturnValue(isAwaitingActivity);
  return render(<SourceNodeStats sourceId="otlp-input" />);
};

const text = (testId: string) => screen.getByTestId(testId).textContent;
const isShown = (testId: string) => screen.queryByTestId(testId) !== null;

beforeEach(() => {
  mockUseSourceStats.mockReset();
  mockUseUnitHealth.mockReset();
  mockUseIsAwaitingActivity.mockReset();
});

describe('SourceNodeStats', () => {
  it('reads the stats of its source, and asks whether the source is new', () => {
    renderFooter(undefined);

    expect(mockUseSourceStats).toHaveBeenCalledWith('otlp-input');
    expect(mockUseIsAwaitingActivity).toHaveBeenCalledWith(
      COMPONENT_WITH_ACTIVITY_KIND.source,
      'otlp-input'
    );
  });

  describe('running: a source that accepts items', () => {
    it('shows the rate, and no status', () => {
      renderFooter({ status: STATS_STATUS.ready, stats: statsWithRate(3700) });

      expect(text('streamsCanvasSourceRate')).toBe('3.7k/s');
      expect(isShown('streamsCanvasSourceStatus')).toBe(false);
      expect(isShown('streamsCanvasSourceStale')).toBe(false);
    });

    it('keeps the rate while a refresh has failed, and marks the value as stale', () => {
      renderFooter({ status: STATS_STATUS.stale, stats: statsWithRate(3700) });

      expect(text('streamsCanvasSourceRate')).toBe('3.7k/s');
      expect(isShown('streamsCanvasSourceStale')).toBe(true);
    });
  });

  describe('no data: a source that has not accepted items', () => {
    it.each<[string, StatsEntry<SourceStatsView>]>([
      ['a result with no data', { status: STATS_STATUS.noData, stats: statsWithRate(null) }],
      ['an accepted rate of exactly 0', { status: STATS_STATUS.ready, stats: statsWithRate(0) }],
      ['no accepted rate', { status: STATS_STATUS.ready, stats: statsWithRate(null) }],
    ])('shows 0/s, and no status, for %s', (_description, entry) => {
      renderFooter(entry);

      expect(text('streamsCanvasSourceRate')).toBe('0/s');
      expect(isShown('streamsCanvasSourceStatus')).toBe(false);
    });

    it('shows Waiting for data, and no rate, for a source that is new', () => {
      renderFooter(
        { status: STATS_STATUS.noData, stats: statsWithRate(null) },
        { isAwaitingActivity: true }
      );

      expect(text('streamsCanvasSourceStatus')).toBe('Waiting for data');
      expect(isShown('streamsCanvasSourceRate')).toBe(false);
    });

    it('shows the rate of a source that is new once it has data', () => {
      renderFooter(
        { status: STATS_STATUS.ready, stats: statsWithRate(3700) },
        { isAwaitingActivity: true }
      );

      expect(text('streamsCanvasSourceRate')).toBe('3.7k/s');
      expect(isShown('streamsCanvasSourceStatus')).toBe(false);
    });
  });

  describe('a source whose requests fail', () => {
    it.each<[string, number | null]>([
      ['an accepted rate of exactly 0', 0],
      ['no accepted rate', null],
    ])('shows 0/s and the auth failures badge, and not Waiting, for %s', (_description, rate) => {
      renderFooter(
        { status: STATS_STATUS.ready, stats: { acceptedRate: rate, requests: REFUSING } },
        { isAwaitingActivity: true }
      );

      expect(text('streamsCanvasSourceRate')).toBe('0/s');
      expect(text('streamsCanvasSourceFailures')).toBe('100% Auth failures');
      expect(isShown('streamsCanvasSourceStatus')).toBe(false);
    });

    it('shows the badge next to the rate of a source that also accepts items', () => {
      renderFooter({
        status: STATS_STATUS.ready,
        stats: { acceptedRate: 3700, requests: REFUSING },
      });

      expect(text('streamsCanvasSourceRate')).toBe('3.7k/s');
      expect(text('streamsCanvasSourceFailures')).toBe('100% Auth failures');
    });

    it('does not count throttled requests: it shows 0/s with no badge', () => {
      renderFooter({
        status: STATS_STATUS.ready,
        stats: { acceptedRate: 0, requests: THROTTLED },
      });

      expect(text('streamsCanvasSourceRate')).toBe('0/s');
      expect(isShown('streamsCanvasSourceFailures')).toBe(false);
    });

    it('shows Waiting for a new source whose requests are only throttled', () => {
      renderFooter(
        { status: STATS_STATUS.ready, stats: { acceptedRate: 0, requests: THROTTLED } },
        { isAwaitingActivity: true }
      );

      expect(text('streamsCanvasSourceStatus')).toBe('Waiting for data');
      expect(isShown('streamsCanvasSourceFailures')).toBe(false);
    });
  });

  describe('stats that loaded in part', () => {
    it('keeps the rate, and adds a partial icon', () => {
      renderFooter({
        status: STATS_STATUS.ready,
        stats: statsWithRate(3700),
        error: PARTIAL_ERROR,
      });

      expect(text('streamsCanvasSourceRate')).toBe('3.7k/s');
      expect(isShown('streamsCanvasSourcePartial')).toBe(true);
    });

    it('shows the badge and 0/s for a source that rejects, with the partial icon', () => {
      renderFooter({
        status: STATS_STATUS.ready,
        stats: { acceptedRate: 0, requests: REFUSING },
        error: PARTIAL_ERROR,
      });

      expect(text('streamsCanvasSourceRate')).toBe('0/s');
      expect(isShown('streamsCanvasSourceFailures')).toBe(true);
      expect(isShown('streamsCanvasSourcePartial')).toBe(true);
    });

    it('shows 0/s with the partial icon when the accepted rate read as zero', () => {
      renderFooter({ status: STATS_STATUS.ready, stats: statsWithRate(0), error: PARTIAL_ERROR });

      expect(text('streamsCanvasSourceRate')).toBe('0/s');
      expect(isShown('streamsCanvasSourcePartial')).toBe(true);
    });

    it('shows Something went wrong when the accepted rate is missing', () => {
      renderFooter({
        status: STATS_STATUS.ready,
        stats: statsWithRate(null),
        error: PARTIAL_ERROR,
      });

      expect(isShown('streamsCanvasSourceRate')).toBe(false);
      expect(text('streamsCanvasSourceStatus')).toBe('Something went wrong.');
    });
  });

  describe('loading: nothing is known yet', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each<[string, StatsEntry<SourceStatsView> | undefined]>([
      ['no entry yet', undefined],
      ['a request in flight', { status: STATS_STATUS.loading }],
    ])(
      'keeps its row, and shows Waiting for data only after the delay, for %s',
      (_description, entry) => {
        renderFooter(entry);

        expect(isShown('streamsCanvasSourceStats')).toBe(true);
        expect(isShown('streamsCanvasSourceStatus')).toBe(false);
        expect(isShown('streamsCanvasSourceRate')).toBe(false);

        act(() => {
          jest.advanceTimersByTime(STATS_BATCH_DEBOUNCE_MS);
        });

        expect(text('streamsCanvasSourceStatus')).toBe('Waiting for data');
        expect(isShown('streamsCanvasSourceRate')).toBe(false);
      }
    );
  });

  describe('something went wrong: the stats could not be loaded', () => {
    const FAILED: StatsEntry<SourceStatsView> = {
      status: STATS_STATUS.error,
      error: { code: 'unavailable', reason: 'Elasticsearch is unavailable' },
    };

    it('shows Something went wrong in place of the rate', () => {
      renderFooter(FAILED);

      expect(text('streamsCanvasSourceStatus')).toBe('Something went wrong.');
      expect(isShown('streamsCanvasSourceRate')).toBe(false);
    });

    it('explains why, with the code, in a tooltip', async () => {
      renderFooter(FAILED);

      fireEvent.mouseOver(screen.getByTestId('streamsCanvasSourceStatus'));

      expect(await screen.findByText('Elasticsearch is unavailable (unavailable)')).toBeTruthy();
    });
  });

  describe('the health of the unit does not change the stats of a source', () => {
    it('shows the rate of a source with data when the unit is down, with a warning icon', () => {
      renderFooter(
        { status: STATS_STATUS.ready, stats: statsWithRate(3700) },
        { health: LIVENESS_STATE.down }
      );

      expect(text('streamsCanvasSourceRate')).toBe('3.7k/s');
      expect(isShown('streamsCanvasSourceStatus')).toBe(false);
      expect(isShown('streamsCanvasSourceUnitDown')).toBe(true);
    });

    it('explains the warning icon', async () => {
      renderFooter(
        { status: STATS_STATUS.ready, stats: statsWithRate(3700) },
        { health: LIVENESS_STATE.down }
      );

      fireEvent.mouseOver(screen.getByTestId('streamsCanvasSourceUnitDown'));

      expect(await screen.findByText('Data is being received but not processed')).toBeTruthy();
    });

    it('shows 0/s for a source with no data when the unit is down, with no warning icon', () => {
      renderFooter(
        { status: STATS_STATUS.noData, stats: statsWithRate(null) },
        { health: LIVENESS_STATE.down }
      );

      expect(text('streamsCanvasSourceRate')).toBe('0/s');
      expect(isShown('streamsCanvasSourceStatus')).toBe(false);
      expect(isShown('streamsCanvasSourceUnitDown')).toBe(false);
    });

    it('shows no warning icon for a source with data when the unit is up', () => {
      renderFooter({ status: STATS_STATUS.ready, stats: statsWithRate(3700) });

      expect(isShown('streamsCanvasSourceUnitDown')).toBe(false);
    });
  });
});
