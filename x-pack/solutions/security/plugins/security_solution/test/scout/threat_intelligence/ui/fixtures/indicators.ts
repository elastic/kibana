/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';

export interface FileIndicator {
  feedName: string;
  dataset: string;
  timestamp: string;
  sha256: string;
}

const fileIndicatorProperties = {
  '@timestamp': { type: 'date' },
  event: {
    properties: {
      type: { type: 'keyword' },
      dataset: { type: 'keyword' },
      category: { type: 'keyword' },
      kind: { type: 'keyword' },
    },
  },
  threat: {
    properties: {
      feed: { properties: { name: { type: 'keyword' } } },
      indicator: {
        properties: {
          type: { type: 'keyword' },
          file: { properties: { hash: { properties: { sha256: { type: 'keyword' } } } } },
        },
      },
    },
  },
} as const;

// The indicators page only queries `event.type: indicator and event.category: threat`, and builds
// the indicator name, which enables "Add to case", from the file hash.
const toFileIndicatorDocument = ({ feedName, dataset, timestamp, sha256 }: FileIndicator) => ({
  '@timestamp': timestamp,
  event: { type: 'indicator', category: 'threat', kind: 'enrichment', dataset },
  threat: {
    feed: { name: feedName },
    indicator: { type: 'file', file: { hash: { sha256 } } },
  },
});

/** Indexes file indicators into `index`, recreating it if it exists. */
export const createFileIndicators = async (
  esClient: EsClient,
  index: string,
  indicators: readonly FileIndicator[]
): Promise<void> => {
  await esClient.indices.delete({ index, ignore_unavailable: true });
  await esClient.indices.create({ index, mappings: { properties: fileIndicatorProperties } });
  await esClient.bulk({
    index,
    operations: indicators.flatMap((indicator) => [
      { index: {} },
      toFileIndicatorDocument(indicator),
    ]),
    refresh: 'wait_for',
  });
};
