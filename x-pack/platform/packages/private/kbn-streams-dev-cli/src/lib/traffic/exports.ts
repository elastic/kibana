/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IntervalTelemetry } from './application';
import type { BusinessDocument } from './bulk/business_events';
import { buildBulkRequest, readBulkRejections } from './bulk/bulk_request';
import type { SourceEndpoint } from './endpoint';
import { getSignalUrl } from './endpoint';
import {
  injectUnindexableDocuments,
  injectUnindexableRecords,
  isUnindexable,
  isUnindexableDocument,
} from './fault_injection';
import type { IngestRequest } from './http_sender';
import { buildOtlpLogsRequest } from './otlp/logs';
import type { MetricsWindow } from './otlp/metrics';
import { buildOtlpMetricsRequest, countOtlpDataPoints } from './otlp/metrics';
import { buildOtlpTracesRequest } from './otlp/traces';
import { OTLP_JSON_HEADERS, readOtlpRejectedCount } from './otlp/values';
import { buildRemoteWriteRequest } from './prometheus/remote_write';
import { createPrometheusScraper } from './prometheus/series';
import type { Random } from './random';
import { createSourceAssigner } from './source_assignment';
import type { Signal, SourceType, TrafficSource } from './sources';

/** A source to send to and the key to send with. */
export interface TrafficTarget {
  source: TrafficSource;
  endpoint: SourceEndpoint;
  apiKey: string;
  /** Mints a replacement when the key is refused; absent when the user supplied the key. */
  renewApiKey?: () => Promise<string>;
}

/** Items refused inside a request that was itself accepted. */
export interface ItemRejections {
  count: number;
  /** The status the collector gives such an item. */
  status: number;
  reason?: string;
}

/** One request to a source, with what it carries and how to read its answer. */
export interface SourceExport {
  signal: Signal;
  request: IngestRequest;
  /** What the collector counts: records, spans, data points, documents. */
  items: number;
  /** How many of the items were made unindexable on purpose. */
  unindexable: number;
  /** Indexable items per case of the fields file, for the cases that occur. */
  cases: Map<string, number>;
  /** Items the collector refused although it accepted the request. */
  readRejections: (responseBody: string) => ItemRejections;
}

export interface ExportPlannerOptions {
  targets: TrafficTarget[];
  entryService: string;
  /** The index bulk actions name; the unit decides where documents really go. */
  bulkIndex: string;
  /** Most records, spans or documents per request. */
  batchSize: number;
  /** Share of log records and documents (0 to 1) made unindexable. */
  failureStoreRate: number;
  random: Random;
  /** Resource attributes Prometheus keeps as labels. */
  resourceLabels?: readonly string[];
  /** The case of the fields file an item was made for, if any. */
  caseOf?: (item: object) => string | undefined;
}

const OTLP_ITEM_STATUS = 400;
const BULK_ITEM_STATUS = 403;

const chunk = <T>(items: T[], size: number): T[][] => {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
};

const readOtlpRejections = (responseBody: string): ItemRejections => ({
  count: readOtlpRejectedCount(responseBody),
  status: OTLP_ITEM_STATUS,
});

/** Splits items between targets by the service they come from. */
const groupByTarget = <T>(
  items: readonly T[],
  getService: (item: T) => string,
  assign: (service: string) => TrafficTarget
): Map<TrafficTarget, T[]> => {
  const groups = new Map<TrafficTarget, T[]>();
  for (const item of items) {
    const target = assign(getService(item));
    groups.set(target, [...(groups.get(target) ?? []), item]);
  }
  return groups;
};

/**
 * Creates the function that decides, for one interval, what is sent to which source and in
 * which wire format. Each signal goes to the sources that declare it: OTLP sources get logs,
 * traces and metrics as an SDK exports them, a Prometheus source gets what a Prometheus
 * server would forward after scraping the same services, and a bulk source gets the
 * application's business documents. Several sources of a kind share the services between
 * them (see `createSourceAssigner`).
 */
