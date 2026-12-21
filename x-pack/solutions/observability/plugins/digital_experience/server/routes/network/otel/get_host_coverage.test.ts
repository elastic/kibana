/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { TRACE_TIME_MARGIN_MS } from '../../../../common/trace_time_margin';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { MAX_BACKEND_CHECKED_PAGES, PAGE_SIZE, getHostCoverage } from './get_host_coverage';

const params = { indices: LOCAL_INDICES, serviceName: 'shop', start: 10, end: 20 };

const bucket = (trace: string, host: string, first: number | null = 100, last = first) => ({
  key: { trace, host },
  doc_count: 1,
  first: { value: first },
  last: { value: last },
});

const backendTraces = (...traces: string[]) => ({
  aggregations: {
    traces: {
      buckets: traces.map((key) => ({ key, doc_count: 2, transactions: { doc_count: 1 } })),
    },
  },
});

describe('getHostCoverage', () => {
  it('counts each trace once per host, and distinguishes unchecked traces on partial backend searches', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search
      .mockResolvedValueOnce({
        aggregations: {
          pairs: {
            buckets: [
              bucket('a', 'shop.example'),
              bucket('a', 'cdn.example'),
              bucket('b', 'shop.example'),
            ],
          },
        },
      } as never)
      .mockResolvedValueOnce({ timed_out: true, ...backendTraces('a') } as never);
    await expect(
      getHostCoverage({ esClient, ...params }, 'traces-*', loggingSystemMock.createLogger())
    ).resolves.toEqual([
      { host: 'shop.example', checked: 1, reached: 1, unchecked: 1 },
      { host: 'cdn.example', checked: 1, reached: 1, unchecked: 0 },
    ]);
  });

  it('reads the hosts from the domain the Network tab filters by', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({ aggregations: { pairs: { buckets: [] } } } as never);
    await getHostCoverage({ esClient, ...params }, 'traces-*', loggingSystemMock.createLogger());
    const [[request]] = client.search.mock.calls;
    expect(request?.runtime_mappings).toHaveProperty('digital_experience_filter_domain');
    expect(JSON.stringify(request?.aggs?.pairs)).toContain(
      '{"host":{"terms":{"field":"digital_experience_filter_domain"}}}'
    );
  });

  it('looks for the backend spans over the time of the requests of the page', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search
      .mockResolvedValueOnce({
        aggregations: {
          pairs: {
            buckets: [
              bucket('a', 'shop.example', 1_000_000, 1_500_000),
              bucket('b', 'shop.example', 1_200_000, 2_000_000),
            ],
          },
        },
      } as never)
      .mockResolvedValueOnce(backendTraces('a') as never);
    await getHostCoverage({ esClient, ...params }, 'traces-*', loggingSystemMock.createLogger());
    const query = JSON.stringify(client.search.mock.calls[1][0]?.query);
    expect(query).toContain(`"gte":${1_000_000 - TRACE_TIME_MARGIN_MS}`);
    expect(query).toContain(`"lte":${2_000_000 + TRACE_TIME_MARGIN_MS}`);
  });

  it('does not present a partial search of this cluster as complete', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValueOnce({
      timed_out: true,
      aggregations: { pairs: { buckets: [] } },
    } as never);
    await expect(
      getHostCoverage({ esClient, ...params }, 'traces-*', loggingSystemMock.createLogger())
    ).rejects.toThrow('Incomplete browser trace search');
  });

  it('leaves out a remote cluster that is skipped, and keeps the hosts of the others', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const logger = loggingSystemMock.createLogger();
    client.search
      .mockResolvedValueOnce({
        aggregations: { pairs: { buckets: [bucket('a', 'shop.example')] } },
      } as never)
      .mockResolvedValueOnce(backendTraces('a') as never)
      .mockResolvedValueOnce({
        _clusters: { total: 1, successful: 0, skipped: 1, partial: 0, failed: 0 },
        aggregations: { pairs: { buckets: [] } },
      } as never);
    await expect(
      getHostCoverage(
        { esClient, ...params, indices: resolveIndices(['eu-west']) },
        'traces-*',
        logger
      )
    ).resolves.toEqual([{ host: 'shop.example', checked: 1, reached: 1, unchecked: 0 }]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('eu-west'));
  });

  it('counts a page whose backend lookup failed as unchecked, and logs it', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const logger = loggingSystemMock.createLogger();
    client.search
      .mockResolvedValueOnce({
        aggregations: { pairs: { buckets: [bucket('a', 'shop.example')] } },
      } as never)
      .mockRejectedValueOnce(new Error('search_phase_execution_exception'));
    await expect(getHostCoverage({ esClient, ...params }, 'traces-*', logger)).resolves.toEqual([
      { host: 'shop.example', checked: 0, reached: 0, unchecked: 1 },
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('search_phase_execution_exception')
    );
  });

  it('looks for the traces of every remote cluster in their own backend indices', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({
      aggregations: {
        pairs: { buckets: [bucket('a', 'shop.example')] },
        traces: { buckets: [{ key: 'a', doc_count: 2, transactions: { doc_count: 1 } }] },
      },
    } as never);
    await getHostCoverage(
      { esClient, ...params, indices: resolveIndices(['*']) },
      'traces-apm*,eu-west:custom-traces-*',
      loggingSystemMock.createLogger()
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
    const page = Array.from({ length: PAGE_SIZE }, (_, trace) =>
      bucket(`t${trace}`, 'shop.example')
    );
    const pages = MAX_BACKEND_CHECKED_PAGES + 2;
    let browserSearches = 0;
    let backendSearches = 0;
    client.search.mockImplementation((async (request: { aggs?: Record<string, unknown> }) => {
      if (request.aggs && 'pairs' in request.aggs) {
        browserSearches++;
        // Full pages carry on to the next; the last one is short.
        const buckets = browserSearches < pages ? page : page.slice(0, 1);
        return { aggregations: { pairs: { buckets, after_key: { trace: 't', host: 'h' } } } };
      }
      backendSearches++;
      return { aggregations: { traces: { buckets: [] } } };
    }) as never);
    await expect(
      getHostCoverage({ esClient, ...params }, 'traces-*', loggingSystemMock.createLogger())
    ).resolves.toEqual([
      {
        host: 'shop.example',
        // The last trace of the last page looked up is on the page after, which counts it as it was.
        checked: MAX_BACKEND_CHECKED_PAGES * PAGE_SIZE + 1,
        reached: 0,
        unchecked: PAGE_SIZE,
      },
    ]);
    expect(browserSearches).toBe(pages);
    expect(backendSearches).toBe(MAX_BACKEND_CHECKED_PAGES);
  });

  it('counts the clusters that answered when a wildcard search skips one', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const logger = loggingSystemMock.createLogger();
    client.search
      .mockResolvedValueOnce({ aggregations: { pairs: { buckets: [] } } } as never)
      .mockResolvedValueOnce({
        _clusters: { total: 2, successful: 1, skipped: 1, partial: 0, failed: 0 },
        aggregations: { pairs: { buckets: [bucket('a', 'eu.shop.example')] } },
      } as never)
      .mockResolvedValueOnce(backendTraces('a') as never);
    await expect(
      getHostCoverage({ esClient, ...params, indices: resolveIndices(['*']) }, 'traces-*', logger)
    ).resolves.toEqual([{ host: 'eu.shop.example', checked: 1, reached: 1, unchecked: 0 }]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('keeps the result of the last trace looked up for the hosts of it on the page after', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const pages = MAX_BACKEND_CHECKED_PAGES + 1;
    const pageOf = (page: number) =>
      page <= MAX_BACKEND_CHECKED_PAGES
        ? Array.from({ length: PAGE_SIZE }, (_, index) =>
            // The last trace of the last page looked up goes on to the page after.
            bucket(index === PAGE_SIZE - 1 ? 'boundary' : `p${page}-${index}`, 'shop.example')
          )
        : [bucket('boundary', 'cdn.example'), bucket('later', 'shop.example')];
    let browserSearches = 0;
    client.search.mockImplementation((async (request: { aggs?: Record<string, unknown> }) => {
      if (request.aggs && 'pairs' in request.aggs) {
        browserSearches++;
        return {
          aggregations: {
            pairs: { buckets: pageOf(browserSearches), after_key: { trace: 't', host: 'h' } },
          },
        };
      }
      return backendTraces('boundary');
    }) as never);
    const coverage = await getHostCoverage(
      { esClient, ...params },
      'traces-*',
      loggingSystemMock.createLogger()
    );
    expect(browserSearches).toBe(pages);
    // Not unchecked, though its page was not looked up: its trace was, on the page before.
    expect(coverage.find(({ host }) => host === 'cdn.example')).toEqual({
      host: 'cdn.example',
      checked: 1,
      reached: 1,
      unchecked: 0,
    });
    expect(coverage.find(({ host }) => host === 'shop.example')?.unchecked).toBe(1);
  });
});
