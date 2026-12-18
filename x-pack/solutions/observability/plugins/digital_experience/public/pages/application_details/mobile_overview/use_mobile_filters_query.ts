/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { useEnvironment } from '../../../hooks/use_environment';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import type { MobileApplicationTabId } from '../../../../common/types/applications';
import { useTimeRange } from '../../../hooks/use_time_range';
import { toTimeRangeQuery, type TimeRangeQuery } from '../../../utils/time_range_query';
import { useMobileKuery } from './use_mobile_kuery';

export interface MobileFiltersQuery extends TimeRangeQuery {
  /** The page's filters, as `mobileFiltersParam` encodes them. */
  filters?: string;
  /** The tab's KQL query, on the fields of the data it reads. */
  kuery?: string;
}

export interface MobileFiltersQueryState {
  /** The query the mobile routes take, its relative times resolved when called. */
  toQuery: () => MobileFiltersQuery;
  /** The URL's range and filters, not the times they resolve to: changes when the query does. */
  key: string;
}

/**
 * The URL's range, environment, filters and the tab's KQL query, as the mobile routes take them. A
 * fetch calls `toQuery` each time, so a refresh resolves "now" again.
 */
export const useMobileFiltersQuery = ({
  timeZone,
  tab = 'overview',
  appliesKuery = true,
}: {
  timeZone?: string;
  tab?: MobileApplicationTabId;
  /** Whether the route applies the KQL query; without, a new query neither changes nor sends it. */
  appliesKuery?: boolean;
} = {}): MobileFiltersQueryState => {
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { param: filters } = useMobileFilters();
  const { kuery: tabKuery } = useMobileKuery(tab);
  const kuery = appliesKuery ? tabKuery : undefined;

  const toQuery = useCallback(
    () => ({ ...toTimeRangeQuery(timeRange, environment, timeZone), filters, kuery }),
    [timeRange, environment, timeZone, filters, kuery]
  );
  return { toQuery, key: JSON.stringify([timeRange, environment, timeZone, filters, kuery]) };
};
