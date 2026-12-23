/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import {
  EMPTY_DESTINATION_FAILED,
  EMPTY_SOURCE_REQUESTS,
  EMPTY_SOURCE_STATS,
} from '../../../../services/unit_stats_client/map_stats_response';
import type {
  DestinationStatsView,
  SourceStatsView,
} from '../../../../services/unit_stats_client/types';
import { createDefaultUnit, type Unit } from '../../../../services/unit_repository';
import type { StatsEntry } from '../../../unit_stats/state_management/types';
import { MAP_VIEWED_STATS_TIMEOUT_MS, useTrackMapViewed } from './use_track_map_viewed';

const mockTelemetryClient = { trackMapViewed: jest.fn() };

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

interface Components {
  source: Record<string, { registrants: string[]; entry?: StatsEntry<SourceStatsView> }>;
  destination: Record<string, { registrants: string[]; entry?: StatsEntry<DestinationStatsView> }>;
  processor: Record<string, never>;
}

let snapshot: { context: { components: Components } };
const listeners = new Set<(next: typeof snapshot) => void>();
const mockStatsActor = {
  getSnapshot: () => snapshot,
  subscribe: (listener: (next: typeof snapshot) => void) => {
    listeners.add(listener);
    return { unsubscribe: () => listeners.delete(listener) };
  },
};

jest.mock('../../../unit_stats/state_management/use_stats_manager', () => ({
  useStatsManagerActorRef: () => mockStatsActor,
}));

const setComponents = (components: Partial<Components>) => {
  snapshot = {
    context: { components: { source: {}, destination: {}, processor: {}, ...components } },
  };
  listeners.forEach((listener) => listener(snapshot));
};

const unitOf = (sourceTypes: string[], destinationTypes: string[]): Unit =>
  ({
    unit: {
      sources: sourceTypes.map((type, index) => ({
        id: `src${index}`,
        type,
        supported_telemetry: ['logs'],
      })),
      destinations: destinationTypes.map((type, index) => ({
        id: `dst${index}`,
        type,
        supported_telemetry: ['logs'],
      })),
      pipelines: [],
    },
    ui_metadata: {},
  }) as Unit;

const acceptingSource: StatsEntry<SourceStatsView> = {
  status: 'ready',
  stats: { ...EMPTY_SOURCE_STATS, acceptedRate: 4 },
};
const refused = { rate: 0.5, unit: '{request}', percentage: 100 };
const rejectingSource: StatsEntry<SourceStatsView> = {
  status: 'ready',
  stats: {
    acceptedRate: 0,
    requests: {
      ...EMPTY_SOURCE_REQUESTS,
      failed: { ...EMPTY_SOURCE_REQUESTS.failed, total: refused, authentication: refused },
    },
  },
};
const healthyDestination: StatsEntry<DestinationStatsView> = {
  status: 'ready',
  stats: {
    eventsRate: 5,
    eventsTotal: 50,
    failed: EMPTY_DESTINATION_FAILED,
    latencyAverage: 0.1,
    series: { bucketMs: 0, points: [] },
  },
};

const registered = <T,>(entry?: T) => ({ registrants: ['node'], entry });

interface Props {
  unit: Unit;
  savedConnectedDestinationIds: ReadonlySet<string>;
  nodeCount: number;
  readOnly: boolean;
  isUnitLoaded: boolean;
}

const renderTracking = (props: Partial<Props> = {}) =>
  renderHook((current: Props) => useTrackMapViewed(current), {
    initialProps: {
      unit: unitOf(['otlp', 'otlp'], ['elasticsearch']),
      savedConnectedDestinationIds: new Set(['dst0']),
      nodeCount: 5,
      readOnly: false,
      isUnitLoaded: true,
      ...props,
    },
  });

