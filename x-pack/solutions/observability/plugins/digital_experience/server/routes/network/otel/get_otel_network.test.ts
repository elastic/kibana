/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { LOCAL_INDICES } from '../../../../common/indices';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getOtelNetwork } from './get_otel_network';

const getBackendIndices = jest.fn().mockResolvedValue('traces-apm*,traces-*.otel-*');
const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: 10,
  end: 20,
  getBackendIndices,
  logger: loggingSystemMock.createLogger(),
};

describe('getOtelNetwork', () => {
  it('searches the OTel logs and traces of the application in parallel', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const resolvers: Array<() => void> = [];
    client.search.mockImplementation(() => {
      return new Promise((resolve) => {
        return resolvers.push(() => {
          return resolve({});
        });
      }) as never;
    });

    const result = getOtelNetwork({ esClient, ...PARAMS });
    await Promise.resolve();
    await Promise.resolve();

    // Both searches are in flight before either answers.
    expect(client.search).toHaveBeenCalledTimes(2);
    resolvers.forEach((resolve) => {
      return resolve();
    });
    await result;

    expect(
      client.search.mock.calls.map(([request]) => {
        return request?.index;
      })
    ).toEqual(['logs-*.otel-*', 'traces-*.otel-*']);
    client.search.mock.calls.forEach(([request]) => {
      expect(request?.query?.bool?.filter).toContainEqual({ term: { 'service.name': 'shop' } });
    });
  });

  it('returns empty lists when the indices hold nothing', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({} as never);

    await expect(getOtelNetwork({ esClient, ...PARAMS })).resolves.toEqual({
      serviceName: 'shop',
      httpRequests: [],
      slowestResources: [],
      environments: [],
      filterOptions: {
        browser: [],
        os: [],
        country: [],
        method: [],
        statusCode: [],
        domain: [],
        requestUrl: [],
      },
    });
  });

  it('returns selectable values and exact counts from the client spans', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValueOnce({} as never).mockResolvedValueOnce({
      aggregations: {
        environments: { buckets: [] },
        environmentNames: { buckets: [] },
        environmentNotDefined: { doc_count: 0 },
        inEnvironment: { requests: { buckets: [] } },
        filterOptions: {
          method: {
            values: { buckets: [{ key: 'GET', doc_count: 1 }] },
            selected: { buckets: [{ key: 'GET', doc_count: 2 }] },
          },
          statusCode: {
            values: { buckets: [0, 100, 599, 600, 99].map((key) => ({ key, doc_count: 1 })) },
          },
          requestUrl: { values: { buckets: [{ key: 'x'.repeat(1025), doc_count: 8 }] } },
        },
      },
    } as never);
    const { filterOptions } = await getOtelNetwork({ esClient, ...PARAMS });
    expect(filterOptions).toMatchObject({
      method: [{ key: 'GET', count: 2 }],
      statusCode: ['0', '100', '599'].map((key) => ({ key, count: 1 })),
      requestUrl: [],
    });
  });

  it('lists the environments of both the browser logs and the client spans', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const withEnvironment = (environment: string, inEnvironment: object) => {
      return {
        aggregations: {
          environments: { buckets: [] },
          environmentNames: { buckets: [{ key: environment }] },
          environmentNotDefined: { doc_count: 0 },
          inEnvironment,
        },
      } as never;
    };
    client.search
      .mockResolvedValueOnce(
        withEnvironment('production', {
          resources: { urls: { buckets: [] } },
        })
      )
      .mockResolvedValueOnce(withEnvironment('staging', { requests: { buckets: [] } }));

    const { environments } = await getOtelNetwork({ esClient, ...PARAMS });

    expect(environments).toEqual(['production', 'staging']);
  });

  describe('backend spans', () => {
    const REQUESTS_INDEX = 'traces-*.otel-*';
    const sampleHits = (traceId: string) => ({
      request: {
        hits: {
          hits: [
            {
              fields: {
                trace_id: [traceId],
                '@timestamp': ['2021-01-18T12:30:00.000Z'],
                duration: [50_000_000],
              },
            },
          ],
        },
      },
    });
    const withRequest = () =>
      ({
        aggregations: {
          environments: { buckets: [] },
          environmentNames: { buckets: [] },
          environmentNotDefined: { doc_count: 0 },
          inEnvironment: {
            requests: {
              buckets: [
                {
                  key: ['https://api/cart', 'GET'],
                  doc_count: 2,
                  weight: { value: 2 },
                  withOutcome: { doc_count: 2, weight: { value: 2 } },
                  failed: {
                    doc_count: 0,
                    weight: { value: 0 },
                    slowest: { request: { hits: { hits: [] } } },
                  },
                  duration: { values: [] },
                  slowest: sampleHits('trace1'),
                },
              ],
            },
          },
        },
      }) as never;

    it('counts the backend spans of the traces of the slowest requests, once the requests are known', async () => {
      const { client, esClient } = createTracedEsClientMock();
      client.search.mockImplementation((request) => {
        if (request?.index === REQUESTS_INDEX) {
          return Promise.resolve(withRequest());
        }
        if (request?.index === 'traces-apm*,traces-*.otel-*') {
          return Promise.resolve({
            aggregations: {
              traces: {
                buckets: [{ key: 'trace1', doc_count: 4, transactions: { doc_count: 1 } }],
              },
            },
          } as never);
        }
        return Promise.resolve({} as never);
      });

      const { httpRequests } = await getOtelNetwork({ esClient, ...PARAMS });

      expect(httpRequests[0].slowestRequest).toEqual({
        traceId: 'trace1',
        startTime: '2021-01-18T12:30:00.000Z',
        durationMs: 50,
        backendSpanCount: 4,
        openableInApm: true,
        traceIndices: null,
      });
      expect(httpRequests[0].slowestFailedRequest).toBeNull();
    });

    it('still lists the requests, their spans not counted, when the backend search fails', async () => {
      const { client, esClient } = createTracedEsClientMock();
      client.search.mockImplementation((request) => {
        if (request?.index === REQUESTS_INDEX) {
          return Promise.resolve(withRequest());
        }
        if (request?.index === 'traces-apm*,traces-*.otel-*') {
          return Promise.reject(new Error('security_exception'));
        }
        return Promise.resolve({} as never);
      });

      const { httpRequests } = await getOtelNetwork({ esClient, ...PARAMS });

      expect(httpRequests).toHaveLength(1);
      expect(httpRequests[0].slowestRequest?.backendSpanCount).toBeNull();
    });
  });

  it('fails when a search fails, instead of reporting empty lists', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockRejectedValue(new Error('search_phase_execution_exception'));

    await expect(getOtelNetwork({ esClient, ...PARAMS })).rejects.toThrow(
      'search_phase_execution_exception'
    );
  });
});
