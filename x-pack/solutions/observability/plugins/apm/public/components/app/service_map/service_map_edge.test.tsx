/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { ServiceMapEdge } from './service_map_edge';
import type { ServiceMapEdgeData } from '../../../../common/service_map';
import {
  FAINT_EDGE_OPACITY,
  MOCK_PRIMARY_COLOR,
  MOCK_DEFAULT_COLOR,
  MOCK_EUI_THEME_FOR_USE_THEME,
} from './constants';
import {
  createServiceMapHoverStore,
  ServiceMapHoverProvider,
  type ServiceMapHoverStore,
} from '../../shared/service_map/service_map_hover_context';

jest.mock('@elastic/eui', () => {
  const original = jest.requireActual('@elastic/eui');
  return {
    ...original,
    useEuiTheme: () => ({
      euiTheme: MOCK_EUI_THEME_FOR_USE_THEME,
      colorMode: 'LIGHT',
    }),
  };
});

const createEdgeProps = (selected: boolean = false) => ({
  id: 'edge-1',
  source: 'node-1',
  target: 'node-2',
  sourceX: 0,
  sourceY: 0,
  targetX: 100,
  targetY: 100,
  sourcePosition: Position.Bottom,
  targetPosition: Position.Top,
  sourceHandleId: undefined,
  targetHandleId: undefined,
  interactionWidth: 20,
  // Style is passed externally based on selection state
  style: selected
    ? { stroke: MOCK_PRIMARY_COLOR, strokeWidth: 2 }
    : { stroke: MOCK_DEFAULT_COLOR, strokeWidth: 1 },
});

function createEdgeData(overrides: Partial<ServiceMapEdgeData> = {}): ServiceMapEdgeData {
  return {
    isBidirectional: false,
    ...overrides,
  };
}

function renderServiceMapEdge(
  data: ServiceMapEdgeData = createEdgeData(),
  selected: boolean = false,
  hoverStore: ServiceMapHoverStore = createServiceMapHoverStore()
) {
  const edgeProps = createEdgeProps(selected);
  return render(
    <ReactFlowProvider>
      <ServiceMapHoverProvider store={hoverStore}>
        <svg>
          <ServiceMapEdge {...edgeProps} data={data} selected={selected} />
        </svg>
      </ServiceMapHoverProvider>
    </ReactFlowProvider>
  );
}

