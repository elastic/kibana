/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SimulatedSpan } from '../simulation/request_simulator';
import type { ServiceResource } from '../simulation/service_resources';
import type { OtlpKeyValue, OtlpResource } from './values';
import { toKeyValues, toUnixNano } from './values';

/** The OTLP/HTTP JSON encoding of a traces export request (only the parts this CLI sets). */
export interface OtlpTracesRequest {
  resourceSpans: Array<{
    resource: OtlpResource;
    scopeSpans: Array<{ scope: { name: string }; spans: OtlpSpan[] }>;
  }>;
}

export interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpKeyValue[];
  status: { code: number; message?: string };
}

/** A span with the trace it belongs to and the resource that reports it. */
export interface ReportedSpan {
  traceId: string;
  span: SimulatedSpan;
  resource: ServiceResource;
}

/** `SpanKind` numbers of the OTLP protocol. */
const SPAN_KINDS: Readonly<Record<SimulatedSpan['kind'], number>> = {
  internal: 1,
  server: 2,
  client: 3,
  producer: 4,
  consumer: 5,
};
const STATUS_UNSET = 0;
const STATUS_ERROR = 2;

const toOtlpSpan = ({ traceId, span }: ReportedSpan): OtlpSpan => ({
  traceId,
  spanId: span.spanId,
  ...(span.parentSpanId ? { parentSpanId: span.parentSpanId } : {}),
  name: span.name,
  kind: SPAN_KINDS[span.kind],
  startTimeUnixNano: toUnixNano(span.startMs),
  endTimeUnixNano: toUnixNano(span.startMs + span.durationMs),
  attributes: toKeyValues(span.attributes),
  // Instrumentation leaves the status unset on success and only reports errors.
  status: span.failed
    ? { code: STATUS_ERROR, message: 'upstream request failed' }
    : { code: STATUS_UNSET },
});

/** Groups spans by reporting resource into one export request, as an SDK's batcher would. */
export const buildOtlpTracesRequest = (spans: readonly ReportedSpan[]): OtlpTracesRequest => {
  const byResource = new Map<string, OtlpTracesRequest['resourceSpans'][number]>();
  for (const reported of spans) {
    const { resource, span } = reported;
    let resourceSpans = byResource.get(resource.key);
    if (!resourceSpans) {
      resourceSpans = {
        resource: { attributes: resource.attributes },
        scopeSpans: [{ scope: { name: span.service }, spans: [] }],
      };
      byResource.set(resource.key, resourceSpans);
    }
    resourceSpans.scopeSpans[0].spans.push(toOtlpSpan(reported));
  }
  return { resourceSpans: [...byResource.values()] };
};
