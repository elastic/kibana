/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import { useListKi } from '../../../hooks/use_list_ki';
import { packKiLayout } from '../graph/layout/pack_layout';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode } from '../types';

interface UseDiscoveryKiNodesResult {
  kiNodes: DiscoveryNode[];
  isPending: boolean;
  error: Error | undefined;
  total: number;
  /** The focused type has more KIs than the page shows. */
  isCapped: boolean;
}

export const useDiscoveryKiNodes = (
  aiIndexId: string,
  layout: DiscoveryLayout,
  focus: DiscoveryFocus
): UseDiscoveryKiNodesResult => {
  const focusNode = focus === undefined ? undefined : layout.byId.get(focus);
  const typeNode = focusNode?.level === 'type' ? focusNode : undefined;

  const { kis, total, error, isLoading, isPreviousData } = useListKi({
    aiIndexId,
    type: typeNode?.key,
    size: MAX_KI_PAGE_SIZE,
    enabled: typeNode !== undefined,
  });

  const isPending = typeNode !== undefined && (isLoading || isPreviousData);
  const isCapped = typeNode !== undefined && total > MAX_KI_PAGE_SIZE;

  const kiNodes = useMemo(() => {
    if (typeNode === undefined || isPending) {
      return [];
    }
    return packKiLayout(typeNode, kis);
  }, [typeNode, isPending, kis]);

  return {
    kiNodes,
    isPending,
    error,
    total,
    isCapped,
  };
};
