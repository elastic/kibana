/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { ServiceMapGraph } from './graph';
import type { ServiceMapNode } from '../../../../common/service_map';
import { MOCK_EUI_THEME, MOCK_EUI_THEME_FOR_USE_THEME } from './constants';

jest.mock('@elastic/eui', () => {
  const original = jest.requireActual('@elastic/eui');
  return {
    ...original,
    useEuiTheme: () => ({ euiTheme: MOCK_EUI_THEME_FOR_USE_THEME }),
  };
});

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

let mockScreenReaderAnnouncementValue = '';
const mockSetScreenReaderAnnouncement = jest.fn();

jest.mock('./use_keyboard_navigation', () => ({
  useKeyboardNavigation: jest.fn(() => ({
    get screenReaderAnnouncement() {
      return mockScreenReaderAnnouncementValue;
    },
    setScreenReaderAnnouncement: mockSetScreenReaderAnnouncement,
  })),
}));

jest.mock('./use_service_map_alerts_tab_href', () =>
  jest.requireActual('./use_service_map_alerts_tab_href.test_mock')
);

jest.mock('@xyflow/react', () => {
  const original = jest.requireActual('@xyflow/react');
  return {
    ...original,
    ReactFlow: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="react-flow">{children}</div>
    ),
    Background: () => <div data-testid="react-flow-background" />,
    Panel: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="react-flow-panel">{children}</div>
    ),
    Controls: ({ children }: { children?: React.ReactNode }) => (
      <div data-testid="react-flow-controls">{children}</div>
    ),
    useNodesState: jest.fn((initialNodes) => [initialNodes, jest.fn()]),
    useEdgesState: jest.fn((initialEdges) => [initialEdges, jest.fn()]),
    useViewportStore: jest.fn((selector: (state: { width: number; height: number }) => unknown) =>
      selector({ width: 1200, height: 600 })
    ),
    useReactFlow: jest.fn(() => ({
      fitView: jest.fn(),
      zoomIn: jest.fn(),
      zoomOut: jest.fn(),
      setCenter: jest.fn(),
      getNodes: jest.fn(() => []),
      getNodesBounds: jest.fn(() => ({ x: 0, y: 0, width: 0, height: 0 })),
    })),
  };
});
jest.mock('./use_edge_highlighting', () => ({
  useEdgeHighlighting: jest.fn(() => ({
    applyEdgeHighlighting: jest.fn((edges) => edges),
    colors: { primary: MOCK_EUI_THEME.colors.primary, default: '#98A2B3' },
    markers: {},
  })),
}));

jest.mock('./use_reduced_motion', () => ({
  useReducedMotion: jest.fn(() => ({
    prefersReducedMotion: false,
    getAnimationDuration: jest.fn((duration) => duration),
  })),
}));

jest.mock('./popover', () => ({
  MapPopover: () => <div data-testid="service-map-popover" />,
}));

jest.mock('../../shared/service_map/layout', () => ({
  applyDagreLayout: jest.fn((nodes) => nodes),
  applyServiceMapLayout: jest.fn((nodes) => nodes),
}));

jest.mock('./service_map_minimap', () => ({
  ServiceMapMinimap: () => <div data-testid="react-flow-minimap" />,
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

describe('ServiceMapGraph - Screen Reader Announcements', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockScreenReaderAnnouncementValue = '';
  });

  it('renders EuiScreenReaderLive with proper ARIA attributes', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} />
      </ReactFlowProvider>
    );

    const liveRegion = screen.getByRole('status');
    expect(liveRegion).toBeInTheDocument();
    expect(liveRegion).toHaveAttribute('aria-live', 'polite');
    expect(liveRegion).toHaveAttribute('aria-atomic', 'true');
  });

  it('renders EuiScreenReaderLive within the service map container', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} />
      </ReactFlowProvider>
    );

    const serviceMapContainer = screen.getByTestId('serviceMapGraph');
    const liveRegion = screen.getByRole('status');

    expect(serviceMapContainer).toContainElement(liveRegion);
  });

  it('displays screen reader instructions with proper ID', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} />
      </ReactFlowProvider>
    );

    const instructions = screen.getByText(/This is an interactive service map/i);
    expect(instructions).toBeInTheDocument();
    expect(instructions).toHaveAttribute('id');
    expect(instructions.getAttribute('id')).toMatch(/^serviceMap/);
  });

  it('links service map container to instructions via aria-describedby', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} />
      </ReactFlowProvider>
    );

    const serviceMapContainer = screen.getByTestId('serviceMapGraph');
    const instructions = screen.getByText(/This is an interactive service map/i);
    const instructionsId = instructions.getAttribute('id');

    expect(serviceMapContainer).toHaveAttribute('aria-describedby', instructionsId);
  });

  it('includes node count in aria-label', () => {
    const nodes = [
      createMockNode('service-1', 'Service One'),
      createMockNode('service-2', 'Service Two'),
      createMockNode('service-3', 'Service Three'),
    ];

    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} nodes={nodes} />
      </ReactFlowProvider>
    );

    const serviceMapContainer = screen.getByTestId('serviceMapGraph');
    expect(serviceMapContainer).toHaveAttribute(
      'aria-label',
      expect.stringContaining('3 services')
    );
  });

  it('has proper role and tabIndex on service map container', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} />
      </ReactFlowProvider>
    );

    const serviceMapContainer = screen.getByTestId('serviceMapGraph');
    expect(serviceMapContainer).toHaveAttribute('role', 'group');
    expect(serviceMapContainer).toHaveAttribute('tabIndex', '0');
  });

  it('instructions contain keyboard navigation guidance', () => {
    render(
      <ReactFlowProvider>
        <ServiceMapGraph {...defaultProps} />
      </ReactFlowProvider>
    );

    const instructions = screen.getByText(/This is an interactive service map/i);
    expect(instructions.textContent).toContain('Tab');
    expect(instructions.textContent).toContain('Arrow keys');
    expect(instructions.textContent).toContain('Enter or Space');
    expect(instructions.textContent).toContain('Escape');
    expect(instructions.textContent).toMatch(/Command K|Control K/);
  });
});
