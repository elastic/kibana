/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

import { SPACES_QUERY_KEY, useSpaces } from '../../nav_control/hooks/use_spaces';
import type { SpacesManager } from '../../spaces_manager';

export { SPACES_QUERY_KEY };

export const useSpacesInfo = (spacesManager: SpacesManager) => {
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const { data: spaces, isLoading, refetch, isRefetching } = useSpaces(spacesManager);

  useEffect(() => {
    const sub = spacesManager.onActiveSpaceChange$.subscribe((activeSpace) => {
      const foundSpace = spaces?.find((s) => s.id === activeSpace.id);

      if (!foundSpace) {
        // if the space is not found, cause a refetch of the spaces query
        refetch();
      }

      setActiveSpaceId(activeSpace.id);
    });

    return () => sub.unsubscribe();
  }, [spacesManager, spaces, refetch]);

  return { 
    spaces, 
    isLoading: isLoading || isRefetching, 
    activeSpaceId, 
    refetch,
  };
}
