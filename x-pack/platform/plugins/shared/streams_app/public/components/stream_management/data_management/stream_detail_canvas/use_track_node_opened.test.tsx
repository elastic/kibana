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

jest.mock('../../../unit_stats/state_management/use_stats_manager', () => ({
  useStatsManagerActorRef: () => ({
    getSnapshot: () => ({
      context: {
        components: {
          destination: { es: { entry: { status: 'noData' } } },
          source: {},
        },
      },
    }),
  }),
}));

const destinationNode = (destinationId: string) =>
  ({ id: 'n', type: 'destination', data: { destinationId } }) as unknown as ClassicCanvasNode;

describe('useTrackNodeOpened', () => {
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
});
