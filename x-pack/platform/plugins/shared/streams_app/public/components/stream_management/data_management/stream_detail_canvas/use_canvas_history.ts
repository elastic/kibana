/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Edge, Node } from '@xyflow/react';

/** Cap the stack so long editing sessions don't grow memory unbounded. */
const HISTORY_LIMIT = 50;

interface Snapshot<NodeType extends Node, EdgeType extends Edge, Extra> {
  nodes: NodeType[];
  edges: EdgeType[];
  extra: Extra;
}

interface UseCanvasHistoryArgs<NodeType extends Node, EdgeType extends Edge, Extra> {
  nodes: NodeType[];
  edges: EdgeType[];
  extra: Extra;
  setNodes: Dispatch<SetStateAction<NodeType[]>>;
  setEdges: Dispatch<SetStateAction<EdgeType[]>>;
  onRestore: (extra: Extra) => void;
}

export interface CanvasHistory<Extra = unknown> {
  /** Capture the current state BEFORE a mutating action so it can be undone. */
  record: () => void;
  undo: () => void;
  redo: () => void;
  /** Clear the stacks, e.g. when the underlying data is reloaded. */
  reset: () => void;
  /** Apply a change saved outside the stacks to every stored snapshot. */
  rebase: (update: (extra: Extra) => Extra) => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Changes on every Undo and Redo, so the graph sync runs even when the unit stays the same. */
  restoreCount: number;
}

export function useCanvasHistory<NodeType extends Node, EdgeType extends Edge, Extra>({
  nodes,
  edges,
  extra,
  setNodes,
  setEdges,
  onRestore,
}: UseCanvasHistoryArgs<NodeType, EdgeType, Extra>): CanvasHistory<Extra> {
  const latestRef = useRef<Snapshot<NodeType, EdgeType, Extra>>({ nodes, edges, extra });
  latestRef.current = { nodes, edges, extra };
  const onRestoreRef = useRef(onRestore);
  onRestoreRef.current = onRestore;

  const [past, setPast] = useState<Array<Snapshot<NodeType, EdgeType, Extra>>>([]);
  const [future, setFuture] = useState<Array<Snapshot<NodeType, EdgeType, Extra>>>([]);
  const [restoreCount, setRestoreCount] = useState(0);

  const pastRef = useRef(past);
  pastRef.current = past;
  const futureRef = useRef(future);
  futureRef.current = future;

  // The stacks are read from refs but mutated via async setState, so a second
  // undo/redo fired in the same tick (e.g. a key held down) would read the same
  // pre-update stack and pop the same snapshot twice. Restoring also updates the
  // nodes, and that write can look like a new edit. Hold the lock until this
  // commit's effects have run, then release it so the next real edit is recorded.
  const isApplyingRef = useRef(false);

  useEffect(() => {
    isApplyingRef.current = false;
  });

  const captureSnapshot = useCallback((): Snapshot<NodeType, EdgeType, Extra> => {
    const current = latestRef.current;
    return {
      nodes: current.nodes.map((node) => ({ ...node, position: { ...node.position } })),
      edges: current.edges.map((edge) => ({ ...edge })),
      extra: current.extra,
    };
  }, []);

  const record = useCallback(() => {
    if (isApplyingRef.current) {
      return;
    }
    const snapshot = captureSnapshot();
    setPast((stack) => [...stack, snapshot].slice(-HISTORY_LIMIT));
    setFuture([]);
  }, [captureSnapshot]);

  const undo = useCallback(() => {
    const stack = pastRef.current;
    if (isApplyingRef.current || stack.length === 0) {
      return;
    }
    isApplyingRef.current = true;
    const previous = stack[stack.length - 1];
    setFuture([...futureRef.current, captureSnapshot()]);
    setPast(stack.slice(0, -1));
    setRestoreCount((count) => count + 1);
    setNodes(previous.nodes);
    setEdges(previous.edges);
    onRestoreRef.current(previous.extra);
  }, [captureSnapshot, setNodes, setEdges]);

  const redo = useCallback(() => {
    const stack = futureRef.current;
    if (isApplyingRef.current || stack.length === 0) {
      return;
    }
    isApplyingRef.current = true;
    const next = stack[stack.length - 1];
    setPast([...pastRef.current, captureSnapshot()]);
    setFuture(stack.slice(0, -1));
    setRestoreCount((count) => count + 1);
    setNodes(next.nodes);
    setEdges(next.edges);
    onRestoreRef.current(next.extra);
  }, [captureSnapshot, setNodes, setEdges]);

  const reset = useCallback(() => {
    setPast([]);
    setFuture([]);
  }, []);

  const rebase = useCallback((update: (extra: Extra) => Extra) => {
    const apply = (snapshot: Snapshot<NodeType, EdgeType, Extra>) => ({
      ...snapshot,
      extra: update(snapshot.extra),
    });
    setPast((stack) => stack.map(apply));
    setFuture((stack) => stack.map(apply));
  }, []);

  return {
    record,
    undo,
    redo,
    reset,
    rebase,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    restoreCount,
  };
}
