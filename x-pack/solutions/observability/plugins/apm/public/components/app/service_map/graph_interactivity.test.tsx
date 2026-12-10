/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { ServiceMapGraph } from './graph';
import { useIsServiceMapCallHovered } from '../../shared/service_map/service_map_hover_context';
import type { ServiceMapNode } from '../../../../common/service_map';
import { MOCK_EUI_THEME, MOCK_EUI_THEME_FOR_USE_THEME } from './constants';

jest.mock('@elastic/eui', () => {
  const original = jest.requireActual('@elastic/eui');
  return {
    ...original,
    useEuiTheme: () => ({ euiTheme: MOCK_EUI_THEME_FOR_USE_THEME }),
  };
});

jest.mock('./use_keyboard_navigation', () => ({
  useKeyboardNavigation: jest.fn(() => ({
    screenReaderAnnouncement: '',
    setScreenReaderAnnouncement: jest.fn(),
  })),
}));

jest.mock('./use_service_map_alerts_tab_href', () =>
  jest.requireActual('./use_service_map_alerts_tab_href.test_mock')
);

const mockReactFlow = jest.fn<void, [Record<string, unknown>]>();

// What React Flow's `getNodes` returns: the nodes the map last rendered.
let mockGetNodes: () => ServiceMapNode[] = () => [];

const mockSlideNodes = jest.fn();
const mockFinishSlide = jest.fn();
jest.mock('./use_node_slide_animation', () => ({
  useNodeSlideAnimation: () => ({ slideNodes: mockSlideNodes, finishSlide: mockFinishSlide }),
}));

// Rendered inside the mocked ReactFlow, so it is under the graph's own hover provider.
let mockReactFlowProbe: React.ReactNode = null;

jest.mock('@xyflow/react', () => {
  const original = jest.requireActual('@xyflow/react');
  return {
    ...original,
    ReactFlow: (props: Record<string, unknown>) => {
      mockReactFlow(props);
      return (
        <div data-test-subj="react-flow">
          {mockReactFlowProbe}
          {props.children as React.ReactNode}
        </div>
      );
    },
    Background: () => <div data-test-subj="react-flow-background" />,
    Panel: ({ children }: { children?: React.ReactNode }) => (
      <div data-test-subj="serviceMapOptionsPanelHost">{children}</div>
    ),
    Controls: ({ children }: { children?: React.ReactNode }) => (
      <div data-test-subj="serviceMapControls">{children}</div>
    ),
    useNodesState: jest.fn((initialNodes: unknown) => [initialNodes, jest.fn(), jest.fn()]),
    useEdgesState: jest.fn((initialEdges: unknown) => [initialEdges, jest.fn(), jest.fn()]),
    useStore: jest.fn((selector: (state: { width: number; height: number }) => unknown) =>
      selector({ width: 1200, height: 600 })
    ),
    useReactFlow: jest.fn(() => ({
      fitView: jest.fn(),
      zoomIn: jest.fn(),
      zoomOut: jest.fn(),
      setCenter: jest.fn(),
      getNodes: jest.fn(() => mockGetNodes()),
      getNodesBounds: jest.fn(() => ({ x: 0, y: 0, width: 0, height: 0 })),
    })),
  };
});

jest.mock('./use_edge_highlighting', () => ({
  useEdgeHighlighting: jest.fn(() => ({
    applyEdgeHighlighting: jest.fn((edges: unknown) => edges),
    colors: { primary: MOCK_EUI_THEME.colors.primary, default: '#98A2B3' },
    markers: {},
  })),
}));

jest.mock('./use_reduced_motion', () => ({
  useReducedMotion: jest.fn(() => ({
    prefersReducedMotion: false,
    getAnimationDuration: jest.fn((duration: number) => duration),
  })),
}));

jest.mock('./popover', () => ({
  MapPopover: () => <div data-testid="service-map-popover" />,
}));

jest.mock('../../shared/service_map/layout', () => ({
  applyDagreLayout: jest.fn((nodes: unknown) => nodes),
  applyServiceMapLayout: jest.fn((nodes: unknown) => nodes),
}));

jest.mock('./service_map_minimap', () => ({
  ServiceMapMinimap: () => <div data-testid="react-flow-minimap" />,
}));

