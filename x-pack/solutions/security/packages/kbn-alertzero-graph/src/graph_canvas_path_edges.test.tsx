/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { NodeProps } from '@xyflow/react';
import { PATH_EDGE_STROKE_WIDTH, PATH_EDGE_Z_INDEX } from './constants';
import { GraphCanvas } from './graph_canvas';
import type { GraphCanvasProps } from './graph_canvas';
import type { CanvasEdge, CanvasNode } from './types';

// As in the initial view tests: a jsdom canvas has no size to compute a viewport from, so the tests spy
// on the `fitView` the instance exposes.
const mockFitView = jest.fn().mockResolvedValue(true);

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), fitView: mockFitView }),
  };
});

// The layout runs for real; the spy only counts how often the canvas asks for it.
const mockLayoutGraph = jest.fn();

jest.mock('./layout_graph', () => {
  const actual = jest.requireActual('./layout_graph');
  return {
    ...actual,
    layoutGraph: (...args: Parameters<typeof actual.layoutGraph>) => {
      mockLayoutGraph();
      return actual.layoutGraph(...args);
    },
  };
});

// React Flow asks a focused node whether it matches `:focus-visible`, which jsdom does not know.
const nativeMatches = globalThis.Element.prototype.matches;
beforeAll(() => {
  Object.defineProperty(globalThis.Element.prototype, 'matches', {
    configurable: true,
    writable: true,
    value(this: Element, selector: string) {
      return selector === ':focus-visible' ? false : nativeMatches.call(this, selector);
    },
  });
});
afterAll(() => {
  Object.defineProperty(globalThis.Element.prototype, 'matches', {
    configurable: true,
    writable: true,
    value: nativeMatches,
  });
});

const mockOnCardClick = jest.fn();
const mockCardRender = jest.fn();

const Card = ({ id }: NodeProps) => {
  mockCardRender(id);
  return (
    <button type="button" data-test-subj="card" onClick={() => mockOnCardClick(id)}>
      {id}
    </button>
  );
};

const NODE_TYPES = { card: Card };

// a -> b -> c -> d, and a side note of c.
const nodes: CanvasNode[] = [
  ...['a', 'b', 'c', 'd'].map((id) => ({ id, type: 'card', data: {} })),
  { id: 'note', type: 'card', data: {}, asideOf: 'c' },
];
const edges: CanvasEdge[] = [
  { id: 'a-b', source: 'a', target: 'b' },
  { id: 'b-c', source: 'b', target: 'c' },
  { id: 'c-d', source: 'c', target: 'd' },
  { id: 'c-note', source: 'c', target: 'note' },
];

const element = (props: Partial<GraphCanvasProps>) => (
  <EuiProvider>
    <GraphCanvas
      nodes={nodes}
      edges={edges}
      nodeTypes={NODE_TYPES}
      getNodeSize={() => ({ width: 120, height: 48 })}
      {...props}
    />
  </EuiProvider>
);

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderCanvas = async (props: Partial<GraphCanvasProps> = {}) => {
  const utils = render(element(props));
  await waitFor(() => expect(screen.getAllByTestId('card')).toHaveLength(nodes.length));
  await waitFor(() =>
    expect(utils.container.querySelectorAll('[data-test-subj="alertzeroGraphEdge"]')).toHaveLength(
      edges.length
    )
  );
  await settle();
  // The initial fit is not under test here.
  mockFitView.mockClear();
  mockCardRender.mockClear();
  mockLayoutGraph.mockClear();
  return {
    ...utils,
    rerenderWith: (next: Partial<GraphCanvasProps>) => utils.rerender(element(next)),
  };
};

const edgeOf = (container: HTMLElement, id: string) =>
  container.querySelector<SVGElement>(
    `[data-testid="rf__edge-${id}"] [data-test-subj="alertzeroGraphEdge"]`
  );
const pathEdgeIds = (container: HTMLElement) =>
  edges
    .map(({ id }) => id)
    .filter((id) => edgeOf(container, id)?.getAttribute('data-edge-path') === 'true');
