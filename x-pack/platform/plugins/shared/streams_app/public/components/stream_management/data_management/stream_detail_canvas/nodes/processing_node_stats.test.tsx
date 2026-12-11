/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ProcessingNodeRef } from '../../../../../services/unit_graph';
import type { Unit } from '../../../../../services/unit_repository';
import { STATS_BATCH_DEBOUNCE_MS } from '../../../../unit_stats/state_management/constants';
import type { SlotStats } from '../../../../unit_stats/state_management/get_slot_stats';
import {
  HEALTH_REQUEST_STATE,
  LIVENESS_STATE,
  type UnitHealth,
} from '../../../../unit_stats/unit_health/unit_health_stream';
import { COMPONENT_WITH_ACTIVITY_KIND } from '../activity/component_with_activity_kind';
import { ProcessingNodeStats } from './processing_node_stats';

const mockUseSlotStats = jest.fn();
const mockUseUnitHealth = jest.fn();
const mockUseIsAwaitingActivity = jest.fn();
const mockUnit: { current: Unit } = { current: undefined as unknown as Unit };
const mockStagedUnit: { current: Unit } = { current: undefined as unknown as Unit };

jest.mock('../../../../unit_stats/state_management/use_stats_manager', () => ({
  useSlotStats: (args: unknown) => mockUseSlotStats(args),
}));

jest.mock('../../../../unit_stats/unit_health/unit_health_provider', () => ({
  useUnitHealth: () => mockUseUnitHealth(),
}));

jest.mock('../activity/use_is_awaiting_activity', () => ({
  useIsAwaitingActivity: (kind: string, key: string) => mockUseIsAwaitingActivity(kind, key),
}));

jest.mock('../state_management', () => ({
  useCanvasPersistedUnit: () => mockUnit.current,
  useCanvasUnitDefinition: () => mockStagedUnit.current,
}));

const UNIT: Unit = {
  unit: {
    sources: [],
    destinations: [],
    pipelines: [
      {
        id: 'main',
        supported_telemetry: ['logs'],
        config: [
          { name: 'processors', value: ['parse', 'enrich'] },
          { name: 'routes', value: [{ when: 'a', processors: ['tag-a'], destinations: ['out'] }] },
        ],
      },
    ],
  },
  ui_metadata: {},
};

const PIPELINE_SLOT: ProcessingNodeRef = { kind: 'pipeline', pipelineId: 'main' };
const ROUTE_SLOT: ProcessingNodeRef = { kind: 'route', pipelineId: 'main', routeIndex: 0 };

interface Options {
  health?: UnitHealth;
  isAwaitingActivity?: boolean;
}

const renderRow = (
  slot: ProcessingNodeRef,
  stats: SlotStats,
  { health = LIVENESS_STATE.up, isAwaitingActivity = false }: Options = {}
) => {
  mockUseSlotStats.mockReturnValue(stats);
  mockUseUnitHealth.mockReturnValue(health);
  mockUseIsAwaitingActivity.mockReturnValue(isAwaitingActivity);
  return render(<ProcessingNodeStats slot={slot} />);
};

const text = (testId: string) => screen.getByTestId(testId).textContent;
const isShown = (testId: string) => screen.queryByTestId(testId) !== null;

const UNKNOWN: SlotStats = { status: 'unknown', eventsRate: null, durationAverage: null };
const READY: SlotStats = { status: 'ready', eventsRate: 3700, durationAverage: 0.008 };
const FAILED: SlotStats = {
  status: 'error',
  eventsRate: null,
  durationAverage: null,
  errorCode: 'unavailable',
  errorReason: 'Elasticsearch is unavailable',
};

beforeEach(() => {
  mockUseSlotStats.mockReset();
  mockUseUnitHealth.mockReset();
  mockUseIsAwaitingActivity.mockReset();
  mockUnit.current = UNIT;
  mockStagedUnit.current = UNIT;
});

