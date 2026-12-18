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
import { webExperienceAggregation } from '../../../lib/helpers/experience_rating';
import { getSessionApdexCounts, getSessionPeriodKpis, sessionsApdexSearch } from './sessions_kpis';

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
  it('counts the sessions by rating of the sessions that overlap the period, at T, and no page loads by band', () => {
    const request = sessionsApdexSearch({
      ...PARAMS,
      environment: 'production',
      thresholdMs: 2000,
    });

    expect(request).toMatchObject({
      index: LOCAL_INDICES.browserSessions,
      size: 0,
      aggs: {
        experience: webExperienceAggregation(2000),
      },
    });
    expect(request.aggs).not.toHaveProperty('apdex');
    const query = JSON.stringify(request.query);
    expect(query).toContain('storefront-web');
    expect(query).toContain('production');
    expect(query).toContain(new Date(3 * DAY).toISOString());
  });
});

const FORBIDDEN = new errors.ResponseError({
  statusCode: 403,
  body: { error: { type: 'security_exception', reason: 'unauthorized' } },
  headers: {},
  warnings: null,
  meta: {} as never,
});

describe('getSessionPeriodKpis', () => {
  it('reads the KPIs of the period without rating its sessions', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([SUMMARY_ROW]) as never);

    const row = await getSessionPeriodKpis(esClient, PARAMS);

    expect(row?.counts.sessions).toBe(40);
    expect(row).not.toHaveProperty('experience');
    expect(client.search).not.toHaveBeenCalled();
  });

  it('has no summaries when the user cannot read them', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockRejectedValue(FORBIDDEN);

    await expect(getSessionPeriodKpis(esClient, PARAMS)).resolves.toBeUndefined();
  });
});

describe('getSessionApdexCounts', () => {
  it('reads the rating counts of the period at T', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({
      aggregations: {
        experience: {
          buckets: {
            good: { doc_count: 30, weight: { value: 300.5 } },
            tolerating: { doc_count: 6, weight: { value: 60 } },
            frustrated: { doc_count: 4, weight: { value: 40 } },
          },
        },
      },
    } as never);

    const counts = await getSessionApdexCounts(esClient, { ...PARAMS, thresholdMs: 2500 });

    expect(counts).toEqual({
      counts: { good: 300.5, tolerating: 60, frustrated: 40 },
      samples: 40,
    });
    expect(JSON.stringify(client.search.mock.calls[0][0])).toEqual(
      JSON.stringify(sessionsApdexSearch({ ...PARAMS, thresholdMs: 2500 }))
    );
  });

  it('uses the default T when none is given, and counts nothing without sessions', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({ hits: { hits: [] } } as never);

    const counts = await getSessionApdexCounts(esClient, PARAMS);

    expect(counts).toEqual({ counts: { good: 0, tolerating: 0, frustrated: 0 }, samples: 0 });
    expect(JSON.stringify(client.search.mock.calls[0][0])).toEqual(
      JSON.stringify(sessionsApdexSearch({ ...PARAMS, thresholdMs: 3000 }))
    );
  });

  it('has no counts when the user cannot read the summaries', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockRejectedValue(FORBIDDEN);

    await expect(getSessionApdexCounts(esClient, PARAMS)).resolves.toBeUndefined();
  });

  it('does not hide another failure of the search', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockRejectedValue(new Error('shard failure'));

    await expect(getSessionApdexCounts(esClient, PARAMS)).rejects.toThrow('shard failure');
  });
});
