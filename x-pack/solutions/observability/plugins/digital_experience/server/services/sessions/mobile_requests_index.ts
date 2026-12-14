/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IndicesPutIndexTemplateRequest } from '@elastic/elasticsearch/lib/api/types';
import {
  MOBILE_REQUESTS_INDEX_PATTERN,
  MOBILE_REQUESTS_INDEX_TEMPLATE_NAME,
  MOBILE_REQUESTS_VERSION,
} from '../../../common/sessions';
import { count, keyword, sessionsMetaOf } from './sessions_index';

/** A request of a rollup: the slowest, or the slowest failed, of its minute. */
export interface MobileRequestSample {
  duration_ms: number;
  trace_id: string;
  /** When the request started. */
  start: string;
}

/**
 * The HTTP requests of one minute that share a service, environment, OS, release, method, host,
 * endpoint and connection, as the mobile requests task writes them. Each span counts once.
 */
export interface MobileRequestRollupDocument {
  /** The start of the minute, so Lens and the time filter read the rollups as any time series. */
  '@timestamp': string;
  service: { name: string };
  /** `deployment.environment`, which the environment filter reads with `environment_name`. */
  environment: string | null;
  /** `deployment.environment.name`. */
  environment_name: string | null;
  os: { name: string | null };
  /** `service.version`. */
  release: string | null;
  http: { method: string };
  /** `null` when the request names no server. */
  host: string | null;
  /** The normalized path or URL template; `null` when the requests record no URL at all. */
  endpoint: string | null;
  network: { connection_type: string | null; carrier: string | null };
  count: number;
  /** The requests with a status or an error span status, which the failure rate divides by. */
  with_outcome: number;
  successes: number;
  redirects: number;
  client_errors: number;
  server_errors: number;
  /** No status and an error span status. */
  network_failures: number;
  duration: {
    /** The summed duration of the timed requests, unrounded. */
    sum_ms: number;
    count: number;
    /**
     * Each whole millisecond the timed requests took, with how many took it. Exact percentiles come
     * from it through DSL aggregations; ES|QL reads it as `::tdigest`.
     */
    histogram: { values: number[]; counts: number[] };
    /**
     * True when the window had more distinct milliseconds than a histogram keeps, so its values
     * were rounded to fewer significant digits and its percentiles are within that rounding.
     */
    histogram_rounded: boolean;
  };
  slowest: MobileRequestSample | null;
  slowest_failed: MobileRequestSample | null;
  /** The spans read for the rollup, an SDK's retried copies included, to notice late ones. */
  raw_spans: number;
  /**
   * When the rebuild of its window that wrote it started (epoch ms): once a rebuild finishes, the
   * window's rollups of older generations, such as a key a request moved off, are deleted.
   */
  generation: number;
}

const sample = {
  properties: { duration_ms: { type: 'double' }, trace_id: keyword, start: { type: 'date' } },
} as const;

export const mobileRequestsIndexMappings = {
  dynamic: false,
  properties: {
    '@timestamp': { type: 'date' },
    service: { properties: { name: keyword } },
    environment: keyword,
    environment_name: keyword,
    os: { properties: { name: keyword } },
    release: keyword,
    http: { properties: { method: keyword } },
    host: keyword,
    endpoint: keyword,
    network: { properties: { connection_type: keyword, carrier: keyword } },
    count,
    with_outcome: count,
    successes: count,
    redirects: count,
    client_errors: count,
    server_errors: count,
    network_failures: count,
    duration: {
      properties: {
        sum_ms: { type: 'double' },
        count,
        histogram: { type: 'histogram' },
        histogram_rounded: { type: 'boolean' },
      },
    },
    slowest: sample,
    slowest_failed: sample,
    raw_spans: count,
    generation: { type: 'long' },
  },
} as const;

export const mobileRequestsIndexTemplate: IndicesPutIndexTemplateRequest = {
  name: MOBILE_REQUESTS_INDEX_TEMPLATE_NAME,
  index_patterns: [MOBILE_REQUESTS_INDEX_PATTERN],
  priority: 200,
  _meta: sessionsMetaOf(MOBILE_REQUESTS_VERSION),
  template: {
    settings: {
      'index.sort.field': ['@timestamp', 'service.name'],
      'index.sort.order': ['desc', 'asc'],
    },
    mappings: mobileRequestsIndexMappings,
  },
};
