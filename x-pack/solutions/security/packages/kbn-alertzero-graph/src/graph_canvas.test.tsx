/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { NodeProps } from '@xyflow/react';
import { ASIDE_GAP } from './constants';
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

  describe('asides (side notes)', () => {
    const asideNodes: CanvasNode[] = [
      { id: 'alert-1', type: 'alert', data: { title: 'Alert one' } },
      { id: 'proposal-1', type: 'proposal', data: { title: 'Proposal one' } },
      { id: 'note', type: 'alert', data: { title: 'Note' }, asideOf: 'proposal-1' },
    ];
    const asideEdges: CanvasEdge[] = [
      { id: 'flow', source: 'alert-1', target: 'proposal-1', state: 'completed' },
      { id: 'context', source: 'proposal-1', target: 'note', state: 'completed' },
    ];

    const handlesOf = (container: HTMLElement, nodeId: string) =>
      Array.from(
        container.querySelectorAll(`.react-flow__node[data-id="${nodeId}"] .react-flow__handle`)
      ).map((handle) => ({
        type: handle.classList.contains('source') ? 'source' : 'target',
        id: handle.getAttribute('data-handleid'),
        position: handle.getAttribute('data-handlepos'),
      }));

    const renderAside = async (props: Partial<GraphCanvasProps> = {}) => {
      const utils = renderCanvas({ nodes: asideNodes, edges: asideEdges, ...props });
      await waitFor(() =>
        expect(
          utils.container.querySelectorAll('[data-test-subj="alertzeroGraphEdge"]')
        ).toHaveLength(2)
      );
      return utils;
    };
    const topOf = (container: HTMLElement, id: string) =>
      Number(
        /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(
          container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)?.style
            .transform ?? ''
        )?.[2]
      );
    const edgeOf = (container: HTMLElement, id: string) =>
      container.querySelector(
        `[data-testid="rf__edge-${id}"] [data-test-subj="alertzeroGraphEdge"]`
      );

    it('draws the edge to the aside straight, dotted and without an arrowhead', async () => {
      const { container } = await renderAside();
      const context = edgeOf(container, 'context');

      expect(context?.getAttribute('data-edge-aside')).toBe('true');
      expect(context?.getAttribute('marker-end')).toBeNull();
      expect(context?.getAttribute('stroke-dasharray')).toBe('2 6');
    });

    it('draws the edges to several asides of one anchor as single straight segments, not stepped paths', async () => {
      const { container } = renderCanvas({
        nodes: [
          ...asideNodes,
          { id: 'note-2', type: 'alert', data: { title: 'Note two' }, asideOf: 'proposal-1' },
        ],
        edges: [...asideEdges, { id: 'context-2', source: 'proposal-1', target: 'note-2' }],
      });

      await waitFor(() =>
        expect(container.querySelectorAll('[data-test-subj="alertzeroGraphEdge"]')).toHaveLength(3)
      );
      // The notes stand side by side, so the lines are not vertical: a stepped path would bend.
      ['context', 'context-2'].forEach((id) => {
        const path = edgeOf(container, id)?.getAttribute('d') ?? '';
        const [, fromX, , toX] =
          /^M\s*(-?[\d.]+),(-?[\d.]+)\s*L\s*(-?[\d.]+),(-?[\d.]+)$/.exec(path) ?? [];

        expect(path).toMatch(/^M[^LQ]*L[^LQ]*$/);
        expect(fromX).not.toBe(toX);
      });
    });

    it('keeps the aside edge dotted whatever its state, and an arrow request does not bring the head back', async () => {
      const { container } = await renderAside({
        edges: [asideEdges[0], { ...asideEdges[1], state: 'skipped', showArrow: true }],
      });
      const context = edgeOf(container, 'context');

      expect(context?.getAttribute('stroke-dasharray')).toBe('2 6');
      expect(context?.getAttribute('marker-end')).toBeNull();
    });

    it('draws the aside edge from the top of the anchor up to the aside, vertically', async () => {
      const { container } = await renderAside();
      const path = edgeOf(container, 'context')?.getAttribute('d') ?? '';
      const [, fromX, fromY, toX, toY] =
        /^M\s*(-?[\d.]+),(-?[\d.]+)\s*L\s*(-?[\d.]+),(-?[\d.]+)$/.exec(path) ?? [];
      const anchorTop = topOf(container, 'proposal-1');

      expect(anchorTop).not.toBeNaN();
      expect(fromX).toBe(toX);
      expect(Number(fromY)).toBe(anchorTop);
      expect(Number(toY)).toBeLessThan(anchorTop);
    });

    it('leaves the other edges as they are', async () => {
      const { container } = await renderAside();
      const flow = edgeOf(container, 'flow');

      expect(flow?.getAttribute('data-edge-aside')).toBe('false');
      expect(flow?.getAttribute('marker-end')).not.toBeNull();
      expect(flow?.getAttribute('stroke-dasharray') ?? '').toBe('');
    });

    it('gives the anchor an extra Top source handle with the id aside, and only when it has an aside', async () => {
      const { container } = await renderAside();

      expect(handlesOf(container, 'proposal-1')).toEqual(
        expect.arrayContaining([
          { type: 'target', id: null, position: 'left' },
          { type: 'source', id: null, position: 'right' },
          { type: 'source', id: 'aside', position: 'top' },
        ])
      );
      expect(handlesOf(container, 'proposal-1')).toHaveLength(3);
      expect(handlesOf(container, 'alert-1')).toEqual([
        { type: 'target', id: null, position: 'left' },
        { type: 'source', id: null, position: 'right' },
      ]);
    });

    it('gives the aside one Bottom target handle with the id aside and no left or right handle', async () => {
      const { container } = await renderAside();

      expect(handlesOf(container, 'note')).toEqual([
        { type: 'target', id: 'aside', position: 'bottom' },
      ]);
    });

    it('treats a node whose anchor is absent as a normal node with the usual handles', async () => {
      const { container } = renderCanvas({
        nodes: [
          asideNodes[0],
          { id: 'note', type: 'alert', data: { title: 'Note' }, asideOf: 'ghost' },
        ],
        edges: [{ id: 'flow', source: 'alert-1', target: 'note' }],
      });

      await waitFor(() =>
        expect(container.querySelectorAll('[data-test-subj="alertzeroGraphEdge"]')).toHaveLength(1)
      );
      expect(handlesOf(container, 'note')).toEqual([
        { type: 'target', id: null, position: 'left' },
        { type: 'source', id: null, position: 'right' },
      ]);
      expect(edgeOf(container, 'flow')?.getAttribute('data-edge-aside')).toBe('false');
    });

    it('places the aside above its anchor', async () => {
      const { container } = await renderAside();

      expect(topOf(container, 'proposal-1')).toBe(0);
      expect(topOf(container, 'note')).toBe(-ASIDE_GAP - 48);
    });
  });

  describe('onPaneClick', () => {
    const renderWithPaneClick = async () => {
      const onPaneClick = jest.fn();
      const { container } = renderCanvas({ onPaneClick });
      await waitFor(() => expect(screen.getAllByTestId('alertNode')).toHaveLength(2));
      // The test finds the pane by React Flow's own class: only the production code must not.
      const pane = container.querySelector('.react-flow__pane') as Element;
      expect(pane).not.toBeNull();
      return { onPaneClick, pane };
    };

    it('is called on a click on the canvas background', async () => {
      const { onPaneClick, pane } = await renderWithPaneClick();

      fireEvent.click(pane);

      expect(onPaneClick).toHaveBeenCalledTimes(1);
    });

    it('is not called on a click on a node', async () => {
      const { onPaneClick } = await renderWithPaneClick();

      fireEvent.click(screen.getByText('Proposal one'));

      expect(onPaneClick).not.toHaveBeenCalled();
    });

    it('is not called when the press moved before the release: a pan, not a click', async () => {
      const { onPaneClick, pane } = await renderWithPaneClick();

      fireEvent.mouseDown(pane, { clientX: 0, clientY: 0, view: window });
      fireEvent.mouseMove(pane, { clientX: 80, clientY: 40, view: window });
      fireEvent.mouseUp(pane, { clientX: 80, clientY: 40, view: window });
      fireEvent.click(pane, { clientX: 80, clientY: 40 });

      expect(onPaneClick).not.toHaveBeenCalled();
    });

    it('is optional: a click on the background without it does nothing', async () => {
      const { container } = renderCanvas();
      await waitFor(() => expect(screen.getAllByTestId('alertNode')).toHaveLength(2));

      expect(() =>
        fireEvent.click(container.querySelector('.react-flow__pane') as Element)
      ).not.toThrow();
    });
  });
});
