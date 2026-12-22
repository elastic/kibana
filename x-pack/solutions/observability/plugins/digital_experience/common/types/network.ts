/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FacetBucket } from '../sessions';
import type { MobileFilterOptions } from './mobile';
import type { NetworkFilterName } from '../tab_facets';

/** One request of a group, to follow into its trace. */
export interface SampleRequest {
  statusCode?: number;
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
   * The remote cluster the request was read from, whose indices its trace is looked for in; unset
   * for this cluster's requests.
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

/** The requests of one mobile endpoint: a method, a host and a normalized path. */
export interface MobileEndpoint {
  method: string;
  /** `null` when the request names no server. */
  host: string | null;
  /** `null` when the requests record no URL at all. */
  endpoint: string | null;
  count: number;
  /** The requests with a known outcome, which the failure rate divides by; at most `count`. */
  withOutcome: number;
  /** 95th percentile of the duration in milliseconds, `null` without a timed request. */
  p95Ms: number | null;
  avgMs: number | null;
  /**
   * The sum of the durations in milliseconds: what the endpoint costs the app; `null` without a
   * timed request, as a missing or negative duration counts as none.
   */
  timeSpentMs: number | null;
  clientErrors: number;
  serverErrors: number;
  /** Requests with no status and an error span status. */
  networkFailures: number;
  /** Failures over `withOutcome`, from 0 to 1; `null` without a known outcome. */
  failureRate: number | null;
  /** The slowest request of the endpoint, `null` when none has a trace. */
  slowestRequest: SampleRequest | null;
  /** The slowest failed request of the endpoint, `null` when none failed or has a trace. */
  slowestFailedRequest: SampleRequest | null;
}

/** The requests of one mobile connection type and carrier. */
export interface MobileConnection {
  /** `null` when the SDK reports no connection type. */
  connectionType: string | null;
  /** `null` off cellular (`cell`), and where the SDK reports no carrier. */
  carrier: string | null;
  count: number;
  /** 95th percentile of the duration in milliseconds, `null` without a timed request. */
  p95Ms: number | null;
  /** Failures over the requests with a known outcome, from 0 to 1; `null` without a known outcome. */
  failureRate: number | null;
}

/** The Network tab of one mobile application over the time range and filters. */
export interface MobileNetworkResponse {
  /** Requests by method, host and endpoint, by count, descending; up to `MOBILE_ENDPOINT_ROWS`. */
  endpoints: MobileEndpoint[];
  /** Requests by connection type and carrier, by count, descending; up to `MOBILE_CONNECTION_ROWS`. */
  connections: MobileConnection[];
  /** Whether the user can't read every traces index the tab reads, so requests may be missing. */
  isPartial: boolean;
}

/** The traces of a mobile application's requests with backend spans, by request host. */
export interface MobileHostCoverageResponse {
  hosts: HostTraceCoverage[];
  /** Whether the application has more traces and hosts than the count reads, which are cut short. */
  isTruncated: boolean;
}

/** The filter options of a mobile application's Network tab, counted in requests. */
export interface MobileRequestFilterOptionsResponse {
  options: MobileFilterOptions;
}

/** The environments of a mobile application's Network tab picker. */
export interface MobileRequestEnvironmentsResponse {
  /** The environments the application's requests were made in over the time range. */
  environments: string[];
}

/** The most endpoints the Network tab of a mobile application lists. */
export const MOBILE_ENDPOINT_ROWS = 50;

/** The most connection type and carrier rows the Network tab of a mobile application lists. */
export const MOBILE_CONNECTION_ROWS = 20;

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

export interface HostTraceCoverage {
  host: string;
  checked: number;
  reached: number;
  unchecked: number;
}
