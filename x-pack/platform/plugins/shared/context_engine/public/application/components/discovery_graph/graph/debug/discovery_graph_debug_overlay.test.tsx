/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { ReactFlowProvider } from '@xyflow/react';
import React from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../../settings/defaults';
import { DiscoveryGraphSettingsProvider } from '../../settings/settings_context';
import type { DebugSettings, DiscoveryGraphSettings, GeometrySettings } from '../../settings/types';
import type { RenderedNode } from '../../types';
import { getShapeInnerRadiusRatio } from '../shapes/shape_path';
import { DiscoveryGraphDebugOverlay } from './discovery_graph_debug_overlay';

type Transform = [number, number, number];

const mockTransform: Transform = [0, 0, 0.5];

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useStore: (selector: (state: { transform: Transform }) => unknown) =>
      selector({ transform: mockTransform }),
    ViewportPortal: ({ children }: { children?: React.ReactNode }) => (
      <div data-test-subj="mockDiscoveryGraphViewportPortal">{children}</div>
    ),
    Panel: ({ children }: { children?: React.ReactNode }) => (
      <div data-test-subj="mockDiscoveryGraphDebugPanel">{children}</div>
    ),
  };
});

const withDebugSettings = (debug: Partial<DebugSettings>): DiscoveryGraphSettings => ({
  ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
  debug: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.debug, ...debug },
});

interface SettingsOverrides {
  debug?: Partial<DebugSettings>;
  geometry?: Partial<GeometrySettings>;
}

const withSettings = ({ debug, geometry }: SettingsOverrides): DiscoveryGraphSettings => ({
  ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
  geometry: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry, ...geometry },
  debug: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.debug, ...debug },
});

const createDiscoveryNode = (
  overrides: Partial<RenderedNode['node']> = {}
): RenderedNode['node'] => ({
  id: 'fact',
  level: 'group',
  key: 'fact',
  label: 'Facts',
  count: 10,
  cx: 500,
  cy: 500,
  r: 120,
  ...overrides,
});

const createRenderedNode = (overrides: Partial<RenderedNode> = {}): RenderedNode => ({
  node: createDiscoveryNode(overrides.node),
  isContainer: false,
  isSelected: false,
  ...overrides,
});

