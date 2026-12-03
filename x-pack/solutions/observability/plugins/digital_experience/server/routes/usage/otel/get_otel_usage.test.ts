/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { termsAggregate } from '../../../lib/helpers/aggregate_fixtures.test_helpers';
import { getOtelUsage } from './get_otel_usage';

const PARAMS = { serviceName: 'shop', start: 10, end: 20, summaries: null };

describe('getOtelUsage', () => {
  it('searches the OTel logs of the application', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({} as never);

    await getOtelUsage({ esClient, ...PARAMS });

    expect(client.search).toHaveBeenCalledTimes(1);
    const [[request]] = client.search.mock.calls;
    expect(request?.index).toBe('logs-*.otel-*');
    expect(request?.query?.bool?.filter).toContainEqual({ term: { 'service.name': 'shop' } });
  });

  it('returns empty lists when the indices hold nothing', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({} as never);

    await expect(getOtelUsage({ esClient, ...PARAMS })).resolves.toEqual({
      serviceName: 'shop',
      topPages: [],
      breakdowns: { pageLoads: 0, browsers: [], operatingSystems: [], devices: [], countries: [] },
      hasCountryVitals: false,
      topClicks: [],
      totalClicks: 0,
      frustration: { rageClicks: 0, deadClicks: 0, errorClicks: 0, total: 0, sessions: 0 },
      frustratedElements: [],
      frustratedPages: [],
      summariesQuery: null,
      environments: [],
    });
  });

  it('lists the environments of the application, "Not defined" first', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({
      aggregations: {
        environments: { buckets: [{ key: 'production' }] },
        environmentNames: { buckets: [{ key: 'staging' }] },
        environmentNotDefined: { doc_count: 1 },
        inEnvironment: {
          pageLoads: {
            doc_count: 0,
            topPages: termsAggregate([]),
            browsers: termsAggregate([]),
            operatingSystems: termsAggregate([]),
            devices: termsAggregate([]),
            countries: termsAggregate([]),
          },
          clicks: { doc_count: 0, selectors: termsAggregate([]) },
          frustration: {
            doc_count: 0,
            byType: termsAggregate([]),
            sessions: { value: 0 },
            elements: termsAggregate([]),
            pages: termsAggregate([]),
          },
        },
      },
    } as never);

    const { environments } = await getOtelUsage({ esClient, ...PARAMS });

    expect(environments).toEqual(['ENVIRONMENT_NOT_DEFINED', 'production', 'staging']);
  });

  it('fails when the search fails, instead of reporting empty panels', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockRejectedValue(new Error('search_phase_execution_exception'));

    await expect(getOtelUsage({ esClient, ...PARAMS })).rejects.toThrow(
      'search_phase_execution_exception'
    );
  });

  describe('with the session summaries', () => {
    const MINUTE = 60_000;
    const DAY = 24 * 60 * MINUTE;
    const NOW = Date.UTC(2026, 10, 20, 12);
    // A day that ended before the summaries' checkpoint.
    const OVERVIEW = {
      serviceName: 'shop',
      start: NOW - 2 * DAY,
      end: NOW - DAY,
      withSegments: true,
      summaries: { until: NOW - 2 * MINUTE, lagThresholdMs: 5 * MINUTE },
    };

    // A row, `crossing` of its page loads from the sessions crossing the period's edges.
    const row = (key: string, pageLoads: number, lcp: number, crossing = 0) => ({
      key,
      doc_count: 1,
      pageLoads: { value: pageLoads },
      jsErrors: { value: 2 },
      lcpSamples: { value: pageLoads },
      inpSamples: { value: pageLoads },
      lcp: { values: [{ key: 75, value: lcp }] },
      inp: { values: [{ key: 75, value: 120 }] },
      crossingEdges: {
        pageLoads: { value: crossing },
        jsErrors: { value: 0 },
        lcpSamples: { value: 0 },
        inpSamples: { value: 0 },
      },
    });

    /** The summaries, with Chrome's row as given. */
    const sessionsResponse = (sessions: number, chrome = row('Chrome', 20, 2100)) => ({
      hits: { total: { value: sessions, relation: 'eq' }, hits: [] },
      aggregations: {
        pageLoads: { value: 30 },
        crossingEdges: { pageLoads: { value: 0 } },
        browsers: { buckets: [chrome, row('Safari', 10, 1900), row('Opera', 0, 0)] },
        operatingSystems: { buckets: [row('Android', 30, 2000)] },
        devices: { buckets: [row('Mobile', 30, 2000)] },
        countries: { buckets: [row('ES', 30, 2000)] },
        countryVitals: { doc_count: 3 },
      },
    });

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    /** The summaries' search answers first, then the logs'. */
    const setup = (sessions: unknown) => {
      const { client, esClient } = createTracedEsClientMock();
      client.search.mockResolvedValueOnce(sessions as never).mockResolvedValueOnce({} as never);
      return { client, esClient };
    };

    it('reads the breakdowns and their segments from the summaries, and leaves them out of the logs search', async () => {
      const { client, esClient } = setup(sessionsResponse(4));

      const usage = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(usage.breakdowns.pageLoads).toBe(30);
      // A browser whose sessions loaded no page is no row.
      expect(usage.breakdowns.browsers).toEqual([
        { name: 'Chrome', pageLoads: 20, lcpP75Ms: 2100, inpP75Ms: 120, jsErrors: 2 },
        { name: 'Safari', pageLoads: 10, lcpP75Ms: 1900, inpP75Ms: 120, jsErrors: 2 },
      ]);
      expect(usage.hasCountryVitals).toBe(true);
      expect(JSON.stringify(usage.summariesQuery)).toContain('"service.name":"shop"');
      const [[sessionsRequest], [logsRequest]] = client.search.mock.calls;
      expect(sessionsRequest?.index).toBe('digital-experience-sessions-browser-*');
      expect(sessionsRequest?.query).toEqual(usage.summariesQuery);
      const logsAggs = JSON.stringify(logsRequest?.aggs);
      expect(logsAggs).not.toContain('"browsers"');
      expect(logsAggs).not.toContain('segmentSignals');
    });

    it('keeps a row under 50 page loads, which one session moves by more than 2%', async () => {
      // 5 of Chrome's 20 page loads.
      const { client, esClient } = setup(sessionsResponse(4, row('Chrome', 20, 2100, 5)));

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).not.toBeNull();
      const [[sessionsRequest]] = client.search.mock.calls;
      expect(JSON.stringify(sessionsRequest?.aggs)).toContain('"crossingEdges"');
    });

    it('reads the breakdowns from the logs when the sessions crossing the edges hold more than 2% of a row', async () => {
      // 5 of Chrome's 200 page loads.
      const { client, esClient } = setup(sessionsResponse(4, row('Chrome', 200, 2100, 5)));

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).toBeNull();
      const [, [logsRequest]] = client.search.mock.calls;
      expect(JSON.stringify(logsRequest?.aggs)).toContain('"browsers"');
    });

    it('reads the breakdowns from the logs when the period has no session', async () => {
      const { client, esClient } = setup(sessionsResponse(0));

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).toBeNull();
      const [, [logsRequest]] = client.search.mock.calls;
      expect(JSON.stringify(logsRequest?.aggs)).toContain('"browsers"');
    });

    it('reads the breakdowns from the logs when the user cannot read the summaries', async () => {
      const { client, esClient } = createTracedEsClientMock();
      client.search
        .mockRejectedValueOnce(
          new errors.ResponseError({
            statusCode: 403,
            body: { error: { type: 'security_exception', reason: 'unauthorized' } },
            headers: {},
            meta: {} as never,
            warnings: [],
          })
        )
        .mockResolvedValueOnce({} as never);

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).toBeNull();
      expect(client.search).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['the frustration page, which reads no segments', { withSegments: false }],
      ['a range shorter than 6 hours', { end: NOW - 2 * DAY + 5 * 60 * MINUTE }],
      ['a KQL query', { kuery: { term: { 'user.id': 'u-1' } } }],
      ['a page filter', { filters: { pageUrl: [{ value: '/cart', exclude: false }] } }],
      ['summaries that are not there or are rebuilt', { summaries: null }],
    ])('reads the breakdowns from the logs alone for %s', async (_name, narrowing) => {
      const { client, esClient } = createTracedEsClientMock();
      client.search.mockResolvedValue({} as never);

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW, ...narrowing });

      expect(summariesQuery).toBeNull();
      expect(client.search).toHaveBeenCalledTimes(1);
    });
  });
});
