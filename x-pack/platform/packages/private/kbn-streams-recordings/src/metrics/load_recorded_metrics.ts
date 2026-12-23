/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dynamicTemplatesOf } from './dynamic_templates';
import type { MetricsDocument } from './rebase_recorded_metrics';

/** Where the unit collectors write their metrics. The stream is shared, so a unit id isolates a run. */
export const UNIT_METRICS_STREAM = 'metrics-streams.otel-default';

/** The part of the Elasticsearch client that loading needs, so a test can pass a plain mock. */
export interface MetricsEsClient {
  bulk(request: { index: string; operations: object[]; refresh: 'wait_for' }): Promise<{
    errors: boolean;
    items: Array<{ create?: { error?: { type?: string | null; reason?: string | null } } }>;
  }>;
  deleteByQuery(request: {
    index: string;
    query: { term: Record<string, string> };
    refresh: boolean;
    ignore_unavailable: boolean;
  }): Promise<unknown>;
}

/**
 * Indexes recorded metrics into the data stream with the built-in template, as the collector does.
 * Each action names the dynamic template of every metric field, so histograms and counters get
 * the mapping the real stack gave them. Documents are rejected when their timestamp is far from
 * now, so rebase them first.
 */
export const loadRecordedMetrics = async ({
  esClient,
  documents,
  metricTemplates,
}: {
  esClient: MetricsEsClient;
  documents: readonly MetricsDocument[];
  metricTemplates: Record<string, string>;
}): Promise<void> => {
  if (documents.length === 0) {
    return;
  }

  const response = await esClient.bulk({
    index: UNIT_METRICS_STREAM,
    operations: documents.flatMap((document) => [
      { create: { dynamic_templates: dynamicTemplatesOf(document, metricTemplates) } },
      document,
    ]),
    refresh: 'wait_for',
  });

  if (response.errors) {
    const failure = response.items.find((item) => item.create?.error)?.create?.error;
    throw new Error(`Loading the recorded metrics failed: ${failure?.type}: ${failure?.reason}`);
  }
};

/** Removes the documents of one run. A failure is not worth failing a test for, so it is swallowed. */
export const deleteRecordedMetrics = async ({
  esClient,
  unitId,
}: {
  esClient: MetricsEsClient;
  unitId: string;
}): Promise<void> => {
  await esClient
    .deleteByQuery({
      index: UNIT_METRICS_STREAM,
      query: { term: { 'resource.attributes.unit.id': unitId } },
      refresh: true,
      ignore_unavailable: true,
    })
    .catch(() => undefined);
};
