/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { LOCAL_INDICES } from '../../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getSessionPeriodKpis, sessionsApdexSearch } from './sessions_kpis';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const PARAMS = {
  serviceName: 'storefront-web',
  start: 2 * DAY,
  end: 3 * DAY,
  percentile: 75 as const,
  indices: LOCAL_INDICES,
};

const SUMMARY_ROW = { recorded_sessions: 40, sessions: 40 };

describe('sessionsApdexSearch', () => {
  it('counts the page loads of the sessions that overlap the period by band, at T', () => {
    const request = sessionsApdexSearch({
      ...PARAMS,
      environment: 'production',
      thresholdMs: 2000,
    });

    expect(request).toMatchObject({
      index: LOCAL_INDICES.browserSessions,
      size: 0,
      aggs: {
        apdex: {
          range: {
            field: 'load_time.histogram',
            keyed: true,
            ranges: [
              { key: 'satisfied', to: 2000.001 },
              { key: 'tolerating', from: 2000.001, to: 8000.001 },
              { key: 'frustrated', from: 8000.001 },
            ],
          },
        },
      },
    });
    const query = JSON.stringify(request.query);
    expect(query).toContain('storefront-web');
    expect(query).toContain('production');
    expect(query).toContain(new Date(3 * DAY).toISOString());
  });
});

describe('getSessionPeriodKpis', () => {
  it('reads the Apdex counts of the period alongside its KPIs', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([SUMMARY_ROW]) as never);
    client.search.mockResolvedValue({
      aggregations: {
        apdex: {
          buckets: {
            satisfied: { doc_count: 70 },
            tolerating: { doc_count: 20 },
            frustrated: { doc_count: 10 },
          },
        },
      },
    } as never);

    const row = await getSessionPeriodKpis(esClient, { ...PARAMS, thresholdMs: 2500 });

    expect(row?.apdex).toEqual({ satisfied: 70, tolerating: 20, frustrated: 10 });
    expect(JSON.stringify(client.search.mock.calls[0][0])).toContain('2500.001');
  });

  it('uses the default T when none is given, and counts nothing without a load time', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([SUMMARY_ROW]) as never);
    client.search.mockResolvedValue({ hits: { hits: [] } } as never);

    const row = await getSessionPeriodKpis(esClient, PARAMS);

    expect(row?.apdex).toEqual({ satisfied: 0, tolerating: 0, frustrated: 0 });
    expect(JSON.stringify(client.search.mock.calls[0][0])).toContain('3000.001');
  });

  it('has no summaries when the user cannot read them, as for the other KPIs', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([SUMMARY_ROW]) as never);
    client.search.mockRejectedValue(
      new errors.ResponseError({
        statusCode: 403,
        body: { error: { type: 'security_exception', reason: 'unauthorized' } },
        headers: {},
        warnings: null,
        meta: {} as never,
      })
    );

    await expect(getSessionPeriodKpis(esClient, PARAMS)).resolves.toBeUndefined();
  });

  it('does not hide another failure of the Apdex search', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([SUMMARY_ROW]) as never);
    client.search.mockRejectedValue(new Error('shard failure'));

    await expect(getSessionPeriodKpis(esClient, PARAMS)).rejects.toThrow('shard failure');
  });
});
