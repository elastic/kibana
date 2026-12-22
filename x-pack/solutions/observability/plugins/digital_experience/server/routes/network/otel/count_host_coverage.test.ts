/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import {
  MAX_BACKEND_CHECKED_PAGES,
  countHostCoverage,
  type HostTraceSource,
} from './count_host_coverage';

const backend = (...traces: string[]) =>
  ({
    aggregations: {
      traces: {
        buckets: traces.map((key) => ({ key, doc_count: 2, transactions: { doc_count: 1 } })),
      },
    },
  }) as never;

/** A source of `pages` pages of one trace each, on `cluster`. */
const pagesOf = (pages: number, cluster?: string, host = 'shop.example'): HostTraceSource => ({
  cluster,
  fetchPage: async (cursor) => {
    const page = typeof cursor === 'number' ? cursor : 0;
    return {
      buckets: [
        { trace: `${cluster ?? 'local'}-${page}`, host, cluster, first: 1_000, last: 2_000 },
      ],
      isComplete: true,
      next: page + 1 < pages ? page + 1 : undefined,
    };
  },
});

describe('countHostCoverage', () => {
  it('does not spend its backend lookups on the traces of a cluster the backend indices leave out', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue(backend('local-0'));

    const hosts = await countHostCoverage({
      esClient,
      logger: loggingSystemMock.createLogger(),
      // This cluster's backend indices, and none on the cluster `eu-west`.
      backendIndices: 'traces-apm*,-eu-west:*',
      sources: [pagesOf(MAX_BACKEND_CHECKED_PAGES + 1, 'eu-west', 'eu.example'), pagesOf(1)],
      start: 0,
      end: 10_000,
    });

    // The excluded cluster's traces were never looked for; this cluster's still were, after them.
    expect(hosts).toEqual([
      { host: 'eu.example', checked: 0, reached: 0, unchecked: MAX_BACKEND_CHECKED_PAGES + 1 },
      { host: 'shop.example', checked: 1, reached: 1, unchecked: 0 },
    ]);
    expect(client.search).toHaveBeenCalledTimes(1);
  });
});
