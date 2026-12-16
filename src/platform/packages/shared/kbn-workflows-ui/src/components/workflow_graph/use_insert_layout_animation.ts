/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Node } from '@xyflow/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowEdge } from './workflow_node_data';

/** How long existing nodes slide to make room for an inserted step. */
export const INSERT_LAYOUT_MS = 300;

/** Border flash on the inserted node after the slide completes. */
export const INSERT_FLASH_MS = 900;

const POSITION_EPSILON = 0.5;

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface Position {
  readonly x: number;
  readonly y: number;
}

/** Invisible structural nodes (empty-branch lanes, joins) that an insert may replace. */
const BYPASS_LANE_TYPE = 'bypassLane';

interface TrackedNode extends Position {
  readonly type: Node['type'];
  readonly parentId: Node['parentId'];
}

function sameLayout(
  a: ReadonlyMap<string, TrackedNode>,
  b: ReadonlyMap<string, TrackedNode>
): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [id, next] of b) {
    const prev = a.get(id);
    if (
      !prev ||
      prev.x !== next.x ||
      prev.y !== next.y ||
      prev.type !== next.type ||
      prev.parentId !== next.parentId
    ) {
      return false;
    }
  }
  return true;
}

/**
 * After a step insert (`flashNodeId` set), interpolates existing node positions
 * from their previous layout to the new one so downstream steps slide along the
 * rank axis (TB → y, LR → x — both axes are interpolated so forks stay coherent).
 * New edges into/out of the inserted node get a draw-in flag; the flash border
 * is delayed until the slide finishes.
 *
 * Slide also starts when a new node appears and peers move before `flashNodeId`
 * arrives (Redux yaml update can paint one frame ahead of local flash state).
 *
 * A slide only runs for a genuine insert: a new node appeared, peers moved and no real
 * step vanished. Swapping to an unrelated graph that merely shares a node id (e.g. the
 * trigger) therefore snaps instead of sliding.
 */
