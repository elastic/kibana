/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import {
  MOBILE_REQUEST_FILTER_COLUMNS,
  mobileHttpRequests,
  mobileRequestFilterSource,
} from '../../../common/mobile/network';
import type { MobileRequestFilterOptionsResponse } from '../../../common/types/network';
import { runEsql, timeFilter } from '../../lib/esql';
import { getMobileFilterOptions } from '../../lib/mobile/filter_options';
import { withEnvironmentCounts } from '../../lib/mobile/queries';
import { toEnvironments, type EnvironmentRow } from '../../lib/mobile/rows';

export interface GetMobileRequestFilterOptionsParams {
  esClient: TracedElasticsearchClient;
  /** The traces sources, the space's remote clusters' included, e.g. `toSources(indices.traces)`. */
  indices: readonly string[];
  /** The page's filters and the Network tab's KQL query on the span fields. */
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
}

/**
 * The options of the mobile filters and the environments on the Network tab, from the HTTP
 * requests it counts, each with its requests: a request's own network and country, not those its
 * session ended on.
 */
export const getMobileRequestFilterOptions = async ({
  esClient,
  indices,
  filters: { serviceName, filters, kuery },
  start,
  end,
  environment,
}: GetMobileRequestFilterOptionsParams): Promise<MobileRequestFilterOptionsResponse> => {
  const range = timeFilter(start, end, undefined);
  const scope: estypes.QueryDslQueryContainer = kuery
    ? { bool: { filter: [range, kuery] } }
    : range;
  const [options, environmentRows] = await Promise.all([
    getMobileFilterOptions({
      esClient,
      operationName: 'get_mobile_request_filter_options',
      sourceOf: (otherFilters) =>
        mobileRequestFilterSource({ serviceName, filters: otherFilters }, { environment, indices }),
      fields: MOBILE_REQUEST_FILTER_COLUMNS,
      count: 'COUNT(*)',
      filters,
      scopeOf: () => scope,
    }),
    // Every environment of the range, as the environment picker lists them on the other tabs.
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_request_environments',
      withEnvironmentCounts(mobileHttpRequests({ serviceName }, { indices })),
      range
    ),
  ]);
  return { options, environments: toEnvironments(environmentRows) };
};
