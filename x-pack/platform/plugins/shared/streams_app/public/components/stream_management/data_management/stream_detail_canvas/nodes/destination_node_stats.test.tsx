/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { EMPTY_DESTINATION_FAILED } from '../../../../../services/unit_stats_client/map_stats_response';
import {
  STATS_STATUS,
  type DestinationFailedView,
  type DestinationStatsView,
} from '../../../../../services/unit_stats_client/types';
import { STATS_BATCH_DEBOUNCE_MS } from '../../../../unit_stats/state_management/constants';
import type { StatsEntry } from '../../../../unit_stats/state_management/types';
import {
  HEALTH_REQUEST_STATE,
  LIVENESS_STATE,
  type UnitHealth,
} from '../../../../unit_stats/unit_health/unit_health_stream';
import { NEW_COMPONENT_KIND } from '../activity/use_is_new_component';
import { DestinationNodeStats } from './destination_node_stats';

// The sparklines are charts, which need the services of the page, and have tests of their own.
jest.mock('../../../../streams_layout/destinations/failure_sparkline', () => ({
  FailureSparkline: () => null,
}));
// What the popover fetches when it opens needs the services of the page, and has tests of its own.
jest.mock('../../../../unit_stats/use_destination_popover_failures', () => ({
  useDestinationPopoverFailures: () => undefined,
}));

const mockUseDestinationStats = jest.fn();
const mockUseUnitHealth = jest.fn();
const mockUseIsNewComponent = jest.fn();

jest.mock('../../../../unit_stats/state_management/use_stats_manager', () => ({
  useDestinationStats: (id: string | undefined) => mockUseDestinationStats(id),
}));

jest.mock('../../../../unit_stats/unit_health/unit_health_provider', () => ({
  useUnitHealth: () => mockUseUnitHealth(),
}));

jest.mock('../activity/use_is_new_component', () => ({
  ...jest.requireActual('../activity/use_is_new_component'),
  useIsNewComponent: (kind: string, key: string) => mockUseIsNewComponent(kind, key),
}));

const statsWith = ({
  eventsRate = null,
  latencyAverage = null,
}: Partial<Pick<DestinationStatsView, 'eventsRate' | 'latencyAverage'>>): DestinationStatsView => ({
  eventsRate,
  eventsTotal: null,
  failed: EMPTY_DESTINATION_FAILED,
  latencyAverage,
  series: { bucketMs: 300000, points: [] },
});

const statsWithRate = (eventsRate: number | null): DestinationStatsView =>
  statsWith({ eventsRate });

interface Options {
  hasSavedSource?: boolean;
  health?: UnitHealth;
  isNew?: boolean;
}

const renderFooter = (
  entry: StatsEntry<DestinationStatsView> | undefined,
  { hasSavedSource = true, health = LIVENESS_STATE.up, isNew = false }: Options = {}
) => {
  mockUseDestinationStats.mockReturnValue(entry);
  mockUseUnitHealth.mockReturnValue(health);
  mockUseIsNewComponent.mockReturnValue(isNew);
  return render(<DestinationNodeStats destinationId="es-prod" hasSavedSource={hasSavedSource} />);
};

const text = (testId: string) => screen.getByTestId(testId).textContent;
const isShown = (testId: string) => screen.queryByTestId(testId) !== null;

beforeEach(() => {
  mockUseDestinationStats.mockReset();
  mockUseUnitHealth.mockReset();
  mockUseIsNewComponent.mockReset();
});

