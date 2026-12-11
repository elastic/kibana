/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { CAMERA_DURATION_MS } from '../constants';
import { useDiscoveryCamera } from '../graph/canvas/use_camera';
import { isZoomingOut } from '../graph/focus/focus';
import type { DiscoveryFocus, DiscoveryLayout } from '../types';

interface UseDiscoveryFocusResult {
  focus: DiscoveryFocus;
  goToFocus: (next: DiscoveryFocus) => void;
  /** Zooms out one level. */
  focusUp: () => void;
}

export const useDiscoveryFocus = (layout: DiscoveryLayout): UseDiscoveryFocusResult => {
  const [focus, setFocus] = useState<DiscoveryFocus>();
  const { flyToFocus } = useDiscoveryCamera();
  // Where the user last sent the camera. `focus` lags behind it while zooming out.
  const destinationRef = useRef<DiscoveryFocus>();
  const zoomOutTimeoutRef = useRef<number>();

  useEffect(() => () => window.clearTimeout(zoomOutTimeoutRef.current), []);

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

  const focusUp = useCallback(() => {
    const destination = destinationRef.current;
    if (destination === undefined) {
      return;
    }
    goToFocus(layout.byId.get(destination)?.parentId);
  }, [goToFocus, layout]);

  return { focus, goToFocus, focusUp };
};
