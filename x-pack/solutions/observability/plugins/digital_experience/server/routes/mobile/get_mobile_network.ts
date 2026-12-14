/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { Logger } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { MobilePanelFilters } from '../../../common/mobile/filters';
import {
  mobileConnectionsQuery,
  mobileEndpointsQuery,
  toMobileConnection,
  toMobileEndpoint,
  type MobileConnectionRow,
  type MobileEndpointRow,
} from '../../../common/mobile/network';
import type { MobileNetworkResponse } from '../../../common/types/network';
import { runEsql, timeFilter } from '../../lib/esql';
import { withBackendSpans } from '../network/otel/with_backend_spans';

/**
 * The Network tab of a mobile application, read from its request spans: its endpoints by request
 * count, with the backend spans of the sample requests' traces counted, and its requests by
 * connection type and carrier. The queries apply the page's filters and the environment; the
 * request's filter carries the range and the tab's KQL query, which is on the span fields. The
 * route adds whether the user reads every traces index.
 */
export const getMobileNetwork = async ({
  esClient,
  getBackendIndices,
  logger,
  indices,
  filters,
  start,
  end,
  environment,
}: {
  esClient: TracedElasticsearchClient;
  /** The indices backend spans are in, read only when an endpoint has a trace. */
  getBackendIndices: () => Promise<string>;
  logger: Logger;
  /** The traces sources, the space's remote clusters' included, e.g. `toSources(indices.traces)`. */
  indices: readonly string[];
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
}): Promise<Omit<MobileNetworkResponse, 'isPartial'>> => {
  const { kuery } = filters;
  const range = timeFilter(start, end, undefined);
  const filter: estypes.QueryDslQueryContainer = kuery
    ? { bool: { filter: [range, kuery] } }
    : range;
  const options = { environment, indices };
  const [rows, connectionRows] = await Promise.all([
    runEsql<MobileEndpointRow>(
      esClient,
      'get_mobile_network',
      mobileEndpointsQuery(filters, options),
      filter
    ),
    runEsql<MobileConnectionRow>(
      esClient,
      'get_mobile_network_connections',
      mobileConnectionsQuery(filters, options),
      filter
    ),
  ]);
  const endpoints = await withBackendSpans(rows.map(toMobileEndpoint), {
    esClient,
    getBackendIndices,
    logger,
    excludeServiceName: filters.serviceName,
    description: 'the mobile traces',
  });
  return { endpoints, connections: connectionRows.map(toMobileConnection) };
};
