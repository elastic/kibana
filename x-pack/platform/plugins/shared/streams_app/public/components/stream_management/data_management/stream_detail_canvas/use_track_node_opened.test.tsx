/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { ClassicCanvasNode } from './types';
import { useTrackNodeOpened } from './use_track_node_opened';

const mockTelemetryClient = { trackNodeOpened: jest.fn() };

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

jest.mock('../../../unit_stats/state_management/use_stats_manager', () => {
  const { EMPTY_DESTINATION_FAILED } = jest.requireActual(
    '../../../../services/unit_stats_client/map_stats_response'
  );
  return {
    useStatsManagerActorRef: () => ({
      getSnapshot: () => ({
        context: {
          components: {
            destination: {
              es: { entry: { status: 'noData' } },
              disconnected: {
                entry: {
                  status: 'ready',
                  stats: { eventsRate: 5, latencyAverage: null, failed: EMPTY_DESTINATION_FAILED },
                },
              },
            },
            source: {},
          },
        },
      }),
    }),
  };
});

const destinationNode = (destinationId: string, hasSavedSource = true) =>
  ({
    id: 'n',
    type: 'destination',
    data: { destinationId, hasSavedSource },
  }) as unknown as ClassicCanvasNode;

describe('useTrackNodeOpened', () => {
  beforeEach(() => mockTelemetryClient.trackNodeOpened.mockClear());

  it('ignores the open destination and reports a different one', () => {
    const { result } = renderHook(() =>
      useTrackNodeOpened({ flyoutName: 'other', flyoutKind: 'destination' })
    );
    result.current(destinationNode('other'));
    result.current(destinationNode('es'));
    expect(mockTelemetryClient.trackNodeOpened.mock.calls).toEqual([
      [{ node_type: 'destination', status: 'warning' }],
    ]);
  });

  it('reports unknown for a destination that no saved source feeds, despite cached stats', () => {
    const { result } = renderHook(() => useTrackNodeOpened({ flyoutName: null, flyoutKind: null }));
    result.current(destinationNode('disconnected', false));
    expect(mockTelemetryClient.trackNodeOpened.mock.calls).toEqual([
      [{ node_type: 'destination', status: 'unknown' }],
    ]);
  });
});
