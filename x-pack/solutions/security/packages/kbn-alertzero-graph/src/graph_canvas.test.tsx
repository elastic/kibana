/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { NodeProps } from '@xyflow/react';
import { GraphCanvas } from './graph_canvas';
import type { GraphCanvasProps } from './graph_canvas';
import type { CanvasEdge, CanvasNode } from './types';

const AlertNode = ({ data }: NodeProps) => (
  <div data-test-subj="alertNode">{String(data.title)}</div>
);
const ProposalNode = ({ data }: NodeProps) => (
  <div data-test-subj="proposalNode">{String(data.title)}</div>
);

const nodes: CanvasNode[] = [
  { id: 'alert-1', type: 'alert', data: { title: 'Alert one' } },
  { id: 'proposal-1', type: 'proposal', data: { title: 'Proposal one' } },
  { id: 'alert-2', type: 'alert', data: { title: 'Alert two' } },
];

const edges: CanvasEdge[] = [
  { id: 'e1', source: 'alert-1', target: 'proposal-1', state: 'completed' },
  { id: 'e2', source: 'proposal-1', target: 'alert-2', state: 'skipped', label: 'Not taken' },
];

const renderCanvas = (props: Partial<GraphCanvasProps> = {}) =>
  render(
    <EuiProvider>
      <GraphCanvas
        nodes={nodes}
        edges={edges}
        nodeTypes={{ alert: AlertNode, proposal: ProposalNode }}
        getNodeSize={() => ({ width: 120, height: 48 })}
        {...props}
      />
    </EuiProvider>
  );

describe('<GraphCanvas />', () => {
  it('renders each node with the component registered for its type', async () => {
    renderCanvas();

    await waitFor(() => expect(screen.getAllByTestId('alertNode')).toHaveLength(2));
    expect(screen.getAllByTestId('proposalNode')).toHaveLength(1);
    expect(screen.getByText('Proposal one')).toBeInTheDocument();
  });

  it('renders a dashed edge for state skipped and a solid one for completed', async () => {
    const { container } = renderCanvas();

    await waitFor(() =>
      expect(container.querySelectorAll('[data-edge-state]').length).toBeGreaterThanOrEqual(2)
    );

    const completed = container.querySelector('[data-edge-state="completed"]');
    const skipped = container.querySelector('[data-edge-state="skipped"]');

    expect(completed).not.toBeNull();
    expect(skipped).not.toBeNull();
    expect(completed?.getAttribute('stroke-dasharray') ?? '').toBe('');
    expect(skipped?.getAttribute('stroke-dasharray') ?? '').not.toBe('');
  });

  it('renders the edge label', async () => {
    renderCanvas();

    expect(await screen.findByText('Not taken')).toBeInTheDocument();
  });

  it('an edge with showArrow false has no arrowhead', async () => {
    const { container } = renderCanvas({
      edges: [
        { id: 'e1', source: 'alert-1', target: 'proposal-1', showArrow: false },
        { id: 'e2', source: 'proposal-1', target: 'alert-2' },
      ],
    });

    await waitFor(() =>
      expect(container.querySelectorAll('[data-edge-state]').length).toBeGreaterThanOrEqual(2)
    );
    const [first, second] = Array.from(container.querySelectorAll('[data-edge-state]'));

    expect(first.getAttribute('marker-end')).toBeNull();
    expect(second.getAttribute('marker-end')).not.toBeNull();
  });

  it('an edge without showArrow still has an arrowhead', async () => {
    const { container } = renderCanvas();

    await waitFor(() =>
      expect(container.querySelectorAll('[data-edge-state]').length).toBeGreaterThanOrEqual(2)
    );
    const paths = Array.from(container.querySelectorAll('[data-edge-state]'));

    expect(paths.every((path) => (path.getAttribute('marker-end') ?? '') !== '')).toBe(true);
  });

  it('passes rankSeparation to the layout', async () => {
    const chain: CanvasEdge[] = [{ id: 'e1', source: 'alert-1', target: 'proposal-1' }];
    const getX = (container: HTMLElement) => {
      const [first, second] = ['alert-1', 'proposal-1'].map((id) =>
        container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)
      );
      const x = (element: HTMLElement | null) =>
        Number(/translate\((-?[\d.]+)px/.exec(element?.style.transform ?? '')?.[1]);
      return x(second) - x(first);
    };

    const narrow = renderCanvas({ edges: chain, nodes: nodes.slice(0, 2), rankSeparation: 16 });
    await waitFor(() => expect(getX(narrow.container)).not.toBeNaN());
    const narrowDistance = getX(narrow.container);
    narrow.unmount();

    const wide = renderCanvas({ edges: chain, nodes: nodes.slice(0, 2), rankSeparation: 160 });
    await waitFor(() => expect(getX(wide.container)).not.toBeNaN());

    expect(narrowDistance).toBe(120 + 16);
    expect(getX(wide.container)).toBe(120 + 160);
  });

  it('marks highlightedNodeIds', async () => {
    const { container } = renderCanvas({ highlightedNodeIds: ['proposal-1'] });

    await waitFor(() =>
      expect(container.querySelectorAll('[data-highlighted="true"]')).toHaveLength(1)
    );

    const highlighted = container.querySelector('[data-highlighted="true"]');
    expect(highlighted?.querySelector('[data-test-subj="proposalNode"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-highlighted="false"]')).toHaveLength(2);
  });

  it('highlights only edges between two highlighted nodes', async () => {
    const { container } = renderCanvas({ highlightedNodeIds: ['alert-1', 'proposal-1'] });

    await waitFor(() =>
      expect(container.querySelectorAll('[data-edge-highlighted="true"]')).toHaveLength(1)
    );
    expect(
      container.querySelector('[data-edge-highlighted="true"]')?.getAttribute('data-edge-state')
    ).toBe('completed');
  });

  it('renders the minimap only when interactive and showMinimap are set', async () => {
    const { rerender } = renderCanvas({ showMinimap: true, interactive: true });
    expect(await screen.findByTestId('alertzeroGraphMinimap')).toBeInTheDocument();

    rerender(
      <EuiProvider>
        <GraphCanvas
          nodes={nodes}
          edges={edges}
          nodeTypes={{ alert: AlertNode, proposal: ProposalNode }}
          getNodeSize={() => ({ width: 120, height: 48 })}
          showMinimap
          interactive={false}
        />
      </EuiProvider>
    );

    await waitFor(() => expect(screen.queryByTestId('alertzeroGraphMinimap')).toBeNull());
  });

  it('renders no nodes for an empty graph', () => {
    const { container } = renderCanvas({ nodes: [], edges: [] });

    expect(container.querySelectorAll('.react-flow__node')).toHaveLength(0);
  });

  it('renders zoom controls only when interactive', async () => {
    const { rerender } = renderCanvas({ interactive: false });
    expect(screen.queryByLabelText('Zoom in')).toBeNull();

    rerender(
      <EuiProvider>
        <GraphCanvas
          nodes={nodes}
          edges={edges}
          nodeTypes={{ alert: AlertNode, proposal: ProposalNode }}
          getNodeSize={() => ({ width: 120, height: 48 })}
          interactive
        />
      </EuiProvider>
    );

    expect(await screen.findByLabelText('Zoom in')).toBeInTheDocument();
  });
});
