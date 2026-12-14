/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FacetBucket } from '../sessions';
import type { NetworkFilterName } from '../tab_facets';

/** One request of a group, to follow into its trace. */
export interface SampleRequest {
  /** The trace the request is in, which backend services may have continued. */
  traceId: string;
  /** When the request started, as an ISO 8601 string. */
  startTime: string;
  durationMs: number;
  /**
   * The spans of other services in the trace: `0` when no backend service reported one, for
   * example because it is not instrumented, did not get the trace context, or its spans were
   * sampled out or have expired. `null` when they could not be counted.
   */
  backendSpanCount: number | null;
  /**
   * Whether APM can open the trace: a backend service reported a transaction for it. `false` for the
   * spans of an OpenTelemetry SDK alone, which APM has no trace for. `null` when not counted.
   */
  openableInApm: boolean | null;
  /**
   * The indices the spans of the trace were counted in, which APM's settings name, to read them in
   * Discover when APM can't open the trace. `null` when it can, or without a count.
   */
  traceIndices: string | null;
  /**
   * The remote cluster the request's rollup was read from, whose indices its trace is looked for
   * in; unset for this cluster's requests.
   */
  cluster?: string;
}

/** The requests of one method and URL. */
export interface HttpRequestGroup {
  method: string;
  url: string;
  count: number;
  /** 95th percentile of the duration in milliseconds, `null` without a timed request. */
  p95Ms: number | null;
  failedCount: number;
  /** `null` without a request with a known outcome. */
  failedRatio: number | null;
  /** The slowest request of the group, `null` when none has a trace. */
  slowestRequest: SampleRequest | null;
  /** The slowest failed request of the group, `null` when none failed or has a trace. */
  slowestFailedRequest: SampleRequest | null;
}

/** The loads of one resource URL. */
export interface SlowResource {
  url: string;
  initiatorType: string | null;
  /** Whether any load of the resource was render-blocking. */
  renderBlocking: boolean;
  count: number;
  /** 75th percentile of the duration in milliseconds, `null` without a timed load. */
  p75Ms: number | null;
  /** 75th percentile of the transfer size in bytes, `null` without a size. */
  transferSizeP75Bytes: number | null;
}

/** The Network tab of one EDOT Browser application over the time range and environment. */
export interface ApplicationNetworkResponse {
  serviceName: string;
  filterOptions?: Record<NetworkFilterName, FacetBucket[]>;
  /** Client spans by method and URL, by count, descending; up to `TOP_ROWS`. */
  httpRequests: HttpRequestGroup[];
  /** Scripts, styles, images and fonts, by p75 duration, descending (approximate); up to 50. */
  slowestResources: SlowResource[];
  /** The environments with browser data, whatever the `environment` filter, for the picker. */
  environments: string[];
}