describe('ServiceMapEdge', () => {
  it('renders edge path', () => {
    const { container } = renderServiceMapEdge();
    const path = container.querySelector('path');
    expect(path).toHaveAttribute('data-test-subj', 'serviceMapEdge-edge-1');
    expect(
      container.querySelector('[data-test-subj="serviceMapEdgeInteraction-edge-1-hit"]')
    ).toBeInTheDocument();
  });

  it('renders with default stroke color when not selected', () => {
    const { container } = renderServiceMapEdge();
    const path = container.querySelector('path');
    expect(path).toHaveAttribute('style');
    // The stroke should be mediumShade color (may be hex or rgb depending on browser)
    expect(['rgb(152, 162, 179)', MOCK_DEFAULT_COLOR]).toContain(path?.style.stroke);
  });

  it('renders with primary stroke color when selected', () => {
    const { container } = renderServiceMapEdge(createEdgeData(), true);
    const path = container.querySelector('path');
    expect(path).toHaveAttribute('style');
    // The stroke should be primary color (may be hex or rgb depending on browser)
    expect(['rgb(0, 119, 204)', MOCK_PRIMARY_COLOR]).toContain(path?.style.stroke);
  });

  it('renders with wider stroke when selected', () => {
    const { container } = renderServiceMapEdge(createEdgeData(), true);
    const path = container.querySelector('path');
    // The strokeWidth should be 2 when selected (style passed externally)
    expect(path?.style.strokeWidth).toBe('2');
  });

  it('renders unidirectional edge by default', () => {
    const { container } = renderServiceMapEdge(createEdgeData({ isBidirectional: false }));
    const path = container.querySelector('path');
    expect(path).toBeInTheDocument();
  });

  it('renders bidirectional edge when isBidirectional is true', () => {
    const { container } = renderServiceMapEdge(createEdgeData({ isBidirectional: true }));
    const path = container.querySelector('path');
    expect(path).toBeInTheDocument();
  });

  it('renders in a map without a hover provider, like the contextual map', () => {
    const { container } = render(
      <ReactFlowProvider>
        <svg>
          <ServiceMapEdge {...createEdgeProps(false)} data={createEdgeData()} selected={false} />
        </svg>
      </ReactFlowProvider>
    );

    expect(container.querySelector('path')?.style.opacity).toBe('');
  });

  describe('calls inside an open group', () => {
    const intraGroupData = createEdgeData({ isIntraGroup: true });

    it('is faint by default', () => {
      const { container } = renderServiceMapEdge(intraGroupData);
      expect(container.querySelector('path')?.style.opacity).toBe(String(FAINT_EDGE_OPACITY));
    });

    it('is faint when the highlight is explicitly off', () => {
      const { container } = renderServiceMapEdge(
        createEdgeData({ isIntraGroup: true, isHighlighted: false })
      );
      expect(container.querySelector('path')?.style.opacity).toBe(String(FAINT_EDGE_OPACITY));
    });

    it('is normal when it is highlighted', () => {
      const { container } = renderServiceMapEdge(
        createEdgeData({ isIntraGroup: true, isHighlighted: true }),
        true
      );
      expect(container.querySelector('path')?.style.opacity).toBe('');
    });

    it.each(['node-1', 'node-2'])('is normal while the pointer is on %s', (nodeId) => {
      const hoverStore = createServiceMapHoverStore();
      hoverStore.setHoveredNodeId(nodeId);

      const { container } = renderServiceMapEdge(intraGroupData, false, hoverStore);
      expect(container.querySelector('path')?.style.opacity).toBe('');
    });

    it('is faint while the pointer is on another node', () => {
      const hoverStore = createServiceMapHoverStore();
      hoverStore.setHoveredNodeId('node-3');

      const { container } = renderServiceMapEdge(intraGroupData, false, hoverStore);
      expect(container.querySelector('path')?.style.opacity).toBe(String(FAINT_EDGE_OPACITY));
    });

    it('turns normal and faint again as the pointer enters and leaves a node', () => {
      const hoverStore = createServiceMapHoverStore();
      const { container } = renderServiceMapEdge(intraGroupData, false, hoverStore);

      act(() => hoverStore.setHoveredNodeId('node-1'));
      expect(container.querySelector('path')?.style.opacity).toBe('');

      act(() => hoverStore.setHoveredNodeId(null));
      expect(container.querySelector('path')?.style.opacity).toBe(String(FAINT_EDGE_OPACITY));
    });
  });

  it('keeps the calls that are not inside an open group at full opacity', () => {
    const { container } = renderServiceMapEdge(createEdgeData({ isIntraGroup: false }));
    expect(container.querySelector('path')?.style.opacity).toBe('');
  });

  describe('subscription to the hover of the map', () => {
    const renderWithSubscribeSpy = (data: ServiceMapEdgeData) => {
      const hoverStore = createServiceMapHoverStore();
      const subscribe = jest.spyOn(hoverStore, 'subscribe');
      renderServiceMapEdge(data, false, hoverStore);
      return subscribe;
    };

    it('subscribes a call inside an open group', () => {
      const subscribe = renderWithSubscribeSpy(createEdgeData({ isIntraGroup: true }));

      expect(subscribe).toHaveBeenCalledTimes(1);
    });

    it('does not subscribe a call that is not inside an open group, so the pointer moving costs it nothing', () => {
      const subscribe = renderWithSubscribeSpy(createEdgeData({ isIntraGroup: false }));

      expect(subscribe).not.toHaveBeenCalled();
    });

    it('does not subscribe a call that has no group flag', () => {
      const subscribe = renderWithSubscribeSpy(createEdgeData());

      expect(subscribe).not.toHaveBeenCalled();
    });
  });
});
