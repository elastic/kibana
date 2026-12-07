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
import { GraphCanvas } from './graph_canvas';
import type { GraphCanvasProps } from './graph_canvas';
import type { CanvasEdge, CanvasNode } from './types';

// The canvas fits the view through React Flow's `fitView`. A jsdom canvas has no size to compute a
// viewport from, so the tests spy on the `fitView` the instance exposes and assert on its options.
const mockFitView = jest.fn().mockResolvedValue(true);

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), fitView: mockFitView }),
  };
});

const Card = ({ id }: NodeProps) => <div data-test-subj="card">{id}</div>;

const nodes: CanvasNode[] = ['a', 'b', 'c', 'd'].map((id) => ({ id, type: 'card', data: {} }));
const edges: CanvasEdge[] = [
  { id: 'a-b', source: 'a', target: 'b' },
  { id: 'b-c', source: 'b', target: 'c' },
  { id: 'c-d', source: 'c', target: 'd' },
];

const renderCanvas = (props: Partial<GraphCanvasProps> = {}) =>
  render(
    <EuiProvider>
      <GraphCanvas
        nodes={nodes}
        edges={edges}
        nodeTypes={{ card: Card }}
        getNodeSize={() => ({ width: 120, height: 48 })}
        {...props}
      />
    </EuiProvider>
  );

const lastCallOptions = () => mockFitView.mock.calls[mockFitView.mock.calls.length - 1][0];

describe('<GraphCanvas /> initial view', () => {
  beforeEach(() => mockFitView.mockClear());

  it('initial fit uses only the given nodes and caps the zoom', async () => {
    renderCanvas({ initialFitNodeIds: ['a', 'b'], initialMaxZoom: 0.6 });

    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    expect(lastCallOptions()).toEqual(
      expect.objectContaining({ nodes: [{ id: 'a' }, { id: 'b' }], maxZoom: 0.6 })
    );
  });

  it('an aside takes part in the initial fit like any node', async () => {
    renderCanvas({
      nodes: [...nodes, { id: 'note', type: 'card', data: {}, asideOf: 'b' }],
      edges: [...edges, { id: 'b-note', source: 'b', target: 'note' }],
      initialFitNodeIds: ['b', 'note'],
    });

    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    expect(lastCallOptions().nodes).toEqual([{ id: 'b' }, { id: 'note' }]);
  });

  it('fits again when an aside is added', async () => {
    const { rerender } = renderCanvas({ initialFitNodeIds: ['a'] });
    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    mockFitView.mockClear();

    rerender(
      <EuiProvider>
        <GraphCanvas
          nodes={[...nodes, { id: 'note', type: 'card', data: {}, asideOf: 'b' }]}
          edges={edges}
          nodeTypes={{ card: Card }}
          getNodeSize={() => ({ width: 120, height: 48 })}
          initialFitNodeIds={['a', 'note']}
        />
      </EuiProvider>
    );

    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    expect(lastCallOptions().nodes).toEqual([{ id: 'a' }, { id: 'note' }]);
  });

  it('fit all control still fits every node', async () => {
    renderCanvas({ initialFitNodeIds: ['a', 'b'], initialMaxZoom: 0.6 });
    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    mockFitView.mockClear();

    fireEvent.click(await screen.findByLabelText('Fit view'));

    expect(mockFitView).toHaveBeenCalledTimes(1);
    expect(lastCallOptions().nodes).toBeUndefined();
    expect(lastCallOptions().maxZoom).toBeUndefined();
  });

  it('without initialFitNodeIds the behaviour is unchanged', async () => {
    renderCanvas();

    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    expect(lastCallOptions()).toEqual({ duration: 200 });
  });

  it('a static canvas keeps its own zoom cap without initialFitNodeIds', async () => {
    renderCanvas({ interactive: false });

    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    expect(lastCallOptions()).toEqual({ duration: 200, maxZoom: 0.85 });
  });

  it('fits every node when none of the initial nodes is in the graph', async () => {
    renderCanvas({ initialFitNodeIds: ['ghost'], initialMaxZoom: 0.6 });

    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    expect(lastCallOptions().nodes).toBeUndefined();
    expect(lastCallOptions().maxZoom).toBe(0.6);
  });

  it('fits again with the initial options when the set of node ids changes', async () => {
    const { rerender } = renderCanvas({ initialFitNodeIds: ['a'], initialMaxZoom: 0.6 });
    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    mockFitView.mockClear();

    rerender(
      <EuiProvider>
        <GraphCanvas
          nodes={nodes.slice(0, 3)}
          edges={edges.slice(0, 2)}
          nodeTypes={{ card: Card }}
          getNodeSize={() => ({ width: 120, height: 48 })}
          initialFitNodeIds={['a']}
          initialMaxZoom={0.6}
        />
      </EuiProvider>
    );

    await waitFor(() => expect(mockFitView).toHaveBeenCalled());
    expect(lastCallOptions()).toEqual(
      expect.objectContaining({ nodes: [{ id: 'a' }], maxZoom: 0.6 })
    );
  });

  describe('a refresh that returns the same nodes', () => {
    const renderWith = (props: Partial<GraphCanvasProps>) => (
      <EuiProvider>
        <GraphCanvas
          nodes={nodes}
          edges={edges}
          nodeTypes={{ card: Card }}
          getNodeSize={() => ({ width: 120, height: 48 })}
          initialMaxZoom={0.6}
          {...props}
        />
      </EuiProvider>
    );
    const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

    const mountAndSettle = async (initialFitNodeIds: string[]) => {
      const utils = render(renderWith({ initialFitNodeIds }));
      await waitFor(() => expect(mockFitView).toHaveBeenCalledTimes(1));
      await settle();
      expect(mockFitView).toHaveBeenCalledTimes(1);
      return utils;
    };

    it('does not fit again for a new but equal initialFitNodeIds array and changed node data', async () => {
      const { rerender } = await mountAndSettle(['a', 'b']);

      rerender(
        renderWith({
          initialFitNodeIds: ['a', 'b'],
          nodes: nodes.map((node) => ({ ...node, data: { refreshed: true } })),
        })
      );
      await settle();

      expect(mockFitView).toHaveBeenCalledTimes(1);
    });

    it('does not fit again for a new edges array with the same content', async () => {
      const { rerender } = await mountAndSettle(['a', 'b']);

      rerender(
        renderWith({
          initialFitNodeIds: ['a', 'b'],
          edges: edges.map((edge) => ({ ...edge })),
        })
      );
      await settle();

      expect(mockFitView).toHaveBeenCalledTimes(1);
    });

    it('fits again when a node is added', async () => {
      const { rerender } = render(
        renderWith({
          nodes: nodes.slice(0, 3),
          edges: edges.slice(0, 2),
          initialFitNodeIds: ['a', 'b'],
        })
      );
      await waitFor(() => expect(mockFitView).toHaveBeenCalledTimes(1));
      await settle();

      rerender(renderWith({ initialFitNodeIds: ['a', 'b'] }));

      await waitFor(() => expect(mockFitView).toHaveBeenCalledTimes(2));
      expect(lastCallOptions()).toEqual(
        expect.objectContaining({ nodes: [{ id: 'a' }, { id: 'b' }], maxZoom: 0.6 })
      );
    });
  });
});
