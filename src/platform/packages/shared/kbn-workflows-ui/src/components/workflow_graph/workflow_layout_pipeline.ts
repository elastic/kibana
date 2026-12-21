/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { DagPositionedNode } from '@kbn/dag-layout';
import { dagLayout } from '@kbn/dag-layout';
import type { LayoutDirection, TransformResult } from '@kbn/workflows';
import { edgeLabelMainSpan } from './edge_label_metrics';
import { packCrossAxis } from './pack_workflow_structure';
import {
  FORK_HEAD_MIN_GAP,
  forkHeadMinGap,
  WORKFLOW_COMPOUND_PADDING,
  WORKFLOW_NODE_SEP,
  WORKFLOW_RANK_SEP,
} from './workflow_graph_geometry';

// Re-exported from the geometry module so tests keep importing the real values from here.
export {
  WORKFLOW_COMPOUND_PADDING,
  WORKFLOW_NODE_SEP,
  WORKFLOW_RANK_SEP,
} from './workflow_graph_geometry';

export interface LayoutSnapshot {
  nodes: DagPositionedNode[];
}

/**
 * Pure data pipeline: TransformResult → dagLayout → packCrossAxis → positioned nodes.
 *
 * Maps domain nodes/edges/groups to the @kbn/dag-layout format and runs the layout
 * engine, which decides the main axis (ranks, sizes, container heights). The cross
 * axis is then set from the workflow's block structure (see `packCrossAxis`), so forks,
 * containers and lanes are placed by rule instead of being repaired afterwards. Edges
 * are not part of the result: they are routed by `computeEdgePath` from the final
 * handle positions.
 * Throws on layout failure (e.g. a cyclic compound graph) — callers are responsible
 * for error handling and any perf instrumentation.
 */
export const computeWorkflowLayout = (
  transformed: TransformResult,
  { direction }: { direction: LayoutDirection }
): LayoutSnapshot => {
  const { nodes, edges, foreachGroups, bypassLaneNodes } = transformed;

  const forkNodeIds = new Set(transformed.forkNodeToJoinId.keys());
  const isTB = direction === 'TB';

  // Extra main-axis space added symmetrically to each fork node so the fork-head +
  // button fits between the chip and the branch card without overlapping. Undone
  // right after dagLayout. Zero when WORKFLOW_RANK_SEP already provides enough room.
  // The chip is one fixed height tall in TB, but as wide as its label in LR, so there a fork
  // reserves what its widest branch label needs.
  const reserveFor = (minGap: number) => Math.max(0, minGap - WORKFLOW_RANK_SEP);
  const forkHeadReserves = new Map<string, number>(
    [...forkNodeIds].map((id) => [id, reserveFor(FORK_HEAD_MIN_GAP)])
  );
  if (!isTB) {
    const allEdges = [...edges, ...foreachGroups.flatMap((g) => g.innerEdges)];
    for (const { source, label, isFailure } of allEdges) {
      if (!isFailure && forkNodeIds.has(source)) {
        const reserve = reserveFor(forkHeadMinGap(edgeLabelMainSpan(label ?? '', direction) / 2));
        forkHeadReserves.set(source, Math.max(forkHeadReserves.get(source) ?? 0, reserve));
      }
    }
  }

  const inflatedSize = (n: { id: string; style: { width: number; height: number } }) => {
    const grow = (forkHeadReserves.get(n.id) ?? 0) * 2;
    return {
      id: n.id,
      width: isTB ? n.style.width : n.style.width + grow,
      height: isTB ? n.style.height + grow : n.style.height,
    };
  };

  const dagNodes = [
    ...nodes.map(inflatedSize),
    // Bypass lane nodes live outside domain `nodes` — add them here so dagre
    // sees them and allocates lanes for unbalanced if/switch branches.
    ...bypassLaneNodes.map((n) => ({
      id: n.id,
      width: n.style.width,
      height: n.style.height,
    })),
  ];
  const dagEdges = edges.map((e) => ({ id: e.id, source: e.source, target: e.target }));
  const dagGroups = foreachGroups.map((g) => ({
    id: g.id,
    innerNodes: [
      ...g.innerNodes.map(inflatedSize),
      ...g.bypassLaneNodes.map((n) => ({
        id: n.id,
        width: n.style.width,
        height: n.style.height,
      })),
    ],
    innerEdges: g.innerEdges.map((e) => ({ id: e.id, source: e.source, target: e.target })),
  }));

  // Assert the seam: every lane node id exists in its host graph's node set, and
  // no node id appears in two lanes. Both catch the graph-boundary asymmetry early.
  if (process.env.NODE_ENV !== 'production') {
    const rootNodeIdSet = new Set(dagNodes.map((n) => n.id));
    const groupNodeSets = new Map(
      dagGroups.map((g) => [g.id, new Set(g.innerNodes.map((n) => n.id))])
    );
    const allClaimedIds = new Set<string>();
    for (const lane of transformed.fallbackLanes) {
      for (const nodeId of lane.nodes) {
        if (allClaimedIds.has(nodeId)) {
          throw new Error(`reservedLane invariant: node "${nodeId}" appears in two lanes`);
        }
        allClaimedIds.add(nodeId);
        const hostSet = lane.graphId ? groupNodeSets.get(lane.graphId) : rootNodeIdSet;
        if (!hostSet?.has(nodeId)) {
          throw new Error(
            `reservedLane invariant: node "${nodeId}" not in host graph "${lane.graphId ?? 'root'}"`
          );
        }
      }
    }
  }

  const laid = dagLayout(dagNodes, dagEdges, dagGroups, {
    direction,
    nodeSep: WORKFLOW_NODE_SEP,
    rankSep: WORKFLOW_RANK_SEP,
    compoundPadding: WORKFLOW_COMPOUND_PADDING,
    // Lane nodes are excluded from dagre entirely; their placement is in the
    // +cross margin via reservedLanes. The owner has exactly one spine successor,
    // so handleSingleChild fires → spine is structurally straight (ADR-0012).
    reservedLanes: transformed.fallbackLanes.map((l) => ({
      nodeIds: l.nodes,
      depth: l.depth,
      ownerId: l.owner,
    })),
  });

  // Give fork nodes back their real card size. The inflation was symmetric, so shifting
  // by the reserve and shrinking by twice that keeps the card centre fixed.
  const deflatedNodes = laid.nodes.map((n) => {
    const reserve = forkHeadReserves.get(n.id) ?? 0;
    if (reserve === 0) return n;
    return isTB
      ? { ...n, y: n.y + reserve, height: n.height - reserve * 2 }
      : { ...n, x: n.x + reserve, width: n.width - reserve * 2 };
  });

  return {
    nodes: packCrossAxis({
      structure: transformed.structure,
      nodes: deflatedNodes,
      direction,
      nodeSep: WORKFLOW_NODE_SEP,
      compoundPadding: WORKFLOW_COMPOUND_PADDING,
    }),
  };
};
