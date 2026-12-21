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
  MOBILE_HOST_TRACES_ROWS,
  mobileHostTracesQuery,
  type MobileHostTraceRow,
} from '../../../common/mobile/network';
import type { MobileHostCoverageResponse } from '../../../common/types/network';
import { runEsql, timeFilter } from '../../lib/esql';
import { countHostCoverage } from '../network/otel/count_host_coverage';

const toEpochMs = (timestamp: string): number | null => {
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : null;
};

/**
 * The traces of a mobile application's requests by request host, and how many have a backend span.
 * The traces are read in one query, up to `MOBILE_HOST_TRACES_ROWS` pairs; past them the response
 * says it was cut short. A trace with a backend span counts as reached for every host it called, as
 * the span is not tied to one of its requests.
 */
export const getMobileHostCoverage = async ({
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
  /** The indices backend spans are in, read only when there is a trace to look for. */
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
}): Promise<MobileHostCoverageResponse> => {
  const rows = await runEsql<MobileHostTraceRow>(
    esClient,
    'get_mobile_host_traces',
    mobileHostTracesQuery(filters, { environment, indices, kuery }),
    timeFilter(start, end, undefined),
    timeZone
  );
  const isTruncated = rows.length > MOBILE_HOST_TRACES_ROWS;
  const buckets = rows.slice(0, MOBILE_HOST_TRACES_ROWS).map((row) => ({
    trace: row.trace_id,
    host: row.host,
    ...(row.request_cluster ? { cluster: row.request_cluster } : {}),
    first: toEpochMs(row.first_seen),
    last: toEpochMs(row.last_seen),
  }));
  if (buckets.length === 0) {
    return { hosts: [], isTruncated };
  }
  const hosts = await countHostCoverage({
    esClient,
    logger,
    sources: [{ fetchPage: async () => ({ buckets, isComplete: true }) }],
    backendIndices: await getBackendIndices(),
    start,
    end,
    excludeServiceName: filters.serviceName,
  });
  return { hosts, isTruncated };
};
