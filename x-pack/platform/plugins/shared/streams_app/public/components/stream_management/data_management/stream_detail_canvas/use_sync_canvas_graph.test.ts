/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef, useState } from 'react';
import { act, renderHook } from '@testing-library/react';
import { useEdgesState, useNodesState, type XYPosition } from '@xyflow/react';
import type { Unit } from '../../../../services/unit_repository';
import {
  DESTINATION_NODE_TYPE,
  type ClassicCanvasGraph,
  type ClassicCanvasNode,
  type DestinationNode,
} from './types';
import { useCanvasHistory } from './use_canvas_history';
import { useSyncCanvasGraph } from './use_sync_canvas_graph';

const UNIT: Unit = { unit: { sources: [], destinations: [], pipelines: [] }, ui_metadata: {} };

const buildNode = (id: string, x: number): DestinationNode => ({
  id,
  type: DESTINATION_NODE_TYPE,
  position: { x, y: 0 },
  data: { title: id, hasSavedSource: false },
});

// Stable like the Map's own callback, so it does not re-run the sync on every render.
const updateNodePositions = () => {};

const graphOf = (...nodes: ClassicCanvasNode[]): ClassicCanvasGraph => ({ nodes, edges: [] });

/** Wires the history and the graph sync the way the Map does. */
const useMap = ({ graph }: { graph: ClassicCanvasGraph }) => {
  const [nodes, setNodes] = useNodesState(graph.nodes);
  const [edges, setEdges] = useEdgesState(graph.edges);
  const liveNodesRef = useRef(nodes);
  liveNodesRef.current = nodes;
  const [nodePositions, setNodePositions] = useState<Record<string, XYPosition>>({});
  const nodePositionsRef = useRef(nodePositions);
  useEffect(() => {
    nodePositionsRef.current = nodePositions;
  }, [nodePositions]);
  const userEditUnitRef = useRef<Unit>();
  const history = useCanvasHistory({
    nodes,
    edges,
    extra: nodePositions,
    setNodes,
    setEdges,
    onRestore: setNodePositions,
  });
  useSyncCanvasGraph({
    graph,
    unitDefinition: UNIT,
    flyoutStagedUnit: undefined,
    restoreCount: history.restoreCount,
    nodePositionsRef,
    liveNodesRef,
    userEditUnitRef,
    setNodes,
    setEdges,
    updateNodePositions,
  });
  return { nodes, setNodes, setNodePositions, history };
};

const drawn = (nodes: ClassicCanvasNode[]) =>
  Object.fromEntries(nodes.map(({ id, position }) => [id, position.x]));

describe('useSyncCanvasGraph', () => {
  const moveNode = (result: { current: ReturnType<typeof useMap> }) => {
    const moved = { x: 500, y: 0 };
    act(() => result.current.history.record());
    act(() => {
      result.current.setNodes((current) =>
        current.map((node) => (node.id === 'b' ? { ...node, position: moved } : node))
      );
      result.current.setNodePositions({ b: moved });
    });
  };

  it('keeps a node saved outside the history through Undo and Redo', () => {
    const { result, rerender } = renderHook(useMap, {
      initialProps: { graph: graphOf(buildNode('a', 0), buildNode('b', 100)) },
    });
    moveNode(result);
    const withCreated = graphOf(buildNode('a', 0), buildNode('b', 100), buildNode('created', 0));
    rerender({ graph: withCreated });
    expect(drawn(result.current.nodes)).toEqual({ a: 0, b: 500, created: 0 });

    // Undo restores nodes captured before the create, while the graph stays the same.
    act(() => result.current.history.undo());
    expect(drawn(result.current.nodes)).toEqual({ a: 0, b: 100, created: 0 });

    act(() => result.current.history.redo());
    expect(drawn(result.current.nodes)).toEqual({ a: 0, b: 500, created: 0 });
  });

  it('keeps the node when Undo rebuilds the graph with the same nodes', () => {
    const { result, rerender } = renderHook(useMap, {
      initialProps: { graph: graphOf(buildNode('a', 0), buildNode('b', 100)) },
    });
    moveNode(result);
    rerender({ graph: graphOf(buildNode('a', 0), buildNode('b', 100), buildNode('created', 0)) });

    act(() => result.current.history.undo());
    rerender({ graph: graphOf(buildNode('a', 0), buildNode('b', 100), buildNode('created', 0)) });
    expect(drawn(result.current.nodes)).toEqual({ a: 0, b: 100, created: 0 });
  });

  it('keeps the size of nodes that stay on screen through a delete, Undo and Redo', () => {
    const measured = { width: 246, height: 118 };
    // `b` stays mounted the whole time. A node that mounts again is measured by React Flow.
    const sizeOfB = (nodes: ClassicCanvasNode[]) => nodes.find(({ id }) => id === 'b')?.measured;
    const { result, rerender } = renderHook(useMap, {
      initialProps: { graph: graphOf(buildNode('a', 0), buildNode('b', 100)) },
    });
    // React Flow reports the size it measured for each drawn node.
    act(() => result.current.setNodes((current) => current.map((node) => ({ ...node, measured }))));

    act(() => result.current.history.record());
    rerender({ graph: graphOf(buildNode('b', 100)) });
    expect(sizeOfB(result.current.nodes)).toEqual(measured);

    act(() => result.current.history.undo());
    rerender({ graph: graphOf(buildNode('a', 0), buildNode('b', 100)) });
    expect(sizeOfB(result.current.nodes)).toEqual(measured);

    act(() => result.current.history.redo());
    rerender({ graph: graphOf(buildNode('b', 100)) });
    expect(sizeOfB(result.current.nodes)).toEqual(measured);
  });
});
