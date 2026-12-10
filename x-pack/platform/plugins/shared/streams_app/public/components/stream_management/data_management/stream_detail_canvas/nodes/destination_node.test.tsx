/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { EMPTY_DESTINATION_FAILED } from '../../../../../services/unit_stats_client/map_stats_response';
import { REMOTE_ELASTICSEARCH_TYPE } from '../../../../streams_layout/destinations/types';
import type { DestinationNodeData, DestinationNode as DestinationNodeType } from '../types';
import { DestinationNode } from './destination_node';

const mockUseDestinationStats = jest.fn();

jest.mock('../../../../unit_stats/state_management/use_stats_manager', () => ({
  useDestinationStats: (id: string | undefined) => mockUseDestinationStats(id),
}));

jest.mock('../activity/use_is_awaiting_activity', () => ({
  useIsAwaitingActivity: () => false,
}));

const ELASTICSEARCH_NODE_DATA: DestinationNodeData = {
  title: 'logs-stuff',
  subtitle: 'Auto',
  destinationId: 'es-prod',
  destinationType: 'elasticsearch',
  hasSavedSource: true,
  signals: ['logs'],
  indexCount: 3,
};

const renderNode = (data: DestinationNodeData) =>
  render(
    <ReactFlowProvider>
      <DestinationNode
        {...({ data, selected: false, dragging: false } as NodeProps<DestinationNodeType>)}
      />
    </ReactFlowProvider>
  );

const isShown = (testId: string) => screen.queryByTestId(testId) !== null;

beforeEach(() => {
  mockUseDestinationStats.mockReset();
  mockUseDestinationStats.mockReturnValue(undefined);
});