const renderOverlay = (
  renderedNodes: readonly RenderedNode[],
  initialSettings?: DiscoveryGraphSettings
) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ReactFlowProvider>
          <DiscoveryGraphSettingsProvider initialSettings={initialSettings}>
            <DiscoveryGraphDebugOverlay renderedNodes={renderedNodes} />
          </DiscoveryGraphSettingsProvider>
        </ReactFlowProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('DiscoveryGraphDebugOverlay', () => {
  it('returns null when every debug flag is off', () => {
    const { container } = renderOverlay([createRenderedNode()]);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders node outline circles when outlines is enabled', () => {
    renderOverlay([createRenderedNode()], withDebugSettings({ outlines: true }));
    const outlines = screen.getByTestId('contextDiscoveryGraphDebugOutlines');
    expect(outlines.querySelectorAll('circle')).toHaveLength(1);
  });

  it('does not render inner circles when innerCircles is disabled', () => {
    renderOverlay(
      [createRenderedNode()],
      withDebugSettings({ innerCircles: false, outlines: true })
    );
    expect(screen.queryByTestId('contextDiscoveryGraphDebugInnerCircles')).not.toBeInTheDocument();
  });

  it('renders inner circles only for group and type nodes when innerCircles is enabled', () => {
    const nodes = [
      createRenderedNode({ node: createDiscoveryNode({ id: 'g1', level: 'group', key: 'fact' }) }),
      createRenderedNode({
        node: createDiscoveryNode({ id: 't1', level: 'type', key: 'fact.user', parentId: 'g1' }),
      }),
      createRenderedNode({
        node: createDiscoveryNode({ id: 'k1', level: 'ki', key: 'idx:1', parentId: 't1', r: 8 }),
      }),
    ];
    renderOverlay(
      nodes,
      withSettings({
        debug: { innerCircles: true },
        geometry: { shapes: { group: 'circle', type: 'circle', ki: 'circle' } },
      })
    );
    const innerCircles = screen.getByTestId('contextDiscoveryGraphDebugInnerCircles');
    expect(innerCircles.querySelectorAll('circle')).toHaveLength(2);
  });

  it('uses shape inner radius ratio for inner circle r attribute', () => {
    const nodeR = 100;
    const groupNode = createRenderedNode({
      node: createDiscoveryNode({ id: 'g1', level: 'group', key: 'fact', r: nodeR }),
    });
    const hexRatio = getShapeInnerRadiusRatio('hexagon');
    renderOverlay(
      [groupNode],
      withSettings({
        debug: { innerCircles: true },
        geometry: { shapes: { group: 'hexagon', type: 'blob', ki: 'circle' } },
      })
    );
    const circle = screen
      .getByTestId('contextDiscoveryGraphDebugInnerCircles')
      .querySelector('circle');
    expect(circle).not.toBeNull();
    if (circle === null) {
      return;
    }
    expect(Number(circle.getAttribute('r'))).toBeCloseTo(nodeR * hexRatio, 10);
    expect(Number(circle.getAttribute('r'))).toBeLessThan(nodeR);
  });

  it('draws inner circle with r equal to node r when shape is circle', () => {
    const nodeR = 120;
    renderOverlay(
      [createRenderedNode({ node: createDiscoveryNode({ level: 'group', r: nodeR }) })],
      withSettings({
        debug: { innerCircles: true },
        geometry: { shapes: { group: 'circle', type: 'circle', ki: 'circle' } },
      })
    );
    const circle = screen
      .getByTestId('contextDiscoveryGraphDebugInnerCircles')
      .querySelector('circle');
    expect(circle).not.toBeNull();
    if (circle === null) {
      return;
    }
    expect(Number(circle.getAttribute('r'))).toBe(nodeR);
  });

  it('renders world bounds when worldBounds is enabled', () => {
    renderOverlay([], withDebugSettings({ worldBounds: true }));
    expect(screen.getByTestId('contextDiscoveryGraphDebugWorldBounds')).toBeInTheDocument();
    expect(screen.getByText('world 2000x2000')).toBeInTheDocument();
  });

  it('shows node id and radius when nodeInfo is enabled', () => {
    renderOverlay(
      [
        createRenderedNode({
          node: createDiscoveryNode({ level: 'group', key: 'fact', r: 412.34 }),
        }),
      ],
      withDebugSettings({ nodeInfo: true })
    );
    expect(screen.getByText('group:fact r=412.3')).toBeInTheDocument();
  });

  it('shows zoom and node counts when stats is enabled', () => {
    const nodes = [
      createRenderedNode({ node: createDiscoveryNode({ id: 'g1', level: 'group', key: 'fact' }) }),
      createRenderedNode({
        node: createDiscoveryNode({ id: 'g2', level: 'group', key: 'entity' }),
      }),
      createRenderedNode({
        node: createDiscoveryNode({ id: 't1', level: 'type', key: 'fact.user', parentId: 'g1' }),
      }),
      createRenderedNode({
        node: createDiscoveryNode({
          id: 'k1',
          level: 'ki',
          key: 'idx:1',
          parentId: 't1',
          r: 8,
        }),
      }),
    ];
    renderOverlay(nodes, withDebugSettings({ stats: true }));
    expect(screen.getByTestId('contextDiscoveryGraphDebugStats')).toBeInTheDocument();
    expect(screen.getByText('Zoom: 0.500')).toBeInTheDocument();
    expect(screen.getByText('Nodes: 4 (2 group / 1 type / 1 ki)')).toBeInTheDocument();
  });
});
