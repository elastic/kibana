/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useReactFlow, useStoreApi, type Viewport } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CAMERA_DURATION_MS } from '../constants';
import { useDiscoveryCamera } from '../graph/canvas/use_camera';
import { computeReveal } from '../graph/focus/compute_reveal';
import { isZoomingOut } from '../graph/focus/focus';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';

interface UseDiscoveryFocusResult {
  focus: DiscoveryFocus;
  goToFocus: (next: DiscoveryFocus) => void;
  /** Zooms out one level. */
  focusUp: () => void;
  /** Updates the focus from the live camera viewport, without moving the camera. */
  revealFromViewport: (viewport: Viewport) => void;
}

/**
 * The drill-down focus and the camera that follows it. `initialFocus` is the node focused on
 * mount (when the layout has it); a later change of it refocuses once, like a click.
 */
export const useDiscoveryFocus = (
  layout: DiscoveryLayout,
  initialFocus?: DiscoveryFocus
): UseDiscoveryFocusResult => {
  const [focus, setFocus] = useState<DiscoveryFocus>(() =>
    initialFocus !== undefined && layout.byId.has(initialFocus) ? initialFocus : undefined
  );
  const { flyToFocus } = useDiscoveryCamera();
  const store = useStoreApi();
  const { viewportInitialized } = useReactFlow();
  // Where the camera is headed or was last revealed. `focus` lags behind it while zooming out.
  const destinationRef = useRef<DiscoveryFocus>(focus);
  const zoomOutTimeoutRef = useRef<number>();
  // The mount focus is rendered at once; the camera can only fly once React Flow's viewport exists.
  const pendingInitialFlightRef = useRef<DiscoveryFocus>(focus);
  const lastInitialFocusRef = useRef(initialFocus);

  useEffect(() => () => window.clearTimeout(zoomOutTimeoutRef.current), []);

  useEffect(() => {
    if (!viewportInitialized || pendingInitialFlightRef.current === undefined) {
      return;
    }
    flyToFocus(pendingInitialFlightRef.current);
    pendingInitialFlightRef.current = undefined;
  }, [flyToFocus, viewportInitialized]);

  useEffect(() => {
    if (focus !== undefined && !layout.byId.has(focus)) {
      window.clearTimeout(zoomOutTimeoutRef.current);
      destinationRef.current = undefined;
      setFocus(undefined);
      flyToFocus(undefined);
    }
  }, [focus, flyToFocus, layout]);

  const goToFocus = useCallback(
    (next: DiscoveryFocus) => {
      const isZoomOut = isZoomingOut(layout, destinationRef.current, next);
      destinationRef.current = next;
      window.clearTimeout(zoomOutTimeoutRef.current);
      flyToFocus(next);

      if (!isZoomOut) {
        setFocus(next);
        return;
      }
      // Circles on the focus path hide their label. Dropping the focus before the camera
      // arrives would show those labels at the current, much larger, zoom.
      zoomOutTimeoutRef.current = window.setTimeout(() => setFocus(next), CAMERA_DURATION_MS);
    },
    [flyToFocus, layout]
  );

  useEffect(() => {
    if (initialFocus === lastInitialFocusRef.current) {
      return;
    }
    lastInitialFocusRef.current = initialFocus;
    if (initialFocus !== undefined && layout.byId.has(initialFocus)) {
      goToFocus(initialFocus);
    }
  }, [goToFocus, initialFocus, layout]);

  const focusUp = useCallback(() => {
    const destination = destinationRef.current;
    if (destination === undefined) {
      return;
    }
    goToFocus(layout.byId.get(destination)?.parentId);
  }, [goToFocus, layout]);

  const revealFromViewport = useCallback(
    (viewport: Viewport) => {
      // Pane size in px, read from the store so the callback stays stable across resizes.
      const { width, height } = store.getState();
      // Use the destination, not `focus`: `focus` lags behind it while a zoom-out is pending.
      const current = destinationRef.current;
      const next = computeReveal({ layout, focus: current, viewport, width, height });
      if (next === current) {
        return;
      }
      // The user took over, so a pending delayed zoom-out is stale. The camera is already
      // where they put it, so only the focus changes (no flight).
      window.clearTimeout(zoomOutTimeoutRef.current);
      destinationRef.current = next;
      setFocus(next);
    },
    [layout, store]
  );

  return { focus, goToFocus, focusUp, revealFromViewport };
};
