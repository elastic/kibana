/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQueryClient } from '@kbn/react-query';
import { useOnAssetCriticalityToolEvent } from '../../hooks/use_on_asset_criticality_tool_event';

/**
 * Query key prefix for overview data that depends on asset criticality.
 * Start the query key of every such section with it so it refreshes when
 * criticality is assigned from the chat.
 */
export const OVERVIEW_CRITICALITY_QUERY_KEY = 'overview-criticality';

export const useRefreshOnCriticalityChange = (): void => {
  const queryClient = useQueryClient();
  useOnAssetCriticalityToolEvent(() => {
    queryClient.invalidateQueries([OVERVIEW_CRITICALITY_QUERY_KEY]);
  });
};
