/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { NETWORK_FILTER_NAMES } from '../../../../common/tab_facets';
import type { ApplicationNetworkResponse } from '../../../../common/types/network';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import { toTabFilterOptions } from '../../../lib/otel/tab_filters';
import type { ApplicationSearch } from '../../application_tab_route';
import {
  NETWORK_HTTP_REQUESTS_SEARCH_SPAN_NAME,
  NETWORK_RESOURCES_SEARCH_SPAN_NAME,
} from '../constants';
import { httpRequestsSearch, resourcesSearch } from './search_requests';
import { toHttpRequests, toSlowestResources } from './to_network';
import { withBackendSpans } from './with_backend_spans';

/**
 * The HTTP requests and slowest resources of one EDOT Browser application, for its Network tab,
 * the requests with the backend spans of their sample traces counted.
 */
export const getOtelNetwork = async ({
  esClient,
  getBackendIndices,
  logger,
  ...searchParams
}: ApplicationSearch & {
  /** The indices backend spans are in, read only when a request has a trace. */
  getBackendIndices: () => Promise<string>;
  logger: Logger;
}): Promise<ApplicationNetworkResponse> => {
  const [{ aggregations: resources }, { aggregations: requests }] = await Promise.all([
    esClient.search(NETWORK_RESOURCES_SEARCH_SPAN_NAME, resourcesSearch(searchParams)),
    esClient.search(NETWORK_HTTP_REQUESTS_SEARCH_SPAN_NAME, httpRequestsSearch(searchParams)),
  ]);

  return {
    serviceName: searchParams.serviceName,
    httpRequests: await withBackendSpans(toHttpRequests(requests), {
      esClient,
      getBackendIndices,
      logger,
    }),
    slowestResources: toSlowestResources(resources),
    filterOptions: toTabFilterOptions(NETWORK_FILTER_NAMES, requests?.filterOptions),
    // Browser logs and client spans can each hold an environment the other lacks.
    environments: sortEnvironments([
      ...pickerEnvironments(resources),
      ...pickerEnvironments(requests),
    ]),
  };
};