export const createExportPlanner = ({
  targets,
  entryService,
  bulkIndex,
  batchSize,
  failureStoreRate,
  random,
  resourceLabels = [],
  caseOf = () => undefined,
}: ExportPlannerOptions) => {
  const countCases = (items: readonly object[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const item of items) {
      const caseName = caseOf(item);
      if (caseName !== undefined) {
        counts.set(caseName, (counts.get(caseName) ?? 0) + 1);
      }
    }
    return counts;
  };

  const receiving = (type: SourceType, signal: Signal): TrafficTarget[] =>
    targets.filter(({ source }) => source.type === type && source.signals.includes(signal));

  // No assigner when no source receives the feed, so nothing is built for it.
  const assignerFor = (type: SourceType, signal: Signal) => {
    const receivers = receiving(type, signal);
    return receivers.length > 0 ? createSourceAssigner(receivers, entryService) : undefined;
  };
  const assigners = {
    logs: assignerFor('otlp', 'logs'),
    traces: assignerFor('otlp', 'traces'),
    metrics: assignerFor('otlp', 'metrics'),
    prometheus: assignerFor('prometheus_remote_write', 'metrics'),
  };
  const bulkTargets = receiving('async_bulk', 'docs');
  // Prometheus counters are cumulative, so each source keeps its own running totals.
  const scrapers = new Map(
    receiving('prometheus_remote_write', 'metrics').map((target) => [
      target,
      createPrometheusScraper(resourceLabels),
    ])
  );
  let documentsWritten = 0;

  return (
    intervals: readonly IntervalTelemetry[],
    window: MetricsWindow
  ): Map<TrafficTarget, SourceExport[]> => {
    const plan = new Map<TrafficTarget, SourceExport[]>(targets.map((target) => [target, []]));
    const add = (target: TrafficTarget, sourceExport: SourceExport): void => {
      plan.get(target)?.push(sourceExport);
    };

    if (assigners.logs) {
      const logs = intervals.flatMap((interval) => interval.logs);
      for (const [target, records] of groupByTarget(logs, (log) => log.scopeName, assigners.logs)) {
        const prepared = injectUnindexableRecords(records, failureStoreRate, random);
        for (const batch of chunk(prepared, batchSize)) {
          add(target, {
            signal: 'logs',
            request: {
              url: getSignalUrl(target.endpoint, 'logs'),
              body: JSON.stringify(buildOtlpLogsRequest(batch)),
              headers: OTLP_JSON_HEADERS,
            },
            items: batch.length,
            unindexable: batch.filter(isUnindexable).length,
            // A broken record ends in the failure store, not where its case would take it.
            cases: countCases(batch.filter((log) => !isUnindexable(log))),
            readRejections: readOtlpRejections,
          });
        }
      }
    }

    if (assigners.traces) {
      const spans = intervals.flatMap(({ requests, resources }) =>
        requests.flatMap(({ traceId, spans: requestSpans }) =>
          requestSpans.map((span) => ({ traceId, span, resource: resources.get(span.service) }))
        )
      );
      const byTarget = groupByTarget(spans, ({ span }) => span.service, assigners.traces);
      for (const [target, targetSpans] of byTarget) {
        for (const batch of chunk(targetSpans, batchSize)) {
          add(target, {
            signal: 'traces',
            request: {
              url: getSignalUrl(target.endpoint, 'traces'),
              body: JSON.stringify(buildOtlpTracesRequest(batch)),
              headers: OTLP_JSON_HEADERS,
            },
            items: batch.length,
            unindexable: 0,
            cases: countCases(batch.map(({ span }) => span)),
            readRejections: readOtlpRejections,
          });
        }
      }
    }

    const reported = intervals.flatMap(({ measurements, resources }) =>
      measurements.map((one) => ({ measurements: one, resource: resources.get(one.service) }))
    );
    const getService = ({ measurements }: (typeof reported)[number]): string =>
      measurements.service;

    if (assigners.metrics) {
      for (const [target, services] of groupByTarget(reported, getService, assigners.metrics)) {
        const request = buildOtlpMetricsRequest(services, window);
        add(target, {
          signal: 'metrics',
          request: {
            url: getSignalUrl(target.endpoint, 'metrics'),
            body: JSON.stringify(request),
            headers: OTLP_JSON_HEADERS,
          },
          items: countOtlpDataPoints(request),
          unindexable: 0,
          cases: new Map(),
          readRejections: readOtlpRejections,
        });
      }
    }

    if (assigners.prometheus) {
      for (const [target, services] of groupByTarget(reported, getService, assigners.prometheus)) {
        const series = scrapers.get(target)?.(services, window.endMs) ?? [];
        add(target, {
          signal: 'metrics',
          request: buildRemoteWriteRequest(getSignalUrl(target.endpoint, 'metrics'), series),
          items: series.length,
          unindexable: 0,
          cases: new Map(),
          // Remote write answers for the request as a whole.
          readRejections: () => ({ count: 0, status: OTLP_ITEM_STATUS }),
        });
      }
    }

    if (bulkTargets.length > 0) {
      const byTarget = new Map<TrafficTarget, BusinessDocument[]>();
      for (const document of intervals.flatMap((interval) => interval.documents)) {
        // Round-robin: every bulk source gets its share of the business events.
        const target = bulkTargets[documentsWritten++ % bulkTargets.length];
        byTarget.set(target, [...(byTarget.get(target) ?? []), document]);
      }
      for (const [target, documents] of byTarget) {
        const prepared = injectUnindexableDocuments(documents, failureStoreRate, random);
        for (const batch of chunk(prepared, batchSize)) {
          add(target, {
            signal: 'docs',
            request: buildBulkRequest(getSignalUrl(target.endpoint, 'docs'), bulkIndex, batch),
            items: batch.length,
            unindexable: batch.filter(isUnindexableDocument).length,
            cases: countCases(batch.filter((document) => !isUnindexableDocument(document))),
            readRejections: (body) => ({ ...readBulkRejections(body), status: BULK_ITEM_STATUS }),
          });
        }
      }
    }

    return plan;
  };
};