const highlightedEdgeIdsOf = (container: HTMLElement) =>
  edges
    .map(({ id }) => id)
    .filter((id) => edgeOf(container, id)?.getAttribute('data-edge-highlighted') === 'true');
const zIndexOf = (container: HTMLElement, id: string) =>
  edgeOf(container, id)?.closest<SVGElement>('svg')?.style.zIndex;
const positionsOf = (container: HTMLElement) =>
  nodes.map(({ id }) => ({
    id,
    transform: container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)?.style
      .transform,
  }));
const markerFill = (container: HTMLElement, variant: string) =>
  container.querySelector(`marker#alertzeroGraphArrow-${variant} polyline`)?.getAttribute('fill');

describe('<GraphCanvas /> highlightedEdgeIds', () => {
  beforeEach(() => {
    mockFitView.mockClear();
    mockOnCardClick.mockClear();
    mockCardRender.mockClear();
  });

  describe('the path', () => {
    it('marks exactly the listed edges with data-edge-path', async () => {
      const { container } = await renderCanvas({ highlightedEdgeIds: ['a-b', 'b-c'] });

      expect(pathEdgeIds(container)).toEqual(['a-b', 'b-c']);
    });

    it('draws a path edge with a 3px stroke in the primary color and the others as before', async () => {
      const { container } = await renderCanvas({
        highlightedNodeIds: ['c', 'd'],
        highlightedEdgeIds: ['a-b'],
      });

      expect(PATH_EDGE_STROKE_WIDTH).toBe(3);
      const pathEdge = edgeOf(container, 'a-b');
      expect(pathEdge?.style.strokeWidth).toBe('3');
      // The primary color is the one of an edge between two highlighted nodes (c-d).
      const primary = edgeOf(container, 'c-d')?.style.stroke;
      expect(primary).toBeTruthy();
      expect(pathEdge?.style.stroke).toBe(primary);
      expect(edgeOf(container, 'b-c')?.style.strokeWidth).toBe('1');
      expect(edgeOf(container, 'b-c')?.style.stroke).not.toBe(primary);
      expect(edgeOf(container, 'b-c')).not.toHaveAttribute('data-edge-path');
    });

    it('draws the arrowhead of a path edge in the same color through its own marker', async () => {
      const { container } = await renderCanvas({ highlightedEdgeIds: ['a-b'] });

      expect(edgeOf(container, 'a-b')).toHaveAttribute(
        'marker-end',
        'url(#alertzeroGraphArrow-path)'
      );
      expect(edgeOf(container, 'b-c')).toHaveAttribute(
        'marker-end',
        'url(#alertzeroGraphArrow-default)'
      );
      expect(markerFill(container, 'path')).toBeTruthy();
      expect(markerFill(container, 'path')).toBe(markerFill(container, 'highlighted'));
      expect(markerFill(container, 'path')).not.toBe(markerFill(container, 'default'));
    });

    it('draws the path above the other edges', async () => {
      const { container } = await renderCanvas({ highlightedEdgeIds: ['b-c'] });

      expect(PATH_EDGE_Z_INDEX).toBeGreaterThan(0);
      expect(zIndexOf(container, 'b-c')).toBe(String(PATH_EDGE_Z_INDEX));
      ['a-b', 'c-d', 'c-note'].forEach((id) => {
        expect(Number(zIndexOf(container, id) || 0)).toBeLessThan(PATH_EDGE_Z_INDEX);
      });
    });

    it('wins over the highlighted look of an edge between two highlighted nodes', async () => {
      const { container } = await renderCanvas({
        highlightedNodeIds: ['a', 'b'],
        highlightedEdgeIds: ['a-b'],
      });

      expect(edgeOf(container, 'a-b')?.style.strokeWidth).toBe('3');
      expect(edgeOf(container, 'a-b')).toHaveAttribute('data-edge-path', 'true');
    });

    it('keeps the arrowless aside edge look and a dashed state on a path edge', async () => {
      const { container } = await renderCanvas({ highlightedEdgeIds: ['c-note'] });

      expect(edgeOf(container, 'c-note')).toHaveAttribute('data-edge-aside', 'true');
      expect(edgeOf(container, 'c-note')).toHaveAttribute('data-edge-path', 'true');
      expect(edgeOf(container, 'c-note')).not.toHaveAttribute('marker-end');
    });

    it('never touches a node', async () => {
      const { container } = await renderCanvas({ highlightedEdgeIds: ['a-b', 'b-c', 'c-d'] });

      expect(container.querySelectorAll('[data-dimmed]')).toHaveLength(0);
      expect(
        container.querySelectorAll('[data-test-subj="alertzeroGraphNode"][style]')
      ).toHaveLength(0);
    });
  });

  describe('without the prop', () => {
    it('draws no path, no z-index and the same look as before', async () => {
      const { container } = await renderCanvas({ highlightedNodeIds: ['a', 'b'] });

      expect(container.querySelectorAll('[data-edge-path]')).toHaveLength(0);
      edges.forEach(({ id }) => expect(Number(zIndexOf(container, id) || 0)).toBe(0));
      expect(highlightedEdgeIdsOf(container)).toEqual(['a-b']);
      expect(edgeOf(container, 'a-b')?.style.strokeWidth).toBe('2');
      expect(edgeOf(container, 'b-c')?.style.strokeWidth).toBe('1');
    });

    it('draws no path for an empty list and ignores ids that are not in the graph', async () => {
      const empty = await renderCanvas({ highlightedEdgeIds: [] });
      expect(pathEdgeIds(empty.container)).toEqual([]);
      empty.unmount();

      const { container } = await renderCanvas({ highlightedEdgeIds: ['ghost', 'b-c'] });
      expect(pathEdgeIds(container)).toEqual(['b-c']);
    });

    it('removes the path when the prop is removed', async () => {
      const { container, rerenderWith } = await renderCanvas({ highlightedEdgeIds: ['a-b'] });
      expect(pathEdgeIds(container)).toEqual(['a-b']);

      rerenderWith({});

      await waitFor(() => expect(pathEdgeIds(container)).toEqual([]));
      expect(Number(zIndexOf(container, 'a-b') || 0)).toBe(0);
    });
  });

  describe('changing the prop', () => {
    it('applies the new path without fitting the view again or moving a node', async () => {
      const { container, rerenderWith } = await renderCanvas({ highlightedEdgeIds: ['a-b'] });
      const before = positionsOf(container);

      rerenderWith({ highlightedEdgeIds: ['c-d'] });
      await waitFor(() => expect(pathEdgeIds(container)).toEqual(['c-d']));
      await settle();

      expect(mockFitView).not.toHaveBeenCalled();
      expect(positionsOf(container)).toEqual(before);
    });

    it('does not lay the graph out again', async () => {
      const { rerenderWith } = await renderCanvas();

      rerenderWith({ highlightedEdgeIds: ['a-b'] });
      await settle();
      rerenderWith({ highlightedEdgeIds: ['b-c'] });
      await settle();
      rerenderWith({});
      await settle();

      expect(mockLayoutGraph).not.toHaveBeenCalled();
      expect(mockFitView).not.toHaveBeenCalled();
    });

    it('does not render the nodes again for a new array with the same ids', async () => {
      const { rerenderWith } = await renderCanvas({ highlightedEdgeIds: ['a-b', 'b-c'] });

      rerenderWith({ highlightedEdgeIds: ['a-b', 'b-c'] });
      await settle();

      expect(mockCardRender).not.toHaveBeenCalled();
      expect(mockFitView).not.toHaveBeenCalled();
    });

    it('keeps a node clickable', async () => {
      await renderCanvas({ highlightedEdgeIds: ['a-b'] });

      fireEvent.click(screen.getByText('a'));

      expect(mockOnCardClick).toHaveBeenCalledWith('a');
    });
  });
});
