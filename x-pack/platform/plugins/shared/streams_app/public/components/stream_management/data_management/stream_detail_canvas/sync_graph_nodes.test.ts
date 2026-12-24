/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Node } from '@xyflow/react';
import { syncCanvasEdgeData, syncCanvasNodes } from './sync_graph_nodes';
import type { ClassicCanvasEdge } from './types';

const node = (id: string, x: number, label = id): Node => ({
  id,
  position: { x, y: 0 },
  data: { label },
});

describe('syncCanvasNodes', () => {
  it('keeps the live nodes when the graph has the same nodes', () => {
    const current = [node('a', 100), node('b', 200)];
    expect(syncCanvasNodes(current, [node('a', 0), node('b', 0)], {})).toBe(current);
  });

  it('merges new data onto a live node without moving it', () => {
    const [synced] = syncCanvasNodes([node('a', 100)], [node('a', 0, 'renamed')], {});
    expect(synced).toEqual(node('a', 100, 'renamed'));
  });

  it('adds a node that restored nodes predate, at its stored position', () => {
    const restored = [node('a', 100)];
    const graph = [node('a', 0), node('new-source', 0), node('other', 0)];

    expect(syncCanvasNodes(restored, graph, { 'new-source': { x: 40, y: 60 } })).toEqual([
      node('a', 100),
      { ...node('new-source', 0), position: { x: 40, y: 60 } },
      node('other', 0),
    ]);
  });

  it('removes a node the graph no longer has', () => {
    expect(syncCanvasNodes([node('a', 100), node('gone', 200)], [node('a', 0)], {})).toEqual([
      node('a', 100),
    ]);
  });
});

const edge = (id: string, data: ClassicCanvasEdge['data']): ClassicCanvasEdge => ({
  id,
  source: 'a',
  target: 'b',
  data,
});

describe('syncCanvasEdgeData', () => {
  it('keeps the live edges when their data is unchanged', () => {
    const current = [edge('e1', { editable: true, forwarding: 'direct' })];
    expect(
      syncCanvasEdgeData(current, [edge('e1', { editable: true, forwarding: 'direct' })])
    ).toBe(current);
  });

  it('merges new data onto the live edge with the same id', () => {
    const live = { ...edge('e1', { editable: true, forwarding: 'direct' }), selected: true };
    const routingLine = { origin: { kind: 'source' as const, id: 'src' }, destinationId: 'es' };

    const [synced] = syncCanvasEdgeData(
      [live],
      [edge('e1', { editable: true, forwarding: 'direct', routingLine })]
    );

    expect(synced).toEqual({
      ...live,
      data: { editable: true, forwarding: 'direct', routingLine },
    });
  });
});
