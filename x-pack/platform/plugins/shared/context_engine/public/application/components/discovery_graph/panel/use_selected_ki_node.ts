/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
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

  const selectedKi = useMemo(
    () => kiNodes.find(({ id }) => id === selectedKiNodeId),
    [kiNodes, selectedKiNodeId]
  );

  useEffect(() => {
    if (selectedKiNodeId === undefined) {
      return;
    }
    if (selectedKi !== undefined) {
      return;
    }
    if (isPending) {
      return;
    }
    setSelectedKiNodeId(undefined);
  }, [isPending, selectedKi, selectedKiNodeId]);

  const selectKi = useCallback((kiNodeId: string) => {
    setSelectedKiNodeId(kiNodeId);
  }, []);

  const deselectKi = useCallback(() => {
    setSelectedKiNodeId(undefined);
  }, []);

  return { selectedKi, selectKi, deselectKi };
};
