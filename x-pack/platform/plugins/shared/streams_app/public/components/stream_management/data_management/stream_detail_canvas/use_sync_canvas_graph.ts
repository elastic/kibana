/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { XYPosition } from '@xyflow/react';
import type { Unit } from '../../../../services/unit_repository';
import { applyLayout, getConnectedNodeIds } from './layout';
import { getGraphNodeIds, syncCanvasEdgeData, syncCanvasNodes } from './sync_graph_nodes';
import {
  PROCESSING_NODE_TYPE,
  ROUTING_NODE_TYPE,
  type ClassicCanvasEdge,
  type ClassicCanvasGraph,
  type ClassicCanvasNode,
} from './types';

interface UseSyncCanvasGraphArgs {
  graph: ClassicCanvasGraph;
  unitDefinition: Unit;
  flyoutStagedUnit: Unit | undefined;
  /** Changes on every Undo and Redo. */
  restoreCount: number;
  nodePositionsRef: MutableRefObject<Record<string, XYPosition>>;
  liveNodesRef: MutableRefObject<ClassicCanvasNode[]>;
  /** The unit an edit on this canvas last staged, until this sync sees it. */
  userEditUnitRef: MutableRefObject<Unit | undefined>;
  setNodes: Dispatch<SetStateAction<ClassicCanvasNode[]>>;
  setEdges: Dispatch<SetStateAction<ClassicCanvasEdge[]>>;
  updateNodePositions: (positions: Record<string, XYPosition>) => void;
}

/** Keeps the nodes and edges React Flow draws in line with the graph built from the unit. */
export const useSyncCanvasGraph = ({
  graph,
  unitDefinition,
  flyoutStagedUnit,
  restoreCount,
  nodePositionsRef,
  liveNodesRef,
  userEditUnitRef,
  setNodes,
  setEdges,
  updateNodePositions,
}: UseSyncCanvasGraphArgs): void => {
  // Tidy newly placed flyout nodes once. Undo and Redo restore their positions.
  const seenFlyoutStagedUnitRef = useRef<Unit>();

  const graphNodeIdsRef = useRef('');
  const graphEdgeIdsRef = useRef('');
  const knownNodeIdsRef = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const isFlyoutStage =
      flyoutStagedUnit === unitDefinition && seenFlyoutStagedUnitRef.current !== flyoutStagedUnit;
    if (isFlyoutStage) {
      seenFlyoutStagedUnitRef.current = flyoutStagedUnit;
    }
    const isUserEdit = userEditUnitRef.current === unitDefinition || isFlyoutStage;
    if (userEditUnitRef.current === unitDefinition) {
      userEditUnitRef.current = undefined;
    }
    const nextNodeIds = getGraphNodeIds(graph.nodes);
    const nextEdgeIds = graph.edges.map((edge) => edge.id).join('\n');
    if (graphNodeIdsRef.current === nextNodeIds) {
      setNodes((current) => syncCanvasNodes(current, graph.nodes, nodePositionsRef.current));
      if (graphEdgeIdsRef.current !== nextEdgeIds) {
        graphEdgeIdsRef.current = nextEdgeIds;
        setEdges(graph.edges);
      } else {
        setEdges((current) => syncCanvasEdgeData(current, graph.edges));
      }
      return;
    }
    graphNodeIdsRef.current = nextNodeIds;
    graphEdgeIdsRef.current = nextEdgeIds;

    const knownNodeIds = knownNodeIdsRef.current;
    knownNodeIdsRef.current = new Set(graph.nodes.map((node) => node.id));

    // React Flow hides a node without `measured`, and measures a node that stays on
    // screen again only when its size changes, so keep the size it reported.
    const liveNodesById = new Map(liveNodesRef.current.map((node) => [node.id, node]));
    const positionedNodes = graph.nodes.map((node) => {
      const storedPosition = nodePositionsRef.current[node.id];
      const measured = liveNodesById.get(node.id)?.measured;
      return {
        ...node,
        ...(storedPosition && { position: storedPosition }),
        ...(measured && { measured }),
      };
    });
    setEdges(graph.edges);

    // A routing or processing node placed on a line makes that flow one column
    // longer, so tidy the flow it joined as "Tidy up selection" would with that
    // flow selected. Other flows keep their positions. Only an edit on this canvas
    // or a routing or processing flyout save places a node: one that the initial load, undo,
    // redo or a reload brings in keeps its stored position.
    const placedNodeIds = new Set(
      isUserEdit
        ? graph.nodes
            .filter(
              ({ id, type }) =>
                (type === ROUTING_NODE_TYPE || type === PROCESSING_NODE_TYPE) &&
                !knownNodeIds.has(id)
            )
            .map(({ id }) => id)
        : []
    );
    if (placedNodeIds.size === 0) {
      setNodes(positionedNodes);
      return;
    }

    // Tidy from where the nodes are on screen right now, as the menu action does.
    const liveNodes = positionedNodes.map((node) => {
      const liveNode = liveNodesById.get(node.id);
      return liveNode ? { ...node, position: liveNode.position } : node;
    });
    const flowNodeIds = getConnectedNodeIds(placedNodeIds, graph.edges);
    // The placed node is not on screen yet, so keep the flow where its other nodes are.
    const tidiedNodes = applyLayout(liveNodes, graph.edges, {
      onlyIds: flowNodeIds,
      anchorIds: new Set([...flowNodeIds].filter((id) => !placedNodeIds.has(id))),
    });
    setNodes(tidiedNodes);
    // Store the tidied positions so the next graph change does not undo them.
    updateNodePositions(
      Object.fromEntries(
        tidiedNodes
          .filter(({ id }) => flowNodeIds.has(id))
          .map(({ id, position }) => [id, position])
      )
    );
  }, [
    graph,
    unitDefinition,
    flyoutStagedUnit,
    restoreCount,
    nodePositionsRef,
    liveNodesRef,
    userEditUnitRef,
    setNodes,
    setEdges,
    updateNodePositions,
  ]);
};
