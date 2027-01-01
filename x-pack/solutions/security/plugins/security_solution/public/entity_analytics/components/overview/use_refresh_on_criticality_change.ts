/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQueryClient } from '@kbn/react-query';
import { useOnAssetCriticalityToolEvent } from '../../hooks/use_on_asset_criticality_tool_event';
import { ENTITY_GRID_QUERY_KEY } from '../home/entities_grid/common';
import { ASSET_CRITICALITY_DISTRIBUTION_QUERY_KEY } from './asset_criticality_section/use_asset_criticality_distribution';
import { WATCHLIST_RISK_COUNTS_QUERY_KEY } from './watchlists_section/use_watchlist_risk_counts';

/**
 * Refreshes the overview sections that show criticality or the risk it drives after "Assign with AI" action.
 */
export const useRefreshOnCriticalityChange = (): void => {
  const queryClient = useQueryClient();
  useOnAssetCriticalityToolEvent(() => {
    // Asset criticality section.
    queryClient.invalidateQueries({ queryKey: [ASSET_CRITICALITY_DISTRIBUTION_QUERY_KEY] });
    // Top riskiest entities (reads the entity grid).
    queryClient.invalidateQueries({ queryKey: [ENTITY_GRID_QUERY_KEY] });
    // Watchlists: members by risk level.
    queryClient.invalidateQueries({ queryKey: [WATCHLIST_RISK_COUNTS_QUERY_KEY] });
  });
};
