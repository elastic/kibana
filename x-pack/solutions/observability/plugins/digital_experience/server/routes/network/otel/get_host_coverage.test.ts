/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { MAX_BACKEND_CHECKED_PAGES, PAGE_SIZE, getHostCoverage } from './get_host_coverage';

const params = { indices: LOCAL_INDICES, serviceName: 'shop', start: 10, end: 20 };
describe('getHostCoverage', () => {
  it('deduplicates across URLs and distinguishes unchecked traces on partial backend searches', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const buckets = [
      { trace: 'a', url: 'https://shop.example/cart' },
      { trace: 'a', url: 'https://shop.example/items' },
      { trace: 'a', url: 'https://shop.example:8080/items' },
      { trace: 'b', url: 'https://shop.example/items' },
    ].map((key) => ({ key, doc_count: 2 }));
    client.search
      .mockResolvedValueOnce({ aggregations: { pairs: { buckets } } } as never)
      .mockResolvedValueOnce({
        timed_out: true,
        aggregations: {
          traces: { buckets: [{ key: 'a', doc_count: 2, transactions: { doc_count: 0 } }] },
        },
      } as never);
    await expect(getHostCoverage({ esClient, ...params }, 'traces-*')).resolves.toEqual([
      { host: 'shop.example', checked: 1, reached: 1, unchecked: 1 },
      { host: 'shop.example:8080', checked: 1, reached: 1, unchecked: 0 },
    ]);
  });
  it('does not present a partial browser search as complete', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValueOnce({
      timed_out: true,
      aggregations: { pairs: { buckets: [] } },
    } as never);
    await expect(getHostCoverage({ esClient, ...params }, 'traces-*')).rejects.toThrow(
      'Incomplete browser trace search'
    );
  });
  it('looks for the traces of every remote cluster in their own backend indices', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const buckets = [{ key: { trace: 'a', url: 'https://shop.example/cart' }, doc_count: 1 }];
    client.search.mockResolvedValue({
      aggregations: {
        pairs: { buckets },
        traces: { buckets: [{ key: 'a', doc_count: 2, transactions: { doc_count: 1 } }] },
      },
    } as never);
    await getHostCoverage(
      { esClient, ...params, indices: resolveIndices(['*']) },
      'traces-apm*,eu-west:custom-traces-*'
    );
    // This cluster's browser and backend searches come first, then those of the remote clusters.
    expect(client.search.mock.calls.map(([request]) => request?.index)).toEqual([
      'traces-*.otel-*',
      'traces-apm*,eu-west:custom-traces-*',
      '*:traces-*.otel-*',
      '*:traces-apm*,eu-west:custom-traces-*',
    ]);
  });
  it('stops looking for backend spans after a bounded number of pages, keeping every trace counted', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const page = Array.from({ length: PAGE_SIZE }, (_, trace) => ({
      key: { trace: `t${trace}`, url: 'https://shop.example/cart' },
      doc_count: 1,
    }));
    const pages = MAX_BACKEND_CHECKED_PAGES + 2;
    let browserSearches = 0;
    let backendSearches = 0;
    client.search.mockImplementation((async (request: { aggs?: Record<string, unknown> }) => {
      if (request.aggs && 'pairs' in request.aggs) {
        browserSearches++;
        // Full pages carry on to the next; the last one is short.
        const buckets = browserSearches < pages ? page : page.slice(0, 1);
        return { aggregations: { pairs: { buckets, after_key: { trace: 't', url: 'u' } } } };
      }
      backendSearches++;
      return { aggregations: { traces: { buckets: [] } } };
    }) as never);
    await expect(getHostCoverage({ esClient, ...params }, 'traces-*')).resolves.toEqual([
      {
        host: 'shop.example',
        checked: MAX_BACKEND_CHECKED_PAGES * PAGE_SIZE,
        reached: 0,
        unchecked: PAGE_SIZE + 1,
      },
    ]);
    expect(browserSearches).toBe(pages);
    expect(backendSearches).toBe(MAX_BACKEND_CHECKED_PAGES);
  });
});
