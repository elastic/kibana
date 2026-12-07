/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { api_entity_analytics_watchlists_management_create_gen_CreateWatchlistRequestBodyInput as CreateWatchlistRequestBodyInput } from '@kbn/security-solution-entity-analytics-common';
import { useCreateWatchlist } from './use_create_watchlist';
import { useUpdateWatchlist } from './use_update_watchlist';

export interface UseWatchlistMutationsParams {
  watchlist: CreateWatchlistRequestBodyInput;
  watchlistId?: string;
  spaceId?: string;
  isEditMode: boolean;
  hasEntitySourceChanges?: boolean;
  onSuccess: () => void;
}

export const useWatchlistMutations = ({
  watchlist,
  watchlistId,
  spaceId,
  isEditMode,
  hasEntitySourceChanges,
  onSuccess,
}: UseWatchlistMutationsParams) => {
  const createMutation = useCreateWatchlist({
    watchlist,
    spaceId,
    onSuccess,
  });
  const updateMutation = useUpdateWatchlist({
    watchlistId,
    watchlist,
    spaceId,
    hasEntitySourceChanges,
    onSuccess,
  });

  return {
    createMutation,
    updateMutation,
    mutation: isEditMode ? updateMutation : createMutation,
  };
};
