/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Node, Viewport } from '@xyflow/react';
import { useReactFlow, useStore } from '@xyflow/react';
import { useCallback, useEffect, useRef } from 'react';
import { prefersReducedMotion } from './use_insert_layout_animation';
import { SECTION_TOGGLE_MS } from './use_section_toggle_animation';

/** What a node says about the real steps it stands for. */
export interface AnchorCandidate {
  readonly id: string;
  /** The step a plain node is. */
  readonly stepName: string | undefined;
  /** The steps a collapsed section hides. */
  readonly memberStepNames: readonly string[];
}

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Anchor {
  /** A real step: the one the viewport centre was on, or the first one a card hides. */
  readonly stepName: string;
  /** Where the node's centre sat relative to the viewport centre, in screen pixels. */
  readonly offset: Point;
}

/** The part of a step node's data the anchor reads. */
interface AnchorNodeData {
  readonly step?: { readonly name: string };
  readonly section?: { readonly memberStepNames: readonly string[] };
}

export const toAnchorCandidate = (node: Node): AnchorCandidate => {
  const data = node.data as AnchorNodeData;
  return {
    id: node.id,
    stepName: data.step?.name,
    memberStepNames: data.section?.memberStepNames ?? [],
  };
};

/** The real step a node stands for, or undefined for a node that is not a step. */
export const getAnchorStepName = ({ stepName, memberStepNames }: AnchorCandidate) =>
  memberStepNames[0] ?? stepName;

/** The node that shows `stepName` now: the step itself, or the collapsed section hiding it. */
export const findRepresentativeId = (
  candidates: readonly AnchorCandidate[],
  stepName: string
): string | undefined =>
  (
    candidates.find((candidate) => candidate.stepName === stepName) ??
    candidates.find((candidate) => candidate.memberStepNames.includes(stepName))
  )?.id;

/** The viewport that puts `center` at `offset` from the middle of a canvas of `size`. */
export const computeAnchoredViewport = ({
  center,
  offset,
  size,
  zoom,
}: {
  center: Point;
  offset: Point;
  size: { readonly width: number; readonly height: number };
  zoom: number;
}): Viewport => ({
  zoom,
  x: size.width / 2 + offset.x - center.x * zoom,
  y: size.height / 2 + offset.y - center.y * zoom,
});

/**
 * The zoom after a level change: scaled by the ratio of the two levels' scales, in both
 * directions. A fold shows fewer, larger-footprint cards, so the zoom goes up to keep them
 * readable; an unfold spreads them out again, so it comes back down. Either way the zoom with
 * the level's scale taken out does not change, which keeps the level from flipping back.
 */
export const getCompensatedZoom = ({
  zoom,
  fromScale,
  toScale,
  minZoom,
  maxZoom,
}: {
  zoom: number;
  fromScale: number;
  toScale: number;
  minZoom: number;
  maxZoom: number;
}): number => Math.min(maxZoom, Math.max(minZoom, (zoom * toScale) / fromScale));

interface UseLodAnchorParams {
  readonly nodes: readonly Node[];
  /** Changes when the level of detail changes, which is when the layout moves under the viewport. */
  readonly lodKey: string | undefined;
  /**
   * How much larger than the unfolded graph the current level is shown. A coarser level has
   * fewer, bigger cards, so it needs a larger zoom than the one the user zoomed out to.
   */
  readonly zoomScale: number;
  readonly minZoom: number;
  readonly maxZoom: number;
}

/**
 * Keeps the step at the middle of the screen in place when the level of detail changes the
 * layout. `rememberAnchor` runs at the end of each move; after the key changes and the new
 * layout is placed, the viewport is shifted so the node that now stands for that step sits where it was.
 */
