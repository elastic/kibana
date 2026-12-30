/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { mobileTabDiscoverEsql } from '../../../../common/mobile/discover';
import type { MobileApplicationTabId } from '../../../../common/types/applications';
import { useDiscoverHref } from '../../../hooks/use_discover_href';
import { useIndices } from '../../../hooks/use_indices';
import { useEnvironment } from '../../../hooks/use_environment';
import { useMobileFilters } from '../../../hooks/use_mobile_filters';
import { useProjectRouting } from '../../../hooks/use_project_routing';
import { useQueryParam } from '../../../hooks/use_query_param';
import { useTimeRange } from '../../../hooks/use_time_range';
import { MOBILE_KUERY_PARAMS } from './use_mobile_kuery';

/**
 * The Discover link of a mobile application's tab, `undefined` without access to Discover. Built
 * from the URL's filters and time range, so it matches what the tab shows: the Crashes tab's lists
 * its crashes, or freezes, by when they happened and the release that crashed, and the Network tab's
 * its HTTP requests with its KQL query. Under cross-project search the query carries the space's routing, as Discover
 * would otherwise restore its own picker's. Classic remote clusters aren't searched: the link reads
 * this cluster's events.
 */
export const useMobileDiscoverHref = (
  serviceName: string,
  tab: MobileApplicationTabId
): string | undefined => {
  const { timeRange } = useTimeRange();
  const { environment } = useEnvironment();
  const { filters } = useMobileFilters();
  const { value: crashKind } = useQueryParam('crashKind');
  // Only the Network tab's KQL query is on the events Discover lists; the others are on summaries.
  const { value: networkKuery } = useQueryParam(MOBILE_KUERY_PARAMS.network);
  const { isCrossProjectSearch } = useIndices();
  const spaceRouting = useProjectRouting();
  const projectRouting = isCrossProjectSearch ? spaceRouting : undefined;

  const esql = useMemo(
    () =>
      mobileTabDiscoverEsql(
        tab,
        { serviceName, filters },
        { environment, crashKind, projectRouting, networkKuery }
      ),
    [tab, serviceName, filters, environment, crashKind, projectRouting, networkKuery]
  );
  // The range as the URL has it, so Discover resolves "now" when the link is opened.
  const discoverTimeRange = useMemo(
    () => ({ from: timeRange.rangeFrom, to: timeRange.rangeTo }),
    [timeRange.rangeFrom, timeRange.rangeTo]
  );
  return useDiscoverHref(esql, discoverTimeRange);
};

/**
 * Whether the Discover link reads this cluster alone while the views read remote clusters too:
 * classic remote clusters are selected, which Discover's links don't search yet. Not under
 * cross-project search, which routes Discover to the space's projects as it routes the views.
 */
export const useIsDiscoverLocalOnly = (): boolean => {
  const { indices, isCrossProjectSearch } = useIndices();
  return !isCrossProjectSearch && indices.traces.includes(':');
};
