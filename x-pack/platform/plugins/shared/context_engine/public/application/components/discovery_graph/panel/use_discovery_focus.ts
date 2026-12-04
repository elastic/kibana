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
  const focusTimeoutRef = useRef<number>();

  useEffect(() => () => window.clearTimeout(focusTimeoutRef.current), []);

  useEffect(() => {
    if (focus !== undefined && !layout.byId.has(focus)) {
      window.clearTimeout(focusTimeoutRef.current);
      setFocus(undefined);
      flyToFocus(undefined);
    }
  }, [focus, flyToFocus, layout]);

  const goToFocus = useCallback(
    (next: DiscoveryFocus) => {
      window.clearTimeout(focusTimeoutRef.current);
      flyToFocus(next);

      if (isZoomingOut(layout, focus, next)) {
        // Circles on the focus path hide their label. Dropping the focus before the camera
        // arrives would show those labels at the current, much larger, zoom.
        focusTimeoutRef.current = window.setTimeout(() => setFocus(next), CAMERA_DURATION_MS);
      } else {
        setFocus(next);
      }
    },
    [flyToFocus, focus, layout]
  );

  const focusUp = useCallback(() => {
    if (focus === undefined) {
      return;
    }
    goToFocus(layout.byId.get(focus)?.parentId);
  }, [focus, goToFocus, layout]);

  return { focus, goToFocus, focusUp };
};
