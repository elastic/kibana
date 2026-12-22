/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DURATION, HTTP_RESPONSE_STATUS_CODE } from '@kbn/apm-types';
import { OTEL_TRACE_ID } from '../../../../common/otel_data';
import type {
  HttpRequestGroup,
  SampleRequest,
  SlowResource,
} from '../../../../common/types/network';
import { firstBucketKey, getP75, getPercentile, ratio } from '../../../lib/helpers/aggregations';
import type { HttpRequestsAggregations, ResourcesAggregations } from './search_responses';

const NANOSECONDS_PER_MILLISECOND = 1_000_000;

type RequestBucket = HttpRequestsAggregations['inEnvironment']['requests']['buckets'][number];

/** The request a `top_hits` aggregation found, `null` when it found none or one that lacks a field; its backend spans are counted later. */
const toSampleRequest = ({ request }: RequestBucket['slowest']): SampleRequest | null => {
  const fields = request.hits.hits[0]?.fields;
  const traceId = fields?.[OTEL_TRACE_ID]?.[0];
  const startTime = fields?.['@timestamp']?.[0];
  const statusCode = fields?.[HTTP_RESPONSE_STATUS_CODE]?.[0];
  const duration = fields?.[DURATION]?.[0];
  if (
    typeof traceId !== 'string' ||
    typeof startTime !== 'string' ||
    typeof duration !== 'number'
  ) {
    return null;
  }
  return {
    traceId,
    startTime,
    ...(typeof statusCode === 'number' && statusCode > 0 ? { statusCode } : {}),
    durationMs: duration / NANOSECONDS_PER_MILLISECOND,
    backendSpanCount: null,
    openableInApm: null,
    traceIndices: null,
  };
};

/** Maps the requests by URL and method, most made first; span durations are in nanoseconds. */
export const toHttpRequests = (aggregations?: HttpRequestsAggregations): HttpRequestGroup[] => {
  const buckets = aggregations?.inEnvironment.requests.buckets ?? [];
  return buckets.map(({ key: [url, method], weight, withOutcome, failed, duration, slowest }) => {
    const p95 = getPercentile(duration);
    const failedWeight = failed.weight.value ?? 0;
    const withOutcomeWeight = withOutcome.weight.value ?? 0;
    return {
      method,
      url,
      count: Math.round(weight.value ?? 0),
      p95Ms: p95 === null ? null : p95 / NANOSECONDS_PER_MILLISECOND,
      failedCount: Math.round(failedWeight),
      failedRatio: ratio(failedWeight, withOutcomeWeight),
      slowestRequest: toSampleRequest(slowest),
      slowestFailedRequest: toSampleRequest(failed.slowest),
    };
  });
};

/** The slowest resources, in the order of the search (p75 duration, descending). */
export const toSlowestResources = (aggregations?: ResourcesAggregations): SlowResource[] => {
  return (aggregations?.inEnvironment.resources.urls.buckets ?? []).map(
    ({ key, weight, initiatorType, renderBlocking, duration, transferSize }) => {
      return {
        url: String(key),
        initiatorType: firstBucketKey(initiatorType),
        renderBlocking: renderBlocking.doc_count > 0,
        count: Math.round(weight.value ?? 0),
        p75Ms: getP75(duration),
        transferSizeP75Bytes: getP75(transferSize),
      };
    }
  );
};