export function useInsertLayoutAnimation({
  nodes,
  edges,
  flashNodeId,
  disabled = false,
}: {
  readonly nodes: Node[];
  readonly edges: WorkflowEdge[];
  readonly flashNodeId?: string;
  /** Snap to every new layout, because something else is animating the move. */
  readonly disabled?: boolean;
}): {
  readonly nodes: Node[];
  readonly edges: WorkflowEdge[];
  readonly isSliding: boolean;
} {
  const prevPositionsRef = useRef<Map<string, TrackedNode>>(new Map());
  // Read inside the layout effect, so turning it on or off never re-runs a slide.
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const layoutRef = useRef(prevPositionsRef.current);
  const nextPositions = useMemo(() => {
    const positions = new Map<string, TrackedNode>();
    for (const { id, position, type, parentId } of nodes) {
      positions.set(id, { ...position, type, parentId });
    }
    return positions;
  }, [nodes]);
  if (!sameLayout(layoutRef.current, nextPositions)) {
    layoutRef.current = nextPositions;
  }
  const layout = layoutRef.current;
  const [displayPositions, setDisplayPositions] = useState<ReadonlyMap<string, Position>>();
  // Ids of the nodes inserted by the running slide; `null` when not sliding.
  const [insertedIds, setInsertedIds] = useState<ReadonlySet<string> | null>(null);
  const isSliding = insertedIds !== null;
  // Mirrors `isSliding` for effects so ending a slide that is not running sets no state.
  const slidingRef = useRef(false);
  const [flashReady, setFlashReady] = useState(false);
  const rafRef = useRef<number | null>(null);
  /** Bumps on every effect run so a stale RAF cannot call finish after cleanup. */
  const slideGenRef = useRef(0);

  // Delay the border flash until the slide completes.
  useEffect(() => {
    if (!flashNodeId || prefersReducedMotion()) {
      setFlashReady(Boolean(flashNodeId));
      return;
    }
    setFlashReady(false);
    const timer = window.setTimeout(() => setFlashReady(true), INSERT_LAYOUT_MS);
    return () => window.clearTimeout(timer);
  }, [flashNodeId]);

  useLayoutEffect(() => {
    const prev = prevPositionsRef.current;
    const slideGen = ++slideGenRef.current;

    const endSlide = () => {
      if (!slidingRef.current) return;
      slidingRef.current = false;
      setInsertedIds(null);
    };

    // Not sliding → `nodes` render directly, so there is no display state to sync.
    const finish = () => {
      if (slideGen !== slideGenRef.current) return;
      prevPositionsRef.current = layout;
      endSlide();
    };

    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (disabledRef.current || prefersReducedMotion() || prev.size === 0) {
      finish();
      return;
    }

    const newIds = new Set<string>();
    let anyMoved = false;
    for (const [id, next] of layout) {
      const old = prev.get(id);
      if (!old) newIds.add(id);
      else if (
        Math.abs(old.x - next.x) > POSITION_EPSILON ||
        Math.abs(old.y - next.y) > POSITION_EPSILON
      ) {
        anyMoved = true;
      }
    }

    // A removed real step means a different graph (workflow switch), not an insert.
    // Removed bypass lanes are fine: inserting into an empty branch replaces its lane.
    let removedRealNode = false;
    for (const [id, old] of prev) {
      if (!layout.has(id) && old.type !== BYPASS_LANE_TYPE) {
        removedRealNode = true;
        break;
      }
    }

    // Mid-flow insert: a new node appeared and existing peers shifted.
    // Flash id is optional here so a Redux-first paint still slides.
    const shouldSlide = newIds.size > 0 && anyMoved && !removedRealNode;

    if (!shouldSlide) {
      finish();
      return;
    }

    slidingRef.current = true;
    setInsertedIds(newIds);
    const displayAt = (progress: number) => {
      const positions = new Map<string, Position>();
      for (const [id, next] of layout) {
        const old = prev.get(id);
        if (old && old.parentId === next.parentId) {
          positions.set(id, {
            x: old.x + (next.x - old.x) * progress,
            y: old.y + (next.y - old.y) * progress,
          });
        }
      }
      setDisplayPositions(positions);
    };
    displayAt(0);

    const startedAt = performance.now();
    const tick = (now: number) => {
      if (slideGen !== slideGenRef.current) return;
      const t = Math.min(1, (now - startedAt) / INSERT_LAYOUT_MS);
      if (t < 1) {
        displayAt(easeOutCubic(t));
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        finish();
      }
    };
    rafRef.current = requestAnimationFrame(tick);

    return () => {
      slideGenRef.current += 1;
      if (rafRef.current != null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
        // Snap to this effect's target so a re-run never leaves nodes mid-tween.
        prevPositionsRef.current = layout;
      }
      // Always end sliding — a completed RAF nulls rafRef before finish()'s
      // setState flushes, and a parent update can tear down this effect in that
      // window, leaving edges on draw-in forever.
      endSlide();
    };
  }, [layout]);

  // Apply the animated positions to the latest nodes so selection and execution data stay current.
  const nodesForRender = useMemo(() => {
    if (!isSliding || !displayPositions) return nodes;
    return nodes.map((node) => {
      const position = displayPositions.get(node.id);
      return position ? { ...node, position } : node;
    });
  }, [isSliding, displayPositions, nodes]);

  const animatedNodes = useMemo(() => {
    if (!flashNodeId || !flashReady) return nodesForRender;
    return nodesForRender.map((n) => {
      if (n.id !== flashNodeId) return n;
      return {
        ...n,
        data: { ...n.data, flash: true },
      };
    });
  }, [nodesForRender, flashNodeId, flashReady]);

  const animatedEdges = useMemo(() => {
    if (!insertedIds) return edges;
    return edges.map((edge) => {
      const edgeData = edge.data ?? {};
      // Bypass-lane target edges (hideEndMarker=true) target invisible 1×1
      // placeholder nodes. Skipping drawIn avoids the progressive-reveal
      // animation on structural placeholders.
      if (edgeData.hideEndMarker) {
        return edge;
      }
      const drawIn = insertedIds.has(edge.source) || insertedIds.has(edge.target);
      return {
        ...edge,
        data: {
          ...edgeData,
          ...(drawIn ? { drawIn: true } : {}),
        },
      };
    });
  }, [edges, insertedIds]);

  return { nodes: animatedNodes, edges: animatedEdges, isSliding };
}
