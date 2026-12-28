/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useReactFlowStoreApi } from '@xyflow/react';
import { useCallback, useRef, type RefCallback } from 'react';
import { ZOOM_CSS_VARIABLE } from '../../constants';

/** Mirrors the React Flow zoom on the canvas element, so nodes can size labels and borders in CSS. */
export const useZoomCssVariable = (): RefCallback<HTMLDivElement> => {
  const { viewportStore: store } = useReactFlowStoreApi();
  const unsubscribeRef = useRef<() => void>();

  return useCallback(
    (element: HTMLDivElement | null) => {
      unsubscribeRef.current?.();
      unsubscribeRef.current = undefined;

      if (!element) {
        return;
      }

      let lastZoom: number | undefined;
      const setZoom = ({ transform: [, , zoom] }: ReturnType<typeof store.getState>) => {
        if (zoom === lastZoom) {
          return;
        }
        lastZoom = zoom;
        element.style.setProperty(ZOOM_CSS_VARIABLE, String(zoom));
      };

      setZoom(store.getState());
      unsubscribeRef.current = store.subscribe(setZoom);
    },
    [store]
  );
};