jest.mock('./service_map_diagnostic_button', () => ({
  ServiceMapDiagnosticButton: () => <div data-test-subj="serviceMapDiagnosticButton" />,
}));

jest.mock('../../../context/apm_plugin/use_apm_plugin_context', () => ({
  useApmPluginContext: () => ({
    core: {
      docLinks: {
        links: {
          apm: {
            supportedServiceMaps: 'https://example.com/docs',
            supportedServiceMapsLegend: 'https://example.com/docs#service-maps-legend',
          },
        },
      },
    },
  }),
}));

const createMockNode = (id: string, label: string): ServiceMapNode => ({
  id,
  position: { x: 100, y: 100 },
  data: {
    id,
    label,
    agentName: 'java',
    'service.name': label,
    isService: true,
    isGrouped: false,
    groupedConnections: [],
    count: 1,
  },
  type: 'service',
});

const defaultProps = {
  height: 600,
  nodes: [createMockNode('service-1', 'Service One')],
  edges: [],
  environment: 'production' as const,
  kuery: '',
  start: '2024-01-01T00:00:00Z',
  end: '2024-01-01T01:00:00Z',
};

describe('ServiceMapGraph interactivity', () => {
  beforeEach(() => {
    mockReactFlow.mockClear();
  });

  it('wires click/drag handlers into ReactFlow and marks nodes draggable/focusable when interactive', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} isInteractive />
      </ReactFlowProvider>
    );

    const lastProps = mockReactFlow.mock.calls.at(-1)?.[0];
    expect(typeof lastProps?.onNodesChange).toBe('function');
    expect(typeof lastProps?.onEdgesChange).toBe('function');
    expect(typeof lastProps?.onNodeClick).toBe('function');
    expect(typeof lastProps?.onNodeMouseEnter).toBe('function');
    expect(typeof lastProps?.onNodeMouseLeave).toBe('function');
    expect(typeof lastProps?.onEdgeClick).toBe('function');
    expect(typeof lastProps?.onPaneClick).toBe('function');
    expect(typeof lastProps?.onMoveStart).toBe('function');
    expect(typeof lastProps?.onNodeDragStart).toBe('function');
    expect(typeof lastProps?.onNodeDragStop).toBe('function');
    expect(lastProps?.nodesDraggable).toBe(true);
    expect(lastProps?.nodesFocusable).toBe(true);
  });

  it('omits click/drag handlers from ReactFlow and disables dragging/focus when not interactive', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} isInteractive={false} />
      </ReactFlowProvider>
    );

    const lastProps = mockReactFlow.mock.calls.at(-1)?.[0];
    expect(lastProps?.onNodesChange).toBeUndefined();
    expect(lastProps?.onEdgesChange).toBeUndefined();
    expect(lastProps?.onNodeClick).toBeUndefined();
    expect(lastProps?.onNodeMouseEnter).toBeUndefined();
    expect(lastProps?.onNodeMouseLeave).toBeUndefined();
    expect(lastProps?.onEdgeClick).toBeUndefined();
    expect(lastProps?.onPaneClick).toBeUndefined();
    expect(lastProps?.onMoveStart).toBeUndefined();
    expect(lastProps?.onNodeDragStart).toBeUndefined();
    expect(lastProps?.onNodeDragStop).toBeUndefined();
    expect(lastProps?.nodesDraggable).toBe(false);
    expect(lastProps?.nodesFocusable).toBe(false);
  });

  describe('dragging and dropping nodes', () => {
    const measured = { width: 100, height: 50 };
    const dropped = { ...createMockNode('service-1', 'Service One'), measured };
    const overlapped = {
      ...createMockNode('service-2', 'Service Two'),
      position: { x: 158, y: 120 },
      measured,
    };

    type NodeDragHandler = (event: unknown, node: ServiceMapNode, nodes: ServiceMapNode[]) => void;
    const getDragHandler = (name: 'onNodeDragStart' | 'onNodeDragStop') =>
      mockReactFlow.mock.calls.at(-1)?.[0]?.[name] as NodeDragHandler;

    const renderGraph = () =>
      render(
        <ReactFlowProvider>
          <ServiceMapGraph {...defaultProps} nodes={[dropped, overlapped]} isInteractive />
        </ReactFlowProvider>
      );

    beforeEach(() => {
      mockSlideNodes.mockClear();
      mockFinishSlide.mockClear();
    });

    afterEach(() => {
      mockGetNodes = () => [];
    });

    it('slides the node that a dropped node overlaps out of the way, and keeps the dropped node where it was dropped', () => {
      renderGraph();
      // React Flow has not rendered the end of the drag yet, so the map has the dropped node elsewhere.
      mockGetNodes = () => [{ ...dropped, position: { x: 0, y: 400 } }, overlapped];

      act(() => getDragHandler('onNodeDragStop')({}, dropped, [dropped]));

      // Pushed away along the line between the centres, until it is 16 px clear of the dropped node
      expect(mockSlideNodes).toHaveBeenCalledTimes(1);
      expect(mockSlideNodes).toHaveBeenCalledWith(
        new Map([['service-2', { from: { x: 158, y: 120 }, to: { x: 216, y: 140 } }]])
      );
    });

    it('slides no node when every node of a dragged selection is dropped', () => {
      renderGraph();
      mockGetNodes = () => [dropped, overlapped];

      act(() => getDragHandler('onNodeDragStop')({}, dropped, [dropped, overlapped]));

      expect(mockSlideNodes).toHaveBeenCalledWith(new Map());
    });

    it('puts the nodes that are still sliding in place when a drag starts, except the dragged ones', () => {
      renderGraph();

      act(() => getDragHandler('onNodeDragStart')({}, dropped, [dropped]));

      expect(mockFinishSlide).toHaveBeenCalledWith(new Set(['service-1']));
    });
  });

  describe('hover of the calls inside an open group', () => {
    const serviceOne = createMockNode('service-1', 'Service One');
    const serviceTwo = createMockNode('service-2', 'Service Two');

    const HoverProbe = () => {
      const isHovered = useIsServiceMapCallHovered('service-1', 'service-2');
      return <span data-test-subj="hoverProbe">{String(isHovered)}</span>;
    };

    const renderGraph = ({
      nodes,
      isInteractive = true,
    }: {
      nodes: ServiceMapNode[];
      isInteractive?: boolean;
    }) => (
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} nodes={nodes} isInteractive={isInteractive} />
      </ReactFlowProvider>
    );

    const hoverServiceOne = () => {
      const { onNodeMouseEnter } = mockReactFlow.mock.calls.at(-1)?.[0] ?? {};
      act(() => {
        (onNodeMouseEnter as (event: unknown, node: ServiceMapNode) => void)({}, serviceOne);
      });
    };

    beforeEach(() => {
      mockReactFlowProbe = <HoverProbe />;
    });

    afterEach(() => {
      mockReactFlowProbe = null;
    });

    it('follows the pointer entering and leaving a service', () => {
      const { getByTestId } = render(renderGraph({ nodes: [serviceOne, serviceTwo] }));
      expect(getByTestId('hoverProbe')).toHaveTextContent('false');

      hoverServiceOne();
      expect(getByTestId('hoverProbe')).toHaveTextContent('true');

      const { onNodeMouseLeave } = mockReactFlow.mock.calls.at(-1)?.[0] ?? {};
      act(() => {
        (onNodeMouseLeave as () => void)();
      });
      expect(getByTestId('hoverProbe')).toHaveTextContent('false');
    });

    it('clears the hover when the hovered service goes away, and does not bring it back', () => {
      const { getByTestId, rerender } = render(renderGraph({ nodes: [serviceOne, serviceTwo] }));
      hoverServiceOne();
      expect(getByTestId('hoverProbe')).toHaveTextContent('true');

      // For example, its group closes under the pointer: no mouse leave comes.
      rerender(renderGraph({ nodes: [serviceTwo] }));
      expect(getByTestId('hoverProbe')).toHaveTextContent('false');

      rerender(renderGraph({ nodes: [serviceOne, serviceTwo] }));
      expect(getByTestId('hoverProbe')).toHaveTextContent('false');
    });

    it('clears the hover when the map stops being interactive', () => {
      const { getByTestId, rerender } = render(renderGraph({ nodes: [serviceOne, serviceTwo] }));
      hoverServiceOne();
      expect(getByTestId('hoverProbe')).toHaveTextContent('true');

      rerender(renderGraph({ nodes: [serviceOne, serviceTwo], isInteractive: false }));

      expect(getByTestId('hoverProbe')).toHaveTextContent('false');
    });
  });
});