describe('ProcessingNodeStats', () => {
  describe('what it asks the stats for', () => {
    it('passes the processors of a pipeline slot, in order', () => {
      renderRow(PIPELINE_SLOT, UNKNOWN);

      expect(mockUseSlotStats).toHaveBeenCalledWith({
        ref: PIPELINE_SLOT,
        processorIds: ['parse', 'enrich'],
      });
    });

    it('passes the processors of a route slot', () => {
      renderRow(ROUTE_SLOT, UNKNOWN);

      expect(mockUseSlotStats).toHaveBeenCalledWith({ ref: ROUTE_SLOT, processorIds: ['tag-a'] });
    });

    it('passes no processors for a route that unsaved edits moved to another position', () => {
      // Another route was removed ahead of this one, so it sits at position 0 and the saved unit
      // has a different route there.
      mockUnit.current = {
        ...UNIT,
        unit: {
          ...UNIT.unit,
          pipelines: [
            {
              id: 'main',
              supported_telemetry: ['logs'],
              config: [
                {
                  name: 'routes',
                  value: [
                    { when: 'prod', processors: ['tag-prod'], destinations: ['out-prod'] },
                    { when: 'dev', processors: ['tag-dev'], destinations: ['out-dev'] },
                  ],
                },
              ],
            },
          ],
        },
      };
      mockStagedUnit.current = {
        ...mockUnit.current,
        unit: {
          ...mockUnit.current.unit,
          pipelines: [
            {
              id: 'main',
              supported_telemetry: ['logs'],
              config: [
                {
                  name: 'routes',
                  value: [{ when: 'dev', processors: ['tag-dev'], destinations: ['out-dev'] }],
                },
              ],
            },
          ],
        },
      };

      renderRow(ROUTE_SLOT, UNKNOWN);

      expect(mockUseSlotStats).toHaveBeenCalledWith({ ref: ROUTE_SLOT, processorIds: [] });
    });

    it('passes no processors for a slot that is not in the saved unit', () => {
      renderRow({ kind: 'pipeline', pipelineId: 'missing' }, UNKNOWN);

      expect(mockUseSlotStats).toHaveBeenCalledWith({
        ref: { kind: 'pipeline', pipelineId: 'missing' },
        processorIds: [],
      });
    });

    it('asks whether the slot is new, by its node id', () => {
      renderRow(ROUTE_SLOT, UNKNOWN);

      expect(mockUseIsAwaitingActivity).toHaveBeenCalledWith(
        COMPONENT_WITH_ACTIVITY_KIND.processing,
        expect.stringContaining('main')
      );
    });
  });

  describe('a slot with no saved processors', () => {
    it('keeps its row and shows no status, even when the unit is down', () => {
      renderRow({ kind: 'pipeline', pipelineId: 'missing' }, UNKNOWN, {
        health: LIVENESS_STATE.down,
      });

      expect(isShown('streamsCanvasProcessingNodeStats')).toBe(true);
      expect(isShown('streamsCanvasProcessingNodeStatus')).toBe(false);
      expect(isShown('streamsCanvasProcessingNodeRate')).toBe(false);
    });
  });

  describe('running: a slot that processes records', () => {
    it('shows the rate and the time, and no status', () => {
      renderRow(ROUTE_SLOT, READY);

      expect(text('streamsCanvasProcessingNodeRate')).toBe('3.7k/s');
      expect(text('streamsCanvasProcessingNodeDuration')).toBe('8ms');
      expect(isShown('streamsCanvasProcessingNodeStatus')).toBe(false);
      expect(isShown('streamsCanvasProcessingNodeStale')).toBe(false);
    });

    it('shows the last numbers with a stale mark when a refresh has failed', () => {
      renderRow(ROUTE_SLOT, { ...READY, status: 'stale' });

      expect(text('streamsCanvasProcessingNodeRate')).toBe('3.7k/s');
      expect(text('streamsCanvasProcessingNodeDuration')).toBe('8ms');
      expect(isShown('streamsCanvasProcessingNodeStale')).toBe(true);
    });

    it('shows a dash for a time that is missing', () => {
      renderRow(ROUTE_SLOT, { ...READY, durationAverage: null });

      expect(text('streamsCanvasProcessingNodeRate')).toBe('3.7k/s');
      expect(text('streamsCanvasProcessingNodeDuration')).toBe('-');
    });
  });

  describe('no data: a slot that has processed no records', () => {
    it.each<[string, SlotStats]>([
      ['no rate and no time', { status: 'ready', eventsRate: null, durationAverage: null }],
      ['a rate of exactly 0', { status: 'ready', eventsRate: 0, durationAverage: null }],
      ['a time and no rate', { status: 'ready', eventsRate: null, durationAverage: 0.008 }],
    ])('shows 0/s, and no time and no status, for %s', (_description, stats) => {
      renderRow(ROUTE_SLOT, stats);

      expect(text('streamsCanvasProcessingNodeRate')).toBe('0/s');
      expect(isShown('streamsCanvasProcessingNodeDuration')).toBe(false);
      expect(isShown('streamsCanvasProcessingNodeStatus')).toBe(false);
    });

    it('marks a stale no-data value as stale', () => {
      renderRow(ROUTE_SLOT, { status: 'stale', eventsRate: null, durationAverage: null });

      expect(text('streamsCanvasProcessingNodeRate')).toBe('0/s');
      expect(isShown('streamsCanvasProcessingNodeStale')).toBe(true);
    });

    it('shows Waiting, and no rate, for a slot that is new', () => {
      renderRow(
        ROUTE_SLOT,
        { status: 'ready', eventsRate: null, durationAverage: null },
        { isAwaitingActivity: true }
      );

      expect(text('streamsCanvasProcessingNodeStatus')).toBe('Waiting');
      expect(isShown('streamsCanvasProcessingNodeRate')).toBe(false);
    });
  });

  describe('loading: nothing is known yet', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('keeps its row, and shows Loading only after the delay', () => {
      renderRow(ROUTE_SLOT, UNKNOWN);

      expect(isShown('streamsCanvasProcessingNodeStats')).toBe(true);
      expect(isShown('streamsCanvasProcessingNodeStatus')).toBe(false);

      act(() => {
        jest.advanceTimersByTime(STATS_BATCH_DEBOUNCE_MS);
      });

      expect(text('streamsCanvasProcessingNodeStatus')).toBe('Loading');
      expect(isShown('streamsCanvasProcessingNodeRate')).toBe(false);
    });
  });

  describe('something went wrong: the stats could not be loaded', () => {
    it('shows Failed in place of the numbers', () => {
      renderRow(ROUTE_SLOT, FAILED);

      expect(text('streamsCanvasProcessingNodeStatus')).toBe('Failed');
      expect(isShown('streamsCanvasProcessingNodeRate')).toBe(false);
      expect(isShown('streamsCanvasProcessingNodeDuration')).toBe(false);
    });

    it('explains why, with the code, in a tooltip', async () => {
      renderRow(ROUTE_SLOT, FAILED);

      fireEvent.mouseOver(screen.getByTestId('streamsCanvasProcessingNodeStatus'));

      expect(await screen.findByText('Elasticsearch is unavailable (unavailable)')).toBeTruthy();
    });
  });

  describe('something went wrong: the unit is down', () => {
    it.each<[string, SlotStats]>([
      ['data', READY],
      ['no data', { status: 'ready', eventsRate: null, durationAverage: null }],
    ])('replaces the numbers when there is %s', (_description, stats) => {
      renderRow(ROUTE_SLOT, stats, { health: LIVENESS_STATE.down });

      expect(text('streamsCanvasProcessingNodeStatus')).toBe('Failed');
      expect(isShown('streamsCanvasProcessingNodeRate')).toBe(false);
    });

    it.each<UnitHealth>([
      LIVENESS_STATE.noHeartbeat,
      HEALTH_REQUEST_STATE.failed,
      HEALTH_REQUEST_STATE.notFound,
    ])('does not replace the numbers when the unit health is %s', (health) => {
      renderRow(ROUTE_SLOT, READY, { health });

      expect(text('streamsCanvasProcessingNodeRate')).toBe('3.7k/s');
      expect(isShown('streamsCanvasProcessingNodeStatus')).toBe(false);
    });
  });
});
