/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import { DISCOVER_APP_LOCATOR } from '@kbn/deeplinks-analytics';
import type { DiscoverAppLocator, DiscoverAppLocatorParams } from '@kbn/discover-plugin/common';
import type { SharePluginStart } from '@kbn/share-plugin/public';
import { QUERY_LOGS_INDEX, QUERY_LOGS_SELF_SEARCH } from '../../common/constants';
import {
  BACKGROUND_FILTER,
  CLUSTER_UUID_FIELD,
  DURATION_FIELD,
  getSourceFilter,
  PROBLEM_FILTERS,
  RANGES,
  SLOW_FILTER,
  TYPE_FIELD,
} from '../../common/query_filters';
import type { QueriesRequest } from '../../common/types';

export type QueryLogsDiscoverLocator = Pick<DiscoverAppLocator, 'getRedirectUrl'>;

export const getDiscoverLocator = (
  capabilities: Capabilities,
  locators: SharePluginStart['url']['locators']
): QueryLogsDiscoverLocator | undefined =>
  capabilities.discover_v2?.show === true
    ? locators.get<DiscoverAppLocatorParams>(DISCOVER_APP_LOCATOR)
    : undefined;

const dataViewId = 'query-logs-ad-hoc';

export const getDiscoverParams = ({
  range,
  to,
  clusterUuid,
  includeBackground,
  problem,
  slowOnly,
  queryType,
  source,
  sourceKind,
  sourceOwner,
  sortField,
  sortDirection,
}: QueriesRequest): DiscoverAppLocatorParams => ({
  dataViewId,
  dataViewSpec: { id: dataViewId, title: QUERY_LOGS_INDEX, timeFieldName: '@timestamp' },
  timeRange: {
    from: new Date(to - RANGES[range].duration).toISOString(),
    // Discover includes the upper bound, while the table uses lt.
    to: new Date(to - 1).toISOString(),
  },
  filters: [
    ...[QUERY_LOGS_SELF_SEARCH, ...(includeBackground ? [] : [BACKGROUND_FILTER])].map((query) => ({
      meta: { index: dataViewId, negate: true },
      query,
    })),
    ...[
      ...(clusterUuid ? [{ term: { [CLUSTER_UUID_FIELD]: clusterUuid } }] : []),
      ...(problem ? [PROBLEM_FILTERS[problem]] : []),
      ...(slowOnly ? [SLOW_FILTER] : []),
      ...(queryType ? [{ term: { [TYPE_FIELD]: queryType } }] : []),
      ...(source && sourceKind ? [getSourceFilter(source, sourceKind, sourceOwner)] : []),
    ].map((query) => ({ meta: { index: dataViewId }, query })),
  ],
  sort:
    sortField === 'duration'
      ? [
          [DURATION_FIELD, sortDirection],
          ['@timestamp', 'desc'],
        ]
      : [['@timestamp', sortDirection]],
});
