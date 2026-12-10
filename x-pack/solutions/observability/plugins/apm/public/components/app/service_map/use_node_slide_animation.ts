/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { Node, XYPosition } from '@xyflow/react';
import {
  animateNodesTo,
  getPositionAt,
  type NodeMove,
} from '../../shared/service_map/animate_node_positions';
import { NODE_SLIDE_DURATION_MS } from './constants';
import { useReducedMotion } from './use_reduced_motion';

export interface NodeSlideAnimation {
  /** Slides the nodes along `moves`, from where they are now. Nodes still sliding from before are finished first. */
  slideNodes: (moves: ReadonlyMap<string, NodeMove>) => void;
  /** Puts the sliding nodes at the end of their moves at once, except `exceptIds`, which stay where they are. */
  finishSlide: (exceptIds?: ReadonlySet<string>) => void;
}

interface Slide {
  moves: ReadonlyMap<string, NodeMove>;
  startTime: number;
  /** Progress of the last frame that was set, so a frame knows where the one before put the nodes. */
  lastProgress: number;
  frameId?: number;
}

/** Where each node is at `progress` of its move. */
const getPositionsAt = (
  moves: ReadonlyMap<string, NodeMove>,
  progress: number
): Map<string, XYPosition> =>
  new Map([...moves].map(([id, move]) => [id, getPositionAt(move, progress)] as const));

const withoutIds = (
  moves: ReadonlyMap<string, NodeMove>,
  ids: ReadonlySet<string>
): Map<string, NodeMove> => new Map([...moves].filter(([id]) => !ids.has(id)));

/**
 * Slides nodes to new positions over `NODE_SLIDE_DURATION_MS`, one frame at a time through
 * `setNodes`, so React Flow moves their edges with them. A node that something else moves or
 * replaces while it slides, such as a drag or a new layout, is let go. When the user prefers reduced
 * motion, the nodes jump to the end of their moves.
 */
export function useNodeSlideAnimation<T extends Node>(
  setNodes: Dispatch<SetStateAction<T[]>>
): NodeSlideAnimation {
  const { getAnimationDuration } = useReducedMotion();
  const duration = getAnimationDuration(NODE_SLIDE_DURATION_MS);
  const slideRef = useRef<Slide | null>(null);

  // Sets one frame. The updater only reads what it is given, so it can run more than once.
  const setFrame = useCallback(
    (moves: ReadonlyMap<string, NodeMove>, lastProgress: number, progress: number) => {
      const lastPositions = getPositionsAt(moves, lastProgress);
      setNodes(
        (currentNodes) => animateNodesTo(currentNodes, moves, lastPositions, progress).nodes
      );
    },
    [setNodes]
  );

  const finishSlide = useCallback(
    (exceptIds: ReadonlySet<string> = new Set()) => {
      const slide = slideRef.current;
      if (!slide) {
        return;
      }
      slideRef.current = null;
      if (slide.frameId !== undefined) {
        cancelAnimationFrame(slide.frameId);
      }
      setFrame(withoutIds(slide.moves, exceptIds), slide.lastProgress, 1);
    },
    [setFrame]
  );

  const slideNodes = useCallback(
    (moves: ReadonlyMap<string, NodeMove>) => {
      // The new moves start where the nodes are now, so those nodes are not finished first.
      finishSlide(new Set(moves.keys()));
      if (moves.size === 0) {
        return;
      }
      if (duration <= 0) {
        setFrame(moves, 0, 1);
        return;
      }

      const slide: Slide = { moves, startTime: performance.now(), lastProgress: 0 };
      const step = (now: number) => {
        if (slideRef.current !== slide) {
          return;
        }
        const progress = Math.min((now - slide.startTime) / duration, 1);
        setFrame(moves, slide.lastProgress, progress);
        slide.lastProgress = progress;
        if (progress < 1) {
          slide.frameId = requestAnimationFrame(step);
        } else {
          slideRef.current = null;
        }
      };
      slideRef.current = slide;
      slide.frameId = requestAnimationFrame(step);
    },
    [duration, finishSlide, setFrame]
  );

  // Nothing is set once the map is gone.
  useEffect(() => {
    return () => {
      const frameId = slideRef.current?.frameId;
      if (frameId !== undefined) {
        cancelAnimationFrame(frameId);
      }
      slideRef.current = null;
    };
  }, []);

  return { slideNodes, finishSlide };
}