describe('DestinationNodeStats', () => {
  it('reads the stats of its destination, and asks whether it is new', () => {
    renderFooter(undefined);

    expect(mockUseDestinationStats).toHaveBeenCalledWith('es-prod');
    expect(mockUseIsNewComponent).toHaveBeenCalledWith(NEW_COMPONENT_KIND.destination, 'es-prod');
  });

  describe('running: a destination that receives items', () => {
    it('shows the rate and the latency, and no status', () => {
      renderFooter({
        status: STATS_STATUS.ready,
        stats: statsWith({ eventsRate: 3700, latencyAverage: 0.012 }),
      });

      expect(text('streamsCanvasDestinationRate')).toBe('3.7k/s');
      expect(text('streamsCanvasDestinationLatency')).toBe('12ms');
      expect(isShown('streamsCanvasDestinationStatus')).toBe(false);
      expect(isShown('streamsCanvasDestinationStale')).toBe(false);
    });

    it('keeps the values while a refresh has failed, and marks them as stale', () => {
      renderFooter({
        status: STATS_STATUS.stale,
        stats: statsWith({ eventsRate: 3700, latencyAverage: 0.012 }),
      });

      expect(text('streamsCanvasDestinationRate')).toBe('3.7k/s');
      expect(text('streamsCanvasDestinationLatency')).toBe('12ms');
      expect(isShown('streamsCanvasDestinationStale')).toBe(true);
    });

    it('shows a dash for a latency that is missing', () => {
      renderFooter({ status: STATS_STATUS.ready, stats: statsWithRate(3700) });

      expect(text('streamsCanvasDestinationRate')).toBe('3.7k/s');
      expect(text('streamsCanvasDestinationLatency')).toBe('-');
    });
  });

  describe('no data: a destination that has received no items', () => {
    it.each<[string, StatsEntry<DestinationStatsView>]>([
      ['a result with no data', { status: STATS_STATUS.noData, stats: statsWith({}) }],
      ['a rate of exactly 0', { status: STATS_STATUS.ready, stats: statsWithRate(0) }],
      [
        'a latency and no rate',
        { status: STATS_STATUS.ready, stats: statsWith({ latencyAverage: 0.012 }) },
      ],
      ['a value that went stale', { status: STATS_STATUS.stale, stats: statsWith({}) }],
    ])('shows 0/s, and no latency and no status, for %s', (_description, entry) => {
      renderFooter(entry);

      expect(text('streamsCanvasDestinationRate')).toBe('0/s');
      expect(isShown('streamsCanvasDestinationLatency')).toBe(false);
      expect(isShown('streamsCanvasDestinationStatus')).toBe(false);
    });

    it('marks a stale no-data value as stale', () => {
      renderFooter({ status: STATS_STATUS.stale, stats: statsWith({}) });

      expect(isShown('streamsCanvasDestinationStale')).toBe(true);
    });

    it('shows Waiting for data, and no rate, for a destination that is new', () => {
      renderFooter({ status: STATS_STATUS.noData, stats: statsWith({}) }, { isNew: true });

      expect(text('streamsCanvasDestinationStatus')).toBe('Waiting for data');
      expect(isShown('streamsCanvasDestinationRate')).toBe(false);
    });
  });

  describe('a destination that no source feeds in the saved unit', () => {
    it('reads no stats, so nothing is registered or requested', () => {
      renderFooter(undefined, { hasSavedSource: false });

      expect(mockUseDestinationStats).toHaveBeenCalledWith(undefined);
      expect(mockUseDestinationStats).not.toHaveBeenCalledWith('es-prod');
    });

    it('shows 0/s, and no latency', () => {
      renderFooter(undefined, { hasSavedSource: false });

      expect(text('streamsCanvasDestinationRate')).toBe('0/s');
      expect(isShown('streamsCanvasDestinationLatency')).toBe(false);
    });

    it('shows no numbers even when an entry is returned', () => {
      renderFooter(
        {
          status: STATS_STATUS.ready,
          stats: statsWith({ eventsRate: 3700, latencyAverage: 0.012 }),
        },
        { hasSavedSource: false }
      );

      expect(text('streamsCanvasDestinationRate')).toBe('0/s');
      expect(isShown('streamsCanvasDestinationLatency')).toBe(false);
    });

    it('does not wait, even when it is new', () => {
      renderFooter(undefined, { hasSavedSource: false, isNew: true });

      expect(text('streamsCanvasDestinationRate')).toBe('0/s');
      expect(isShown('streamsCanvasDestinationStatus')).toBe(false);
    });

    it('reads the stats again once a source feeds it', () => {
      const { rerender } = renderFooter(undefined, { hasSavedSource: false });
      rerender(<DestinationNodeStats destinationId="es-prod" hasSavedSource />);

      expect(mockUseDestinationStats).toHaveBeenLastCalledWith('es-prod');
    });
  });

  describe('loading: nothing is known yet', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each<[string, StatsEntry<DestinationStatsView> | undefined]>([
      ['no entry yet', undefined],
      ['a request in flight', { status: STATS_STATUS.loading }],
    ])('keeps its row, and shows Loading only after the delay, for %s', (_description, entry) => {
      renderFooter(entry);

      expect(isShown('streamsCanvasDestinationStats')).toBe(true);
      expect(isShown('streamsCanvasDestinationStatus')).toBe(false);
      expect(isShown('streamsCanvasDestinationRate')).toBe(false);

      act(() => {
        jest.advanceTimersByTime(STATS_BATCH_DEBOUNCE_MS);
      });

      expect(text('streamsCanvasDestinationStatus')).toBe('Loading');
      expect(isShown('streamsCanvasDestinationRate')).toBe(false);
    });
  });

  describe('something went wrong: the stats could not be loaded', () => {
    const FAILED: StatsEntry<DestinationStatsView> = {
      status: STATS_STATUS.error,
      error: { code: 'unavailable', reason: 'Elasticsearch is unavailable' },
    };

    it('shows Something went wrong in place of the numbers', () => {
      renderFooter(FAILED);

      expect(text('streamsCanvasDestinationStatus')).toBe('Something went wrong.');
      expect(isShown('streamsCanvasDestinationRate')).toBe(false);
      expect(isShown('streamsCanvasDestinationLatency')).toBe(false);
    });

    it('explains why, with the code, in a tooltip', async () => {
      renderFooter(FAILED);

      fireEvent.mouseOver(screen.getByTestId('streamsCanvasDestinationStatus'));

      expect(await screen.findByText('Elasticsearch is unavailable (unavailable)')).toBeTruthy();
    });

    it('shows no failure icon', () => {
      renderFooter(FAILED);

      expect(isShown('streamsCanvasDestinationFailures')).toBe(false);
    });
  });

  describe('something went wrong: the unit is down', () => {
    it.each<[string, StatsEntry<DestinationStatsView>]>([
      [
        'data',
        {
          status: STATS_STATUS.ready,
          stats: statsWith({ eventsRate: 3700, latencyAverage: 0.012 }),
        },
      ],
      ['no data', { status: STATS_STATUS.noData, stats: statsWith({}) }],
    ])('replaces the numbers when there is %s', (_description, entry) => {
      renderFooter(entry, { health: LIVENESS_STATE.down });

      expect(text('streamsCanvasDestinationStatus')).toBe('Something went wrong.');
      expect(isShown('streamsCanvasDestinationRate')).toBe(false);
    });

    it.each<UnitHealth>([
      LIVENESS_STATE.noHeartbeat,
      HEALTH_REQUEST_STATE.failed,
      HEALTH_REQUEST_STATE.notFound,
    ])('does not replace the numbers when the unit health is %s', (health) => {
      renderFooter({ status: STATS_STATUS.ready, stats: statsWithRate(3700) }, { health });

      expect(text('streamsCanvasDestinationRate')).toBe('3.7k/s');
      expect(isShown('streamsCanvasDestinationStatus')).toBe(false);
    });
  });

  describe('failures', () => {
    const failureClass = (
      rate: number | null,
      percentage: number | null,
      unit = '{item}'
    ): DestinationFailedView['authentication'] => ({ rate, unit, percentage, breakdown: [] });

    const withFailed = (
      failed: Partial<DestinationFailedView>,
      {
        eventsRate = 4.2,
        latencyAverage = 0.17,
      }: { eventsRate?: number | null; latencyAverage?: number | null } = {}
    ): StatsEntry<DestinationStatsView> => ({
      status: STATS_STATUS.ready,
      stats: {
        ...statsWith({ eventsRate, latencyAverage }),
        failed: { ...EMPTY_DESTINATION_FAILED, ...failed },
      },
    });

    it.each<[string, Partial<DestinationFailedView>]>([
      ['no data', {}],
      [
        'a percentage and a rate of 0',
        { authentication: failureClass(0, 0), authorization: failureClass(0, 0) },
      ],
    ])('shows no failure icon for %s', (_description, failed) => {
      renderFooter(withFailed(failed));

      expect(isShown('streamsCanvasDestinationFailures')).toBe(false);
    });

    it.each<[string, Partial<DestinationFailedView>]>([
      ['authentication', { authentication: failureClass(0.5, 11.9) }],
      ['authorization', { authorization: failureClass(1.9, 45.2) }],
      ['a rate with no percentage', { authentication: failureClass(0.5, null) }],
    ])('shows the failure icon for %s', (_description, failed) => {
      renderFooter(withFailed(failed));

      expect(isShown('streamsCanvasDestinationFailures')).toBe(true);
    });

    it('lists the failures in the popover, with the percentage first', async () => {
      renderFooter(withFailed({ authentication: failureClass(0.5, 11.9) }));

      fireEvent.mouseOver(screen.getByTestId('streamsCanvasDestinationFailures'));

      const popover = await screen.findByTestId('streamsCanvasDestinationFailuresPopover');
      expect(within(popover).getByText('Delivery failures')).toBeTruthy();
      const summary = 'streamsDestinationFailurePopoverSummary';
      expect(text(`${summary}Subtitle`)).toBe('Of events in the last 15 minutes');
      expect(text(`${summary}AuthenticationPercentage`)).toContain('12%');
      expect(text(`${summary}AuthenticationRate`)).toContain('0.50/s');
    });

    it('names upload attempts for a destination that counts them', async () => {
      renderFooter(withFailed({ authentication: failureClass(0.44, 100, '{request}') }));

      fireEvent.mouseOver(screen.getByTestId('streamsCanvasDestinationFailures'));

      expect(await screen.findByText('Of upload attempts in the last 15 minutes')).toBeTruthy();
    });

    it('keeps the rate and the latency next to the icon', () => {
      renderFooter(withFailed({ authentication: failureClass(0.5, 11.9) }));

      expect(text('streamsCanvasDestinationRate')).toBe('4.2/s');
      expect(text('streamsCanvasDestinationLatency')).toBe('170ms');
    });

    it('shows the failure icon next to 0/s when there are failures and no rate', () => {
      renderFooter(
        withFailed(
          { authentication: failureClass(0.5, null) },
          { eventsRate: null, latencyAverage: null }
        )
      );

      expect(text('streamsCanvasDestinationRate')).toBe('0/s');
      expect(isShown('streamsCanvasDestinationFailures')).toBe(true);
    });

    it('shows the failure icon next to the stale icon of old values', () => {
      const entry = withFailed({ authentication: failureClass(0.5, 11.9) });
      renderFooter({ ...entry, status: STATS_STATUS.stale });

      expect(isShown('streamsCanvasDestinationFailures')).toBe(true);
      expect(isShown('streamsCanvasDestinationStale')).toBe(true);
    });
  });

  describe('stats that loaded in part', () => {
    const PARTIAL: StatsEntry<DestinationStatsView> = {
      status: STATS_STATUS.ready,
      stats: statsWith({ eventsRate: 3700, latencyAverage: 0.012 }),
      error: { code: 'error', reason: 'The stats query failed.' },
    };

    it('keeps the numbers, and adds a partial icon', () => {
      renderFooter(PARTIAL);

      expect(text('streamsCanvasDestinationRate')).toBe('3.7k/s');
      expect(text('streamsCanvasDestinationLatency')).toBe('12ms');
      expect(isShown('streamsCanvasDestinationPartial')).toBe(true);
    });

    it('says what is missing in the tooltip', async () => {
      renderFooter(PARTIAL);

      fireEvent.mouseOver(screen.getByTestId('streamsCanvasDestinationPartial'));

      expect(await screen.findByText(/Some stats could not be loaded\./)).toBeTruthy();
      expect(await screen.findByText(/The stats query failed\./)).toBeTruthy();
    });

    it('shows only the stale icon when the values are also old', () => {
      renderFooter({ ...PARTIAL, status: STATS_STATUS.stale });

      expect(isShown('streamsCanvasDestinationStale')).toBe(true);
      expect(isShown('streamsCanvasDestinationPartial')).toBe(false);
    });

    it('shows no partial icon for stats with no error', () => {
      renderFooter({ status: STATS_STATUS.ready, stats: statsWithRate(3700) });

      expect(isShown('streamsCanvasDestinationPartial')).toBe(false);
    });
  });
});
