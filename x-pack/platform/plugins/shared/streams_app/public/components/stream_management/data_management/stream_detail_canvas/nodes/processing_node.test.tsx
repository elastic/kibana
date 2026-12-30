/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import type { Unit } from '../../../../../services/unit_repository';
import type { ProcessingNodeData, ProcessingNode as ProcessingNodeType } from '../types';
import { ProcessingNode } from './processing_node';

const mockUseSlotStats = jest.fn();

jest.mock('../../../../unit_stats/state_management/use_stats_manager', () => ({
  useSlotStats: (args: unknown) => mockUseSlotStats(args),
}));

const mockUnit: Unit = {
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

jest.mock('../state_management', () => ({
  useCanvasPersistedUnit: () => mockUnit,
  useCanvasUnitDefinition: () => mockUnit,
}));

jest.mock('../activity/use_is_awaiting_activity', () => ({
  useIsAwaitingActivity: () => false,
}));

const PIPELINE_NODE_DATA: ProcessingNodeData = {
  ref: { kind: 'pipeline', pipelineId: 'main' },
  title: 'Parse and enrich',
  processorCount: 2,
  editable: true,
  output: 'connect',
};

const ROUTE_NODE_DATA: ProcessingNodeData = {
  ref: { kind: 'route', pipelineId: 'main', routeIndex: 0 },
  title: 'Tag nginx',
  processorCount: 1,
  editable: true,
  output: 'reconnect',
};

const renderNode = (data: ProcessingNodeData) =>
  render(
    <ReactFlowProvider>
      <ProcessingNode
        {...({ data, selected: false, dragging: false } as NodeProps<ProcessingNodeType>)}
      />
    </ReactFlowProvider>
  );

const isShown = (testId: string) => screen.queryByTestId(testId) !== null;

beforeEach(() => {
  mockUseSlotStats.mockReset();
  mockUseSlotStats.mockReturnValue({
    status: 'ready',
    eventsRate: 3700,
    durationAverage: 0.008,
  });
});

describe('ProcessingNode', () => {
  it('shows the stats of a pipeline slot, read from the processors of that slot', () => {
    renderNode(PIPELINE_NODE_DATA);

    expect(mockUseSlotStats).toHaveBeenCalledWith({
      ref: PIPELINE_NODE_DATA.ref,
      processorIds: ['parse', 'enrich'],
    });
    expect(screen.getByTestId('streamsCanvasProcessingNodeRate').textContent).toBe('3.7k/s');
    expect(screen.getByTestId('streamsCanvasProcessingNodeDuration').textContent).toBe('8ms');
    expect(screen.getByTestId('streamsCanvasProcessingNode').getAttribute('title')).toBe(
      'Parse and enrich'
    );
  });

  it('shows the stats of a route slot, read from the processors of that route', () => {
    renderNode(ROUTE_NODE_DATA);

    expect(mockUseSlotStats).toHaveBeenCalledWith({
      ref: ROUTE_NODE_DATA.ref,
      processorIds: ['tag-a'],
    });
    expect(isShown('streamsCanvasProcessingNodeStats')).toBe(true);
  });

  it('keeps its stats area and its accessible name, with no numbers, while nothing is known', () => {
    mockUseSlotStats.mockReturnValue({
      status: 'unknown',
      eventsRate: null,
      durationAverage: null,
    });

    renderNode(PIPELINE_NODE_DATA);

    expect(screen.getByTestId('streamsCanvasProcessingNodeLabel').textContent).toBe(
      'Parse and enrich, 2 processors'
    );
    expect(isShown('streamsCanvasProcessingNodeStats')).toBe(true);
    expect(isShown('streamsCanvasProcessingNodeRate')).toBe(false);
    expect(isShown('streamsCanvasProcessingNodeDuration')).toBe(false);
  });
});
