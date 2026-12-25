/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, type ReactNode } from 'react';
import { Subject, type BehaviorSubject } from 'rxjs';
import { render, renderHook } from '@testing-library/react';
import type { AnalyticsServiceSetup } from '@kbn/core-analytics-browser';
import { STATS_FIXTURE_RESPONSES } from '../../../../services/unit_stats_client/fixture_unit_stats_client';
import { mapStatsResponse } from '../../../../services/unit_stats_client/map_stats_response';
import { createDefaultUnit, type Unit } from '../../../../services/unit_repository';
import { hashUnitId } from '../../../../telemetry/hash_unit_id';
import { StreamsTelemetryService } from '../../../../telemetry/service';
import type { StreamsUnitContext } from '../../../../telemetry/unit_types';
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

const renderTracking = (
  props: Partial<Props> = {},
  options?: { wrapper: typeof React.StrictMode }
) =>
  renderHook((current: Props) => useTrackMapViewed(current), {
    initialProps: {
      unit: unitWithSource('otlp'),
      savedConnectedDestinationIds: new Set(['es']),
      nodeCount: 2,
      readOnly: false,
      isUnitLoaded: true,
      ...props,
    },
    ...options,
  });

const pendingDestination = { es: { registrants: ['node'], entry: { status: 'loading' as const } } };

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
    const { unmount } = renderTracking();
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    setComponents({
      source,
      destination: { es: { registrants: ['node'], entry: { status: 'noData' } } },
    });
    setComponents({});
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);
    unmount();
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

  it.each([
    ['', undefined],
    [' under StrictMode', { wrapper: React.StrictMode }],
  ])('reports once when the user leaves before stats settle%s', (_, options) => {
    setComponents({ source, destination: pendingDestination });
    const { rerender, unmount } = renderTracking({}, options);
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    // A temporary loading state is not leaving, and keeps the last loaded snapshot.
    rerender({
      unit: createDefaultUnit(),
      savedConnectedDestinationIds: new Set<string>(),
      nodeCount: 0,
      readOnly: false,
      isUnitLoaded: false,
    });
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();

    unmount();
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);
    setComponents({ source });

    expect(mockTelemetryClient.trackMapViewed.mock.calls).toEqual([
      [
        {
          mode: 'editing',
          source_count: 1,
          destination_count: 1,
          node_count: 2,
          error_node_count: 1,
        },
      ],
    ]);
  });

  it('does not report a visit that never loaded', () => {
    const { unmount } = renderTracking({ isUnitLoaded: false });
    unmount();
    jest.advanceTimersByTime(MAP_VIEWED_STATS_TIMEOUT_MS);
    expect(mockTelemetryClient.trackMapViewed).not.toHaveBeenCalled();
  });

  it('keeps the unit context of the event when Streams unmounts as a whole', () => {
    const reported: Array<{ eventType: string; context: StreamsUnitContext }> = [];
    let context: StreamsUnitContext = {};
    const analytics = {
      registerEventType: jest.fn(),
      registerContextProvider: ({ context$ }: { context$: BehaviorSubject<StreamsUnitContext> }) =>
        context$.subscribe((value) => {
          context = value;
        }),
      reportEvent: (eventType: string) => reported.push({ eventType, context }),
    } as unknown as AnalyticsServiceSetup;
    const service = new StreamsTelemetryService();
    service.setup(analytics);
    const client = service.getClient();
    mockTelemetryClient.trackMapViewed.mockImplementation(client.trackMapViewed.bind(client));

    // The layout sets the context and clears it in a passive effect, as StreamsLayout does.
    const Layout = ({ children }: { children: ReactNode }) => {
      useEffect(() => {
        client.setUnitContext({ unitId: 'default', canManage: true });
        return () => client.clearUnitContext();
      }, []);
      return <>{children}</>;
    };
    const MapView = () => {
      useTrackMapViewed({
        unit: unitWithSource('otlp'),
        savedConnectedDestinationIds: new Set(['es']),
        nodeCount: 2,
        readOnly: false,
        isUnitLoaded: true,
      });
      return null;
    };
    setComponents({ source, destination: pendingDestination });
    const { unmount } = render(
      <Layout>
        <MapView />
      </Layout>
    );
    unmount();

    expect(reported).toEqual([
      {
        eventType: 'streams-map-viewed',
        context: { unit_id: hashUnitId('default'), user_role: 'editor' },
      },
    ]);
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
