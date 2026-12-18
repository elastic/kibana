/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { LOCAL_INDICES } from '../../../../common/indices';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getSessionPickers } from './session_pickers';

const params = {
  indices: LOCAL_INDICES,
  serviceName: 'store',
  start: 1000,
  end: 5000,
  environment: 'prod',
  filters: {
    browser: [{ value: 'Chrome', exclude: false }],
    country: [{ value: 'US', exclude: true }],
  },
};

const result = (crossing = 2) => ({
  aggregations: {
    environments: {
      buckets: [{ key: 'test' }, { key: ENVIRONMENT_NOT_DEFINED_VALUE }, { key: 'prod' }],
    },
    browser: {
      values: {
        buckets: [
          {
            key: 'Firefox',
            doc_count: 4,
            loads: { value: 100 },
            crossing: { loads: { value: crossing } },
          },
          {
            key: 'X'.repeat(2048),
            doc_count: 1,
            loads: { value: 1 },
            crossing: { loads: { value: 0 } },
          },
        ],
      },
    },
  },
});

describe('getSessionPickers', () => {
  it('ranks values by recorded page loads, scoped by all filters except their own', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue(result() as never);
    const pickers = await getSessionPickers(esClient, params, true);
    expect(pickers?.environments).toEqual([ENVIRONMENT_NOT_DEFINED_VALUE, 'prod', 'test']);
    expect(pickers?.filters.browser).toEqual([{ key: 'Firefox', count: 100 }]);
    expect(pickers?.filters.pageUrl).toEqual([]);
    const [[request]] = client.search.mock.calls;
    expect(request?.index).toBe(LOCAL_INDICES.browserSessions);
    expect(JSON.stringify(request?.query)).toContain('store');
    expect(JSON.stringify(request?.query)).not.toMatch(/Chrome|US|prod/);
    const browser = request?.aggs?.browser;
    expect(browser?.aggs?.values).toMatchObject({
      terms: { field: 'user_agent.browser', order: { loads: 'desc' } },
      aggs: { loads: { sum: { field: 'page_load_count' } } },
    });
    expect(JSON.stringify(browser?.filter)).toContain('prod');
    expect(JSON.stringify(browser?.filter)).toContain(
      '"must_not":[{"terms":{"geo.country_iso":["US"]}}]'
    );
    expect(JSON.stringify(browser?.filter)).not.toContain('Chrome');
    expect(JSON.stringify(request?.aggs?.country?.filter)).toContain('Chrome');
    expect(JSON.stringify(request?.aggs?.country?.filter)).not.toContain('US');
  });

  it('includes historical environments without adding their page loads to current options', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue(result() as never);
    await getSessionPickers(esClient, { ...params, environmentStart: 0 }, true);
    const [[request]] = client.search.mock.calls;
    expect(JSON.stringify(request?.query)).toContain(new Date(0).toISOString());
    expect(JSON.stringify(request?.aggs?.browser.filter)).toContain(
      new Date(params.start).toISOString()
    );
  });

  it('leaves the facets out when only environments are needed', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue(result() as never);
    const pickers = await getSessionPickers(esClient, params, false);
    expect(pickers?.environments).toContain('prod');
    expect(Object.keys(client.search.mock.calls[0][0]?.aggs ?? {})).toEqual(['environments']);
  });

  it('falls back if the edge share is too large or no summaries remain', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValueOnce(result(3) as never);
    client.search.mockResolvedValueOnce({
      aggregations: { environments: { buckets: [] } },
    } as never);
    await expect(getSessionPickers(esClient, params, true)).resolves.toBeUndefined();
    await expect(getSessionPickers(esClient, params, true)).resolves.toBeUndefined();
  });

  it('falls back on denied access but propagates other failures', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockRejectedValueOnce(
      new errors.ResponseError({
        statusCode: 403,
        body: { error: { type: 'security_exception', reason: 'unauthorized' } },
        headers: {},
        warnings: null,
        meta: {} as never,
      })
    );
    client.search.mockRejectedValueOnce(new Error('shard failure'));
    await expect(getSessionPickers(esClient, params, true)).resolves.toBeUndefined();
    await expect(getSessionPickers(esClient, params, true)).rejects.toThrow('shard failure');
  });
});
