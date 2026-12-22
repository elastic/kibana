/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { QUERY_LOGS_INDEX, QUERY_LOGS_OPAQUE_ID, QUERY_LOGS_SELF_SEARCH } from '../constants';
import { getQueryLogDetails } from './get_query_log_details';

const key = { index: '.ds-logs-elasticsearch.querylog-default-2026.12.21-000001', id: 'same' };
const hit = { _index: key.index, _id: key.id };
const response = {
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
};
const { signal } = new AbortController();
const createClient = () => elasticsearchServiceMock.createScopedClusterClient().asCurrentUser;

describe('getQueryLogDetails', () => {
  it('uses a fixed target, exact filters and a projection that preserves long queries and zero values', async () => {
    const client = createClient();
    const query = 'a'.repeat(8192);
    const source = {
      elasticsearch: {
        querylog: {
          query,
          filter: 'filter',
          params: { value: 1 },
          timed_out: false,
          cancelled: true,
          shards: { failed: 0 },
          clusters: { remote_count: 3, failed: 1, partial: 2 },
          resources: { cpu_ns: 0, wait_ns: 123, load_ns: 456, peak_memory_bytes: 789 },
        },
      },
      trace: { id: 'trace' },
      error: { type: 'type', message: 'message', stack_trace: 'hidden' },
      http: { request: { headers: { x_opaque_id: 'opaque', other: 'hidden' } } },
      user: { name: 'hidden' },
    };
    client.search.mockResolvedValue({ ...response, hits: { hits: [{ ...hit, _source: source }] } });
    expect(await getQueryLogDetails(client, key, signal)).toEqual({
      query,
      filter: 'filter',
      params: JSON.stringify({ value: 1 }, null, 2),
      timedOut: false,
      cancelled: true,
      failedShards: 0,
      remoteClusters: 3,
      failedClusters: 1,
      partialClusters: 2,
      cpuNs: 0,
      waitNs: 123,
      loadNs: 456,
      peakMemoryBytes: 789,
      traceId: 'trace',
      opaqueId: 'opaque',
      errorType: 'type',
      errorMessage: 'message',
    });
    expect(client.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: QUERY_LOGS_INDEX,
        size: 1,
        track_total_hits: false,
        allow_partial_search_results: false,
        _source: expect.arrayContaining(['elasticsearch.querylog.query', 'error.message']),
        query: {
          bool: {
            filter: [{ term: { _index: key.index } }, { ids: { values: [key.id] } }],
            must_not: [QUERY_LOGS_SELF_SEARCH],
          },
        },
      }),
      { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
    );
  });

  it.each([
    { hits: [] },
    { hits: [{ ...hit, _index: 'different' }] },
    { hits: [{ ...hit, _id: 'different' }] },
  ])('returns no details for missing or mismatched hits: %j', async ({ hits }) => {
    const client = createClient();
    client.search.mockResolvedValue({ ...response, hits: { hits } });
    await expect(getQueryLogDetails(client, key, signal)).resolves.toBeUndefined();
  });

  it('omits wrongly typed values and does not infer results from a failure or is_remote', async () => {
    const client = createClient();
    client.search.mockResolvedValue({
      ...response,
      hits: {
        hits: [
          {
            ...hit,
            _source: {
              event: { outcome: 'failure' },
              elasticsearch: {
                querylog: { is_remote: true, timed_out: 'true', shards: { failed: '1' } },
              },
            },
          },
        ],
      },
    });
    await expect(getQueryLogDetails(client, key, signal)).resolves.toEqual({});
  });

  it('does not report a timed out search as a missing document', async () => {
    const client = createClient();
    client.search.mockResolvedValue({ ...response, timed_out: true, hits: { hits: [] } });
    await expect(getQueryLogDetails(client, key, signal)).rejects.toThrow('Incomplete');
  });
});
