/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';
import { renderHook } from '@testing-library/react';
import { STATS_FIXTURE_RESPONSES } from '../../../../services/unit_stats_client/fixture_unit_stats_client';
import { mapStatsResponse } from '../../../../services/unit_stats_client/map_stats_response';
import { createDefaultUnit, type Unit } from '../../../../services/unit_repository';
import type { StatsComponents } from '../../../unit_stats/state_management/types';
import { MAP_VIEWED_STATS_TIMEOUT_MS, useTrackMapViewed } from './use_track_map_viewed';

const mockTelemetryClient = { trackMapViewed: jest.fn() };

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

const updates = new Subject<void>();
let components: StatsComponents;
const mockStatsActor = {
  getSnapshot: () => ({ context: { components } }),
  subscribe: (listener: () => void) => updates.subscribe(listener),
};

jest.mock('../../../unit_stats/state_management/use_stats_manager', () => ({
  useStatsManagerActorRef: () => mockStatsActor,
}));

const setComponents = (next: Partial<StatsComponents>) => {
  components = { source: {}, destination: {}, processor: {}, ...next };
  updates.next();
};

const unitWithSource = (type: string): Unit => ({
  unit: {
    sources: [{ id: 'otlp-input', type, supported_telemetry: ['logs'] }],
    destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs'] }],
    pipelines: [],
  },
  ui_metadata: {},
});

const { sources } = mapStatsResponse(STATS_FIXTURE_RESPONSES.sourceFailures, [
  { kind: 'source', id: 'otlp-input' },
]);
const source = { 'otlp-input': { registrants: ['node'], entry: sources['otlp-input'] } };

type Props = Parameters<typeof useTrackMapViewed>[0];

const renderTracking = (props: Partial<Props> = {}) =>
  renderHook((current: Props) => useTrackMapViewed(current), {
    initialProps: {
      unit: unitWithSource('otlp'),
      savedConnectedDestinationIds: new Set(['es']),
      nodeCount: 2,
      readOnly: false,
      isUnitLoaded: true,
      ...props,
    },
  });

describe('useTrackMapViewed', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockTelemetryClient.trackMapViewed.mockReset();
    setComponents({});
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports once when all stats settle', () => {
    setComponents({
      source,
      destination: { es: { registrants: ['node'], entry: { status: 'loading' } } },
    });
    renderTracking();
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    setComponents({
      source,
      destination: { es: { registrants: ['node'], entry: { status: 'noData' } } },
    });
    setComponents({});
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith({
      mode: 'editing',
      source_count: 1,
      destination_count: 1,
      node_count: 2,
      error_node_count: 1,
    });
  });

  it('ignores placeholders and waits until the unit loads', () => {
    const props = {
      unit: createDefaultUnit(),
      savedConnectedDestinationIds: new Set<string>(),
      nodeCount: 0,
      readOnly: true,
      isUnitLoaded: false,
    };
    const { rerender } = renderTracking(props);
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    rerender({ ...props, isUnitLoaded: true });
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith({
      mode: 'read_only',
      source_count: 0,
      destination_count: 0,
      node_count: 0,
      error_node_count: 0,
    });
  });

  it('counts components that never request stats immediately', () => {
    renderTracking({
      unit: unitWithSource('es_prometheus_remote_write'),
      savedConnectedDestinationIds: new Set(),
    });
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith(
      expect.objectContaining({ source_count: 1, destination_count: 1, error_node_count: 0 })
    );
  });

  it('counts known errors when stats time out', () => {
    setComponents({ source });
    renderTracking();
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS - 1);
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);

    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackMapViewed).toHaveBeenCalledWith(
      expect.objectContaining({ error_node_count: 1 })
    );
  });
});
