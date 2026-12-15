/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import {
  MOBILE_REQUEST_FILTER_COLUMNS,
  MOBILE_REQUEST_FILTER_COUNT,
  mobileRequestEnvironmentSource,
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
  /** The page's filters; the tab's KQL query is `kuery`. */
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** The Network tab's KQL query on the span fields, validated by the route. */
  kuery?: string;
  /** The time zone a KQL date without an offset is read in, as on the tables and trends. */
  timeZone?: string;
}

/**
 * The options of the mobile filters and the environments on the Network tab, from the HTTP
 * requests it counts, each with its requests: a request's own network and country, not those its
 * session ended on.
 */
export const getMobileRequestFilterOptions = async ({
  esClient,
  indices,
  filters: { serviceName, filters },
  start,
  end,
  environment,
  kuery,
  timeZone,
}: GetMobileRequestFilterOptionsParams): Promise<MobileRequestFilterOptionsResponse> => {
  const range = timeFilter(start, end, undefined);
  const [options, environmentRows] = await Promise.all([
    getMobileFilterOptions({
      esClient,
      operationName: 'get_mobile_request_filter_options',
      sourceOf: (otherFilters) =>
        mobileRequestFilterSource(
          { serviceName, filters: otherFilters },
          { environment, indices, kuery }
        ),
      fields: MOBILE_REQUEST_FILTER_COLUMNS,
      count: MOBILE_REQUEST_FILTER_COUNT,
      filters,
      scopeOf: () => range,
      timeZone,
    }),
    // Every environment of the range, whatever the filters and KQL query, as the environment picker
    // lists them on the other tabs.
    runEsql<EnvironmentRow>(
      esClient,
      'get_mobile_request_environments',
      withEnvironmentCounts(mobileRequestEnvironmentSource(serviceName, { indices })),
      range
    ),
  ]);
  return { options, environments: toEnvironments(environmentRows) };
};
