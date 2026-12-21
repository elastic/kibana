/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useState } from 'react';
import type { KiNode } from '../types';

interface UseSelectedKiNodeResult {
  selectedKi: KiNode | undefined;
  selectKi: (kiNodeId: string) => void;
  deselectKi: () => void;
}

export const useSelectedKiNode = (
  kiNodes: readonly KiNode[],
  isPending: boolean
): UseSelectedKiNodeResult => {
  const [selectedKiNodeId, setSelectedKiNodeId] = useState<string | undefined>();
  const selectedKi = kiNodes.find(({ id }) => id === selectedKiNodeId);

  // Keep the id while the list loads; drop it once loading ends and the node is gone.
  const isSelectionStale = selectedKiNodeId !== undefined && selectedKi === undefined && !isPending;

  useEffect(() => {
    if (isSelectionStale) {
      setSelectedKiNodeId(undefined);
    }
  }, [isSelectionStale]);

  const deselectKi = useCallback(() => setSelectedKiNodeId(undefined), []);

  return { selectedKi, selectKi: setSelectedKiNodeId, deselectKi };
};
