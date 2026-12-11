/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import { errors } from '@elastic/elasticsearch';
import { SESSIONS_LOOKBACK_DAYS } from '../../../../common/sessions';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { termsAggregate } from '../../../lib/helpers/aggregate_fixtures.test_helpers';
import { getOtelUsage } from './get_otel_usage';

const PARAMS = { indices: LOCAL_INDICES, serviceName: 'shop', start: 10, end: 20, summaries: null };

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
      indices: LOCAL_INDICES,
      serviceName: 'shop',
      start: NOW - 2 * DAY,
      end: NOW - DAY,
      withSegments: true,
      summaries: {
        until: NOW - 2 * MINUTE,
        lagThresholdMs: 5 * MINUTE,
        from: NOW - SESSIONS_LOOKBACK_DAYS * DAY,
        summarizedFrom: null,
      },
    };

    /** A row of a breakdown, `crossing` of its page loads from the sessions crossing the edges. */
    const row = (
      breakdown: string,
      name: string,
      pageLoads: number,
      lcp: number,
      crossing = 0
    ) => ({
      breakdown,
      name,
      page_loads: pageLoads,
      crossing_page_loads: crossing,
      js_errors: 2,
      crossing_js_errors: 0,
      lcp_samples: pageLoads,
      crossing_lcp_samples: 0,
      inp_samples: pageLoads,
      crossing_inp_samples: 0,
      lcp,
      inp: 120,
      recorded_sessions: null,
      country_vitals: null,
    });

    /** The summaries' `FORK` rows: the totals, then each breakdown's, Chrome's as given. */
    const sessionsRows = (sessions: number, chrome = row('browsers', 'Chrome', 20, 2100)) => [
      {
        ...row('total', '', 30, 0),
        name: null,
        lcp: null,
        inp: null,
        recorded_sessions: sessions,
        country_vitals: 3,
      },
      // Not in order: FORK keeps no order across its branches.
      row('browsers', 'Safari', 10, 1900),
      chrome,
      row('operatingSystems', 'Android', 30, 2000),
      row('devices', 'Mobile', 30, 2000),
      row('countries', 'ES', 30, 2000),
    ];

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(NOW);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    /** The summaries answer the ES|QL query, and the logs the search. */
    const setup = (rows: Array<Record<string, unknown>>) => {
      const { client, esClient } = createTracedEsClientMock();
      client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
      client.search.mockResolvedValue({} as never);
      return { client, esClient };
    };

    it('reads the breakdowns and their segments from the summaries, and leaves them out of the logs search', async () => {
      const { client, esClient } = setup(sessionsRows(4));

      const usage = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(usage.breakdowns.pageLoads).toBe(30);
      // By page loads, whatever the order of the rows.
      expect(usage.breakdowns.browsers).toEqual([
        { name: 'Chrome', pageLoads: 20, lcpP75Ms: 2100, inpP75Ms: 120, jsErrors: 2 },
        { name: 'Safari', pageLoads: 10, lcpP75Ms: 1900, inpP75Ms: 120, jsErrors: 2 },
      ]);
      expect(usage.breakdowns.countries).toEqual([
        { name: 'ES', pageLoads: 30, lcpP75Ms: 2000, inpP75Ms: 120, jsErrors: 2 },
      ]);
      expect(usage.hasCountryVitals).toBe(true);
      // The map's scope: the application without the range, which the map takes from its time range.
      expect(JSON.stringify(usage.summariesQuery)).toContain('"service.name":"shop"');
      expect(JSON.stringify(usage.summariesQuery)).not.toContain('start_time');
      const [[{ query, filter }]] = client.esql.query.mock.calls;
      expect(query).toContain('FROM digital-experience-sessions-browser-*');
      expect(query).toContain('| FORK');
      // The sessions' histograms merge, cast for ES|QL's PERCENTILE.
      expect(query).toContain('lcp = PERCENTILE(web_vital_histograms.lcp::TDIGEST, 75)');
      expect(query).toContain('BY name = `user_agent`.browser');
      expect(JSON.stringify(filter)).toContain('"service.name":"shop"');
      expect(JSON.stringify(filter)).toContain('start_time');
      // Every country, for the bound: the map shades each one.
      expect(query).toContain(
        'BY name = geo.country_iso | WHERE page_loads > 0 | SORT page_loads DESC, name ASC | EVAL'
      );
      const logsAggs = JSON.stringify(client.search.mock.calls[0][0]?.aggs);
      expect(logsAggs).not.toContain('"browsers"');
      expect(logsAggs).not.toContain('segmentSignals');
    });

    it('bounds every country the map shades, and lists the first 50', async () => {
      const countries = Array.from({ length: 60 }, (_, index) =>
        row('countries', `C${index}`, 200 - index, 2000)
      );
      const listed = setup([...sessionsRows(4), ...countries]);
      const { breakdowns } = await getOtelUsage({ esClient: listed.esClient, ...OVERVIEW });
      expect(breakdowns.countries).toHaveLength(50);
      expect(breakdowns.countries[0].name).toBe('C0');

      // The 60th country, which the list leaves out, has 5 of its 141 page loads from the sessions
      // crossing the edges.
      countries[59] = row('countries', 'C59', 141, 2000, 5);
      const bounded = setup([...sessionsRows(4), ...countries]);
      const { summariesQuery } = await getOtelUsage({ esClient: bounded.esClient, ...OVERVIEW });
      expect(summariesQuery).toBeNull();
    });

    it('keeps a row under 50 page loads, which one session moves by more than 2%', async () => {
      // 5 of Chrome's 20 page loads.
      const { esClient } = setup(sessionsRows(4, row('browsers', 'Chrome', 20, 2100, 5)));

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).not.toBeNull();
    });

    it('reads the breakdowns from the logs when the sessions crossing the edges hold more than 2% of a row', async () => {
      // 5 of Chrome's 200 page loads.
      const { client, esClient } = setup(sessionsRows(4, row('browsers', 'Chrome', 200, 2100, 5)));

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).toBeNull();
      expect(JSON.stringify(client.search.mock.calls[0][0]?.aggs)).toContain('"browsers"');
    });

    it('reads the breakdowns from the logs when the period has no session', async () => {
      const { client, esClient } = setup(sessionsRows(0));

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).toBeNull();
      expect(JSON.stringify(client.search.mock.calls[0][0]?.aggs)).toContain('"browsers"');
    });

    it('reads the breakdowns from the logs when the user cannot read the summaries', async () => {
      const { client, esClient } = setup([]);
      client.esql.query.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 403,
          body: { error: { type: 'security_exception', reason: 'unauthorized' } },
          headers: {},
          meta: {} as never,
          warnings: [],
        })
      );

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(summariesQuery).toBeNull();
      expect(client.search).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['the frustration page, which reads no segments', { withSegments: false }],
      ['a range shorter than 6 hours', { end: NOW - 2 * DAY + 5 * 60 * MINUTE }],
      ['a KQL query', { kuery: { term: { 'user.id': 'u-1' } } }],
      ['a page filter', { filters: { pageUrl: [{ value: '/cart', exclude: false }] } }],
      ['summaries that are not there or are rebuilt', { summaries: null }],
    ])('reads the breakdowns from the logs alone for %s', async (_name, narrowing) => {
      const { client, esClient } = setup(sessionsRows(4));

      const { summariesQuery } = await getOtelUsage({ esClient, ...OVERVIEW, ...narrowing });

      expect(summariesQuery).toBeNull();
      expect(client.esql.query).not.toHaveBeenCalled();
      expect(client.search).toHaveBeenCalledTimes(1);
    });
  });
});
