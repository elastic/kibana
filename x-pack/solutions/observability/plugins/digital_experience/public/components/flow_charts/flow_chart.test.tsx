/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { EdgeTypes, NodeTypes } from '@xyflow/react';
import { FlowChart } from './flow_chart';
import type { FlowChartLink, FlowChartNode } from './types';

interface MockNode {
  id: string;
  type: string;
  data: Record<string, unknown>;
}
interface MockEdge {
  id: string;
  type: string;
  data: Record<string, unknown>;
}

// The canvas needs a browser layout to measure nodes; the mock draws them through the chart's own
// node and edge components so that what the chart passes to them is what is tested.
jest.mock('@xyflow/react', () => {
  const original = jest.requireActual('@xyflow/react');
  return {
    ...original,
    ReactFlow: ({
      nodes,
      edges,
      nodeTypes,
      edgeTypes,
      onNodeClick,
      children,
    }: {
      nodes: MockNode[];
      edges: MockEdge[];
      nodeTypes: NodeTypes;
      edgeTypes: EdgeTypes;
      onNodeClick: (event: unknown, node: MockNode) => void;
      children: React.ReactNode;
    }) => (
      <div data-test-subj="react-flow">
        {nodes.map((node) => {
          const NodeView = nodeTypes[node.type] as React.ComponentType<Record<string, unknown>>;
          return (
            <div
              key={node.id}
              role="presentation"
              onClick={() => onNodeClick({}, node)}
              onKeyDown={() => {}}
            >
              <NodeView id={node.id} data={node.data} />
            </div>
          );
        })}
        <svg>
          {edges.map((edge) => {
            const EdgeView = edgeTypes[edge.type] as React.ComponentType<Record<string, unknown>>;
            return <EdgeView key={edge.id} id={edge.id} data={edge.data} />;
          })}
        </svg>
        {children}
      </div>
    ),
    Handle: () => null,
    BaseEdge: ({ path, style }: { path: string; style: React.CSSProperties }) => (
      <path d={path} style={style} />
    ),
    Controls: () => <div data-test-subj="controls" />,
    MiniMap: () => <div data-test-subj="minimap" />,
  };
});

const nodes: FlowChartNode[] = [
  { id: 'home', label: '/', column: 0, value: 10 },
  { id: 'a', label: '/a', column: 1, value: 6 },
  { id: 'b', label: '/b', column: 1, value: 4 },
  { id: 'out', label: 'Exit', column: 2, value: 7, kind: 'exit' },
];
const links: FlowChartLink[] = [
  { source: 'home', target: 'a', value: 6 },
  { source: 'home', target: 'b', value: 4 },
  { source: 'a', target: 'out', value: 3 },
  { source: 'b', target: 'out', value: 4 },
];

describe('FlowChart', () => {
  it('renders a labelled node per entry with its value and share of the first column', () => {
    render(<FlowChart nodes={nodes} links={links} aria-label="Flow" />);
    expect(screen.getByRole('group', { name: 'Flow' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '/a: 6 • 60%' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Exit: 7 • 70%' })).toBeInTheDocument();
  });

  it('draws a ribbon per link with its thickness and a title, many links into one node included', () => {
    render(<FlowChart nodes={nodes} links={links} aria-label="Flow" />);
    const ribbons = screen.getAllByTestId('flowChartsRibbon');
    expect(ribbons).toHaveLength(4);
    expect(screen.getByText('/a to Exit: 3')).toBeInTheDocument();
    expect(screen.getByText('/b to Exit: 4')).toBeInTheDocument();
  });

  it('calls onNodeClick on click and on Enter or Space of a focusable node', () => {
    const onNodeClick = jest.fn();
    render(<FlowChart nodes={nodes} links={links} onNodeClick={onNodeClick} aria-label="Flow" />);
    const node = screen.getByRole('button', { name: '/b: 4 • 40%' });
    expect(node).toHaveAttribute('tabindex', '0');
    fireEvent.click(node);
    fireEvent.keyDown(node, { key: 'Enter' });
    fireEvent.keyDown(node, { key: ' ' });
    fireEvent.keyDown(node, { key: 'x' });
    expect(onNodeClick.mock.calls).toEqual([['b'], ['b'], ['b']]);
  });

  it('shows column titles that do not respond to clicks, and the minimap on request', () => {
    const onNodeClick = jest.fn();
    const { rerender } = render(
      <FlowChart
        nodes={nodes}
        links={links}
        columnLabels={['Start', 'Step 1']}
        onNodeClick={onNodeClick}
        aria-label="Flow"
      />
    );
    fireEvent.click(screen.getByText('Step 1'));
    expect(onNodeClick).not.toHaveBeenCalled();
    expect(screen.queryByTestId('minimap')).not.toBeInTheDocument();
    rerender(<FlowChart nodes={nodes} links={links} showMiniMap aria-label="Flow" />);
    expect(screen.getByTestId('minimap')).toBeInTheDocument();
  });

  it('uses the formatters it is given', () => {
    render(
      <FlowChart
        nodes={nodes}
        links={links}
        formatValue={(value) => `n${value}`}
        formatPercent={() => 'p'}
        aria-label="Flow"
      />
    );
    expect(screen.getByRole('button', { name: '/a: n6 • p' })).toBeInTheDocument();
  });
});
