/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';

import { useQueryClient } from '@kbn/react-query';

import type { Space } from '../../../common';
import { SPACES_QUERY_KEY, useSpaces } from '../../nav_control/hooks/use_spaces';
import type { SpacesManager } from '../../spaces_manager';

export { SPACES_QUERY_KEY };

export const useSpacesInfo = (spacesManager: SpacesManager) => {
  const [activeSpaceId, setActiveSpaceId] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const { data: spaces, isLoading, refetch, isRefetching } = useSpaces(spacesManager);

  useEffect(() => {
    const sub = spacesManager.onActiveSpaceChange$.subscribe((activeSpace) => {
      queryClient.setQueryData<Space[]>(SPACES_QUERY_KEY, (cachedSpaces) => {
        if (!cachedSpaces) {
          return cachedSpaces;
        }

        const exists = cachedSpaces.some((space) => space.id === activeSpace.id);
        return exists ? cachedSpaces : [...cachedSpaces, activeSpace];
      });

      setActiveSpaceId(activeSpace.id);
    });

    return () => sub.unsubscribe();
  }, [spacesManager, queryClient]);

  return {
    spaces,
    isLoading: isLoading || isRefetching,
    activeSpaceId,
    refetch,
  };
};