describe('useTrackMapViewed', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    listeners.clear();
    mockTelemetryClient.trackMapViewed.mockReset();
    setComponents({});
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports once when the unit is loaded and every source and destination with stats has settled', () => {
    setComponents({
      source: { src0: registered(acceptingSource), src1: registered(rejectingSource) },
      destination: { dst0: registered(healthyDestination) },
    });

    renderTracking();

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith({
      mode: 'editing',
      source_count: 2,
      destination_count: 1,
      node_count: 5,
      error_node_count: 1,
    });
  });

  it('waits for a component that is still loading, then reports', () => {
    setComponents({
      source: { src0: registered(acceptingSource), src1: registered({ status: 'loading' }) },
      destination: { dst0: registered(healthyDestination) },
    });
    renderTracking();
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    setComponents({
      source: { src0: registered(acceptingSource), src1: registered(rejectingSource) },
      destination: { dst0: registered(healthyDestination) },
    });

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith(
      expect.objectContaining({ error_node_count: 1 })
    );
  });

  it('reports mode read_only for a user who cannot manage', () => {
    renderTracking({ unit: unitOf([], []), nodeCount: 0, readOnly: true });

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'read_only' })
    );
  });

  it('reports at once for an empty Map, with zero counts', () => {
    renderTracking({ unit: unitOf([], []), nodeCount: 0 });

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith({
      mode: 'editing',
      source_count: 0,
      destination_count: 0,
      node_count: 0,
      error_node_count: 0,
    });
  });

  it('counts a source of a type that has no stats, and does not wait for it', () => {
    renderTracking({ unit: unitOf(['es_prometheus_remote_write'], []), nodeCount: 1 });

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith(
      expect.objectContaining({ source_count: 1, destination_count: 0, error_node_count: 0 })
    );
  });

  it('counts no components for the default unit, which only holds placeholders', () => {
    const defaultUnit = createDefaultUnit();
    expect(defaultUnit.unit.sources.length).toBeGreaterThan(0);
    expect(defaultUnit.unit.destinations.length).toBeGreaterThan(0);

    renderTracking({
      unit: defaultUnit,
      savedConnectedDestinationIds: new Set(),
      nodeCount: 0,
    });

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith({
      mode: 'editing',
      source_count: 0,
      destination_count: 0,
      node_count: 0,
      error_node_count: 0,
    });
  });

  it('does not wait for a destination that no saved source feeds, as it never asks for stats', () => {
    setComponents({
      source: { src0: registered(acceptingSource), src1: registered(acceptingSource) },
    });

    renderTracking({ savedConnectedDestinationIds: new Set() });

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith(
      expect.objectContaining({ source_count: 2, destination_count: 1, error_node_count: 0 })
    );
  });

  it('still reports before the timeout when the user leaves a Map that has a disconnected destination', () => {
    setComponents({
      source: { src0: registered(acceptingSource), src1: registered(acceptingSource) },
    });
    const { unmount } = renderTracking({ savedConnectedDestinationIds: new Set() });
    unmount();
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
  });

  it('reports after the timeout when stats never settle, with error_node_count from what is known', () => {
    setComponents({
      source: { src0: registered(rejectingSource), src1: registered({ status: 'loading' }) },
      destination: { dst0: registered({ status: 'loading' }) },
    });
    renderTracking();
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS - 1);
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith(
      expect.objectContaining({ error_node_count: 1 })
    );
  });

  it('reports once per mount, also when stats change later', () => {
    setComponents({
      source: { src0: registered(acceptingSource), src1: registered(acceptingSource) },
      destination: { dst0: registered(healthyDestination) },
    });
    renderTracking();

    setComponents({
      source: { src0: registered(rejectingSource), src1: registered(acceptingSource) },
      destination: { dst0: registered(healthyDestination) },
    });
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
  });

  it('reports nothing before the unit is loaded', () => {
    const { rerender } = renderTracking({ isUnitLoaded: false });
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    setComponents({
      source: { src0: registered(acceptingSource), src1: registered(acceptingSource) },
      destination: { dst0: registered(healthyDestination) },
    });
    rerender({
      unit: unitOf(['otlp', 'otlp'], ['elasticsearch']),
      savedConnectedDestinationIds: new Set(['dst0']),
      nodeCount: 5,
      readOnly: false,
      isUnitLoaded: true,
    });

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
  });
});