describe('DestinationNode', () => {
  it('shows the stats footer of an Elasticsearch destination, with its stats', () => {
    mockUseDestinationStats.mockReturnValue({
      status: 'ready',
      stats: {
        eventsRate: 3700,
        eventsTotal: null,
        failed: EMPTY_DESTINATION_FAILED,
        latencyAverage: 0.175,
        series: { bucketMs: 300000, points: [] },
      },
    });

    renderNode(ELASTICSEARCH_NODE_DATA);

    expect(mockUseDestinationStats).toHaveBeenCalledWith('es-prod');
    expect(isShown('streamsCanvasDestinationStats')).toBe(true);
    expect(screen.getByTestId('streamsCanvasDestinationRate').textContent).toBe('3.7k/s');
    expect(screen.getByTestId('streamsCanvasDestinationLatency').textContent).toBe('175ms');
    expect(screen.getByTestId('streamsCanvasDestinationIndexCount').textContent).toBe('3 indices');
  });

  it('does not read the stats of a destination that no source feeds in the saved unit', () => {
    renderNode({ ...ELASTICSEARCH_NODE_DATA, hasSavedSource: false });

    expect(mockUseDestinationStats).toHaveBeenCalledWith(undefined);
    expect(mockUseDestinationStats).not.toHaveBeenCalledWith('es-prod');
    expect(isShown('streamsCanvasDestinationRate')).toBe(false);
  });

  it('shows the stats footer of a remote Elasticsearch destination, without an index count', () => {
    mockUseDestinationStats.mockReturnValue({
      status: 'ready',
      stats: {
        eventsRate: 3700,
        eventsTotal: null,
        failed: EMPTY_DESTINATION_FAILED,
        latencyAverage: 0.175,
        series: { bucketMs: 300000, points: [] },
      },
    });

    renderNode({
      title: 'backup',
      subtitle: 'my-cluster.es.example.com:9243',
      destinationId: 'backup',
      destinationType: REMOTE_ELASTICSEARCH_TYPE,
      hasSavedSource: true,
      signals: ['logs'],
      endpoint: 'https://my-cluster.es.example.com:9243/proxy/',
      remoteIndexNames: ['remote-logs'],
    });

    expect(mockUseDestinationStats).toHaveBeenCalledWith('backup');
    expect(screen.getByTestId('streamsCanvasDestinationRate').textContent).toBe('3.7k/s');
    expect(screen.getByTestId('streamsCanvasDestinationLatency').textContent).toBe('175ms');
    expect(isShown('streamsCanvasDestinationIndexCount')).toBe(false);
  });

  it('shows the stats footer of an S3 destination, without an index count', () => {
    mockUseDestinationStats.mockReturnValue({
      status: 'ready',
      stats: {
        eventsRate: 3700,
        eventsTotal: null,
        failed: EMPTY_DESTINATION_FAILED,
        latencyAverage: 0.175,
        series: { bucketMs: 300000, points: [] },
      },
    });

    renderNode({
      title: 'archive',
      subtitle: 'my-archive',
      destinationId: 'archive',
      destinationType: 's3',
      hasSavedSource: true,
      signals: ['logs'],
      bucket: 'my-archive',
    });

    expect(mockUseDestinationStats).toHaveBeenCalledWith('archive');
    expect(screen.getByTestId('streamsCanvasDestinationRate').textContent).toBe('3.7k/s');
    expect(screen.getByTestId('streamsCanvasDestinationLatency').textContent).toBe('175ms');
    expect(isShown('streamsCanvasDestinationIndexCount')).toBe(false);
  });

  it('still shows the title, the signals and the subtitle', () => {
    renderNode(ELASTICSEARCH_NODE_DATA);

    expect(screen.getByText('logs-stuff')).toBeTruthy();
    expect(screen.getByText('Auto')).toBeTruthy();
    expect(isShown('streamsCanvasDestinationSignalBadge')).toBe(true);
  });

  it('lists the signals as text, in a fixed order, under the name', () => {
    renderNode({ ...ELASTICSEARCH_NODE_DATA, signals: ['docs', 'traces', 'logs', 'metrics'] });

    const badges = screen.getAllByTestId('streamsCanvasDestinationSignalBadge');
    expect(badges.map((badge) => badge.textContent)).toEqual([
      'Logs',
      'Metrics',
      'Traces',
      'Documents',
    ]);
    const signalsRow = screen.getByTestId('streamsCanvasNodeSignals');
    expect(badges.every((badge) => signalsRow.contains(badge))).toBe(true);
    expect(signalsRow.contains(screen.getByTestId('streamsCanvasNodeTitle'))).toBe(false);
  });

  it('shows the icon of the destination type', () => {
    renderNode({ ...ELASTICSEARCH_NODE_DATA, iconType: 'database' });

    expect(isShown('streamsCanvasNodeIcon')).toBe(true);
  });

  it('shows no icon for a node without one', () => {
    renderNode(ELASTICSEARCH_NODE_DATA);

    expect(isShown('streamsCanvasNodeIcon')).toBe(false);
  });

  describe('the index count', () => {
    it.each<[number, string]>([
      [1, '1 index'],
      [3, '3 indices'],
    ])('shows %i as "%s"', (indexCount, expected) => {
      renderNode({ ...ELASTICSEARCH_NODE_DATA, indexCount });

      expect(screen.getByTestId('streamsCanvasDestinationIndexCount').textContent).toBe(expected);
    });

    it('sits under the name, and not in the stats footer', () => {
      renderNode(ELASTICSEARCH_NODE_DATA);

      const indexCount = screen.getByTestId('streamsCanvasDestinationIndexCount');
      expect(screen.getByTestId('streamsCanvasDestinationStats').contains(indexCount)).toBe(false);
      const title = screen.getByTestId('streamsCanvasNodeTitle');
      const elementsInOrder = [
        ...screen.getByTestId('streamsCanvasDestinationNode').querySelectorAll('[data-test-subj]'),
      ];
      expect(elementsInOrder.indexOf(indexCount)).toBe(elementsInOrder.indexOf(title) + 1);
    });

    it('still shows for a destination that no source feeds in the saved unit', () => {
      renderNode({ ...ELASTICSEARCH_NODE_DATA, hasSavedSource: false });

      expect(screen.getByTestId('streamsCanvasDestinationIndexCount').textContent).toBe(
        '3 indices'
      );
    });

    it.each<[string, number | undefined]>([
      ['missing', undefined],
      ['0', 0],
    ])('is not shown when it is %s', (_description, indexCount) => {
      renderNode({ ...ELASTICSEARCH_NODE_DATA, indexCount });

      expect(isShown('streamsCanvasDestinationIndexCount')).toBe(false);
    });
  });

  it('no longer shows the index count as a badge next to the title', () => {
    renderNode(ELASTICSEARCH_NODE_DATA);

    expect(isShown('streamsCanvasDestinationIndexCountBadge')).toBe(false);
  });

  describe('a destination that reports no stats', () => {
    it('shows no footer for a node without a destination type', () => {
      renderNode({ ...ELASTICSEARCH_NODE_DATA, destinationType: undefined });

      expect(isShown('streamsCanvasDestinationStats')).toBe(false);
      expect(mockUseDestinationStats).not.toHaveBeenCalled();
    });

    it('shows no footer for a node without a destination id', () => {
      renderNode({ ...ELASTICSEARCH_NODE_DATA, destinationId: undefined });

      expect(isShown('streamsCanvasDestinationStats')).toBe(false);
      expect(mockUseDestinationStats).not.toHaveBeenCalled();
    });
  });
});