export const useLodAnchor = ({
  nodes,
  lodKey,
  zoomScale,
  minZoom,
  maxZoom,
}: UseLodAnchorParams): {
  rememberAnchor: (viewport: Viewport) => void;
  /** The zoom with the current level's scale taken out: what the level is decided from. */
  toEffectiveZoom: (zoom: number) => number;
} => {
  const instance = useReactFlow();
  const width = useStore((state) => state.width);
  const height = useStore((state) => state.height);
  const sizeRef = useRef({ width, height });
  sizeRef.current = { width, height };
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const anchorRef = useRef<Anchor | undefined>(undefined);
  const handledKeyRef = useRef(lodKey);
  // The scale the viewport's zoom currently carries. It moves only when the layout does, so a
  // zoom reported between a level change and its layout is read against the scale it was made with.
  const appliedScaleRef = useRef(zoomScale);
  const zoomScaleRef = useRef(zoomScale);
  zoomScaleRef.current = zoomScale;
  const toEffectiveZoom = useCallback((zoom: number) => zoom / appliedScaleRef.current, []);

  const getCenter = useCallback(
    (id: string): Point | undefined => {
      const internal = instance.getInternalNode(id);
      if (!internal) return undefined;
      const { x, y } = internal.internals.positionAbsolute;
      const nodeWidth = internal.measured?.width ?? internal.width ?? 0;
      const nodeHeight = internal.measured?.height ?? internal.height ?? 0;
      return { x: x + nodeWidth / 2, y: y + nodeHeight / 2 };
    },
    [instance]
  );

  const rememberAnchor = useCallback(
    (viewport: Viewport) => {
      if (lodKey === undefined) return;
      const size = sizeRef.current;
      const middle = {
        x: (size.width / 2 - viewport.x) / viewport.zoom,
        y: (size.height / 2 - viewport.y) / viewport.zoom,
      };
      let best: { stepName: string; center: Point; distance: number } | undefined;
      for (const node of nodesRef.current) {
        const stepName = getAnchorStepName(toAnchorCandidate(node));
        const center = stepName === undefined ? undefined : getCenter(node.id);
        if (stepName !== undefined && center) {
          const distance = Math.hypot(center.x - middle.x, center.y - middle.y);
          if (!best || distance < best.distance) best = { stepName, center, distance };
        }
      }
      if (!best) return;
      anchorRef.current = {
        stepName: best.stepName,
        offset: {
          x: (best.center.x - middle.x) * viewport.zoom,
          y: (best.center.y - middle.y) * viewport.zoom,
        },
      };
    },
    [lodKey, getCenter]
  );

  useEffect(() => {
    if (lodKey === handledKeyRef.current) return undefined;
    // Wait for React Flow to place the new nodes. The change counts as handled only after the
    // frames run: a re-render before then cancels them, and the re-run schedules them again.
    let second: number | undefined;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        handledKeyRef.current = lodKey;
        const zoom = getCompensatedZoom({
          zoom: instance.getZoom(),
          fromScale: appliedScaleRef.current,
          toScale: zoomScaleRef.current,
          minZoom,
          maxZoom,
        });
        appliedScaleRef.current = zoomScaleRef.current;
        const anchor = anchorRef.current;
        const id = anchor
          ? findRepresentativeId(nodesRef.current.map(toAnchorCandidate), anchor.stepName)
          : undefined;
        const center = id === undefined ? undefined : getCenter(id);
        // The viewport glides in step with the nodes, which move by CSS transition.
        const duration = prefersReducedMotion() ? 0 : SECTION_TOGGLE_MS;
        if (!anchor || !center) {
          void instance.zoomTo(zoom, { duration });
          return;
        }
        void instance.setViewport(
          computeAnchoredViewport({ center, offset: anchor.offset, size: sizeRef.current, zoom }),
          { duration }
        );
      });
    });
    return () => {
      cancelAnimationFrame(first);
      if (second !== undefined) cancelAnimationFrame(second);
    };
  }, [lodKey, instance, getCenter, minZoom, maxZoom]);

  return { rememberAnchor, toEffectiveZoom };
};
