/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import { getKiId } from '../helpers';
import type { KiNode } from '../types';
import { useSelectedKiId } from './use_selected_ki_id';

interface UseSelectedKiNodeResult {
  /** Also set when the graph does not draw the selected KI. */
  selectedKiId: string | undefined;
  selectedKi: KiNode | undefined;
  selectKi: (kiNodeId: string) => void;
  deselectKi: () => void;
}

export const useSelectedKiNode = (
  kiNodes: readonly KiNode[],
  isPending: boolean
): UseSelectedKiNodeResult => {
  const { selectedKiId, setSelectedKiId } = useSelectedKiId();
  const selectedKi = kiNodes.find(({ ki }) => ki.id === selectedKiId);
  const isShown = selectedKi !== undefined;

  const shownKiIdRef = useRef<string>();

  useEffect(() => {
    if (isShown) {
      shownKiIdRef.current = selectedKiId;
      return;
    }
    if (shownKiIdRef.current !== selectedKiId) {
      shownKiIdRef.current = undefined;
      return;
    }
    // It was shown and is gone once loading ends: the user left its type.
    if (selectedKiId !== undefined && !isPending) {
      setSelectedKiId(undefined);
    }
  }, [isShown, selectedKiId, isPending, setSelectedKiId]);

  const selectKi = useCallback(
    (kiNodeId: string) => setSelectedKiId(getKiId(kiNodeId)),
    [setSelectedKiId]
  );

  const deselectKi = useCallback(() => setSelectedKiId(undefined), [setSelectedKiId]);

  return { selectedKiId, selectedKi, selectKi, deselectKi };
};
