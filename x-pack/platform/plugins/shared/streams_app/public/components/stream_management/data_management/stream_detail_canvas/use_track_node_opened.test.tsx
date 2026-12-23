/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import {
  EMPTY_DESTINATION_FAILED,
  EMPTY_SOURCE_STATS,
} from '../../../../services/unit_stats_client/map_stats_response';
import type {
  DestinationStatsView,
  SourceStatsView,
} from '../../../../services/unit_stats_client/types';
import type { StatsEntry } from '../../../unit_stats/state_management/types';
import type { ClassicCanvasNode } from './types';
import { useTrackNodeOpened } from './use_track_node_opened';

const mockTelemetryClient = { trackNodeOpened: jest.fn() };

jest.mock('../../../../hooks/use_kibana', () => ({
  useKibana: () => ({ services: { telemetryClient: mockTelemetryClient } }),
}));

interface Components {
  source: Record<string, { registrants: string[]; entry?: StatsEntry<SourceStatsView> }>;
  destination: Record<string, { registrants: string[]; entry?: StatsEntry<DestinationStatsView> }>;
}

let components: Components = { source: {}, destination: {} };
jest.mock('../../../unit_stats/state_management/use_stats_manager', () => ({
  useStatsManagerActorRef: () => ({ getSnapshot: () => ({ context: { components } }) }),
}));

const sourceNode = (sourceId?: string) =>
  ({ id: 'n', type: 'source', data: { sourceId } }) as unknown as ClassicCanvasNode;
const destinationNode = (destinationId: string) =>
  ({ id: 'n', type: 'destination', data: { destinationId } }) as unknown as ClassicCanvasNode;
const routingNode = (pipelineId: string) =>
  ({ id: 'n', type: 'routing', data: { pipelineId } }) as unknown as ClassicCanvasNode;
const processingNode = (pipelineId: string) =>
  ({
    id: 'n',
    type: 'processing',
    data: { ref: { kind: 'pipeline', pipelineId } },
  }) as unknown as ClassicCanvasNode;

const closed = {
  openSourceId: undefined,
  flyoutName: null,
  flyoutKind: null,
  processingSlot: undefined,
  routingTarget: undefined,
} as const;

const renderTracking = (open: Partial<Parameters<typeof useTrackNodeOpened>[0]> = {}) =>
  renderHook(() => useTrackNodeOpened({ ...closed, ...open })).result.current;

describe('useTrackNodeOpened', () => {
  beforeEach(() => {
    mockTelemetryClient.trackNodeOpened.mockReset();
    components = { source: {}, destination: {} };
  });

  it('reports a source with its status', () => {
    components.source.src = {
      registrants: ['node'],
      entry: { status: 'ready', stats: { ...EMPTY_SOURCE_STATS, acceptedRate: 4 } },
    };

    renderTracking()(sourceNode('src'));

    expect(mockTelemetryClient.trackNodeOpened).toHaveBeenCalledTimes(1);
    expect(mockTelemetryClient.trackNodeOpened).toHaveBeenCalledWith({
      node_type: 'source',
      status: 'healthy',
    });
  });

  it('reports a destination with its status', () => {
    components.destination.es = {
      registrants: ['node'],
      entry: {
        status: 'ready',
        stats: {
          eventsRate: 1,
          eventsTotal: 10,
          failed: EMPTY_DESTINATION_FAILED,
          latencyAverage: 0.1,
          series: { bucketMs: 0, points: [] },
        },
      },
    };

    renderTracking()(destinationNode('es'));

    expect(mockTelemetryClient.trackNodeOpened).toHaveBeenCalledWith({
      node_type: 'destination',
      status: 'healthy',
    });
  });

  it('reports unknown for a source or destination with no stats yet', () => {
    const track = renderTracking();

    track(sourceNode('src'));
    track(destinationNode('es'));

    expect(mockTelemetryClient.trackNodeOpened.mock.calls).toEqual([
      [{ node_type: 'source', status: 'unknown' }],
      [{ node_type: 'destination', status: 'unknown' }],
    ]);
  });

  it('reports routing and processing nodes with the unknown status', () => {
    const track = renderTracking();

    track(routingNode('p1'));
    track(processingNode('p1'));

    expect(mockTelemetryClient.trackNodeOpened.mock.calls).toEqual([
      [{ node_type: 'routing', status: 'unknown' }],
      [{ node_type: 'processing', status: 'unknown' }],
    ]);
  });

  it('reports nothing for a source node that is not configured yet', () => {
    renderTracking()(sourceNode(undefined));

    expect(mockTelemetryClient.trackNodeOpened).not.toHaveBeenCalled();
  });

  it.each([
    ['source', { openSourceId: 'src' }, sourceNode('src')],
    [
      'destination',
      { flyoutName: 'es', flyoutKind: 'destination' as const },
      destinationNode('es'),
    ],
    [
      'routing node',
      { routingTarget: { kind: 'pipeline' as const, pipelineId: 'p1' } },
      routingNode('p1'),
    ],
    [
      'processing node',
      { processingSlot: { kind: 'pipeline' as const, pipelineId: 'p1' } },
      processingNode('p1'),
    ],
  ])('reports nothing when the flyout of the %s is already open', (_name, open, node) => {
    renderTracking(open)(node);

    expect(mockTelemetryClient.trackNodeOpened).not.toHaveBeenCalled();
  });

  it('reports a node while the flyout of another node is open', () => {
    renderTracking({ flyoutName: 'es', flyoutKind: 'destination' })(destinationNode('other'));

    expect(mockTelemetryClient.trackNodeOpened).toHaveBeenCalledTimes(1);
  });

  it('does not throw when the telemetry client does', () => {
    mockTelemetryClient.trackNodeOpened.mockImplementation(() => {
      throw new Error('telemetry');
    });

    expect(() => renderTracking()(routingNode('p1'))).not.toThrow();
  });
});
