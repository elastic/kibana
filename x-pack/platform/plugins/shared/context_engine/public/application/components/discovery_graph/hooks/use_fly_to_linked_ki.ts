/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useReactFlow } from '@xyflow/react';
import { useEffect, useRef } from 'react';
import type { DiscoveryFocus } from '../types';

interface UseFlyToLinkedKiArgs {
  kiId: string | undefined;
  linkedTypeId: string | undefined;
  isShown: boolean;
  focus: DiscoveryFocus;
  goToFocus: (next: DiscoveryFocus) => void;
}

/** Focuses the type of a selected KI that is not drawn, once per KI, so the user can still move away. */
export const useFlyToLinkedKi = ({
  kiId,
  linkedTypeId,
  isShown,
  focus,
  goToFocus,
}: UseFlyToLinkedKiArgs): void => {
  // The camera can't move before React Flow sets up its viewport.
  const { viewportInitialized } = useReactFlow();
  const handledKiIdRef = useRef<string>();

  useEffect(() => {
    if (kiId === undefined || isShown) {
      handledKiIdRef.current = kiId;
      return;
    }
    if (handledKiIdRef.current === kiId || linkedTypeId === undefined || !viewportInitialized) {
      return;
    }
    handledKiIdRef.current = kiId;
    if (linkedTypeId !== focus) {
      goToFocus(linkedTypeId);
    }
  }, [kiId, linkedTypeId, isShown, focus, goToFocus, viewportInitialized]);
};
