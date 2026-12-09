/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useSyncExternalStore } from 'react';

const subscribeToFullscreenChanges = (onChange: () => void): (() => void) => {
  document.addEventListener('fullscreenchange', onChange);
  return () => document.removeEventListener('fullscreenchange', onChange);
};

/**
 * Fullscreen state of `target`, which goes fullscreen through the browser's Fullscreen API.
 * The browser owns that state (the viewer can leave with Escape), so it is read from the document
 * rather than kept as a toggle of our own. `isSupported` is false where the API is missing or the
 * page may not use it, so a host can leave the control out instead of showing one that does
 * nothing.
 */
export const useFullscreen = (
  target: HTMLElement | null
): { isSupported: boolean; isFullscreen: boolean; toggle: () => void } => {
  const isSupported = typeof document !== 'undefined' && document.fullscreenEnabled === true;

  const isFullscreen = useSyncExternalStore(
    subscribeToFullscreenChanges,
    () => target !== null && document.fullscreenElement === target,
    () => false
  );

  const toggle = useCallback(() => {
    if (!target) {
      return;
    }
    // The browser may refuse (permissions policy, no user gesture); the control then does nothing.
    const request =
      document.fullscreenElement === target
        ? document.exitFullscreen()
        : target.requestFullscreen();
    request.catch(() => undefined);
  }, [target]);

  return { isSupported, isFullscreen, toggle };
};
