/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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
 * connection type and carrier. The queries apply the page's filters, the environment and the
 * tab's KQL query, as ES|QL `KQL()` on the span fields read in `timeZone`, as Lens runs the trends';
 * the request's filter carries the range. The route adds whether the user reads every traces index.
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
  kuery,
  timeZone,
}: {
  esClient: TracedElasticsearchClient;
  /** The indices backend spans are in, read only when an endpoint has a trace. */
  getBackendIndices: () => Promise<string>;
  logger: Logger;
  /** The traces sources, the space's remote clusters' included, e.g. `toSources(indices.traces)`. */
  indices: readonly string[];
  /** The page's filters; the tab's KQL query is `kuery`. */
  filters: MobilePanelFilters;
  start: number;
  end: number;
  environment?: string;
  /** The tab's KQL query on the span fields, validated by the route. */
  kuery?: string;
  /** The time zone a KQL date without an offset is read in. */
  timeZone?: string;
}): Promise<Omit<MobileNetworkResponse, 'isPartial'>> => {
  const filter = timeFilter(start, end, undefined);
  const options = { environment, indices, kuery };
  const [rows, connectionRows] = await Promise.all([
    runEsql<MobileEndpointRow>(
      esClient,
      'get_mobile_network',
      mobileEndpointsQuery(filters, options),
      filter,
      timeZone
    ),
    runEsql<MobileConnectionRow>(
      esClient,
      'get_mobile_network_connections',
      mobileConnectionsQuery(filters, options),
      filter,
      timeZone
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
