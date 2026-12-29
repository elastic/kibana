/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { LOCAL_INDICES } from '../../../../common/indices';
import { errors } from '@elastic/elasticsearch';
import { SESSIONS_LOOKBACK_DAYS } from '../../../../common/sessions';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import {
  NO_ENVIRONMENTS,
  termsAggregate,
} from '../../../lib/helpers/aggregate_fixtures.test_helpers';
import { getOtelUsage } from './get_otel_usage';

const APDEX_THRESHOLD = { thresholdMs: 3000, isDefault: true };
const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'shop',
  start: 10,
  end: 20,
  summaries: null,
  apdexThreshold: APDEX_THRESHOLD,
};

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
      apdexThreshold: APDEX_THRESHOLD,
      topPages: [],
      breakdowns: {
        pageLoads: 0,
        browsers: [],
        operatingSystems: [],
        devices: [],
        countries: [],
        regions: [],
        cities: [],
      },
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
      apdexThreshold: APDEX_THRESHOLD,
      withSegments: true,
      summaries: {
        until: NOW - 2 * MINUTE,
        lagThresholdMs: 5 * MINUTE,
        from: NOW - SESSIONS_LOOKBACK_DAYS * DAY,
        summarizedFrom: null,
      },
    };
    const MONTH = { ...OVERVIEW, start: NOW - 30 * DAY, end: NOW };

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
        clicks: 100,
        crossing_clicks: 2,
        clicks_coverage: sessions,
        js_errors_coverage: sessions,
        frustration_coverage: sessions,
        rage_clicks: 3,
        dead_clicks: 2,
        error_clicks: 1,
        frustration: 6,
        affected_sessions: 2,
        crossing_rage_clicks: 0,
        crossing_dead_clicks: 0,
        crossing_error_clicks: 0,
        crossing_frustration: 0,
        crossing_affected_sessions: 0,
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

    it('keeps the last 24 hours on event totals without losing session segments', async () => {
      const { client, esClient } = setup(sessionsRows(4));
      client.search.mockResolvedValue({
        aggregations: {
          ...NO_ENVIRONMENTS,
          inEnvironment: {
            pageLoads: { doc_count: 30, weight: { value: 30 }, topPages: termsAggregate([]) },
            clicks: {
              doc_count: 40,
              weight: { value: 40 },
              selectors: termsAggregate([
                { key: '#buy', doc_count: 20, weight: { value: 20 }, tagName: termsAggregate([]) },
              ]),
            },
            frustration: {
              doc_count: 3,
              weight: { value: 3 },
              byType: termsAggregate([
                { key: 'elastic.frustration.rage_click', doc_count: 3, weight: { value: 3 } },
              ]),
              sessionsByWeight: termsAggregate([{ key: 1, doc_count: 1, sessions: { value: 1 } }]),
              elements: termsAggregate([]),
              pages: termsAggregate([]),
            },
          },
        },
      } as never);
      const usage = await getOtelUsage({ ...OVERVIEW, esClient, start: NOW - DAY, end: NOW });

      expect(usage.sessionTotals).toBeUndefined();
      expect(usage.totalClicks).toBe(40);
      expect(usage.topClicks).toMatchObject([{ cssSelector: '#buy', count: 20 }]);
      expect(usage.frustration).toMatchObject({ total: 3, rageClicks: 3, sessions: 1 });
      expect(usage.summariesQuery).not.toBeNull();
      expect(usage.breakdowns.pageLoads).toBe(30);
      const [[{ query }]] = client.esql.query.mock.calls;
      expect(query).not.toContain('SUM(click_count)');
      expect(query).not.toContain('frustration_coverage');
    });

    it('keeps recorded totals separate from event details when the logs are empty', async () => {
      const { client, esClient } = setup(sessionsRows(4));
      const usage = await getOtelUsage({ esClient, ...MONTH });

      expect(usage.sessionTotals).toEqual({
        clicks: 100,
        jsErrors: 2,
        frustration: { rageClicks: 3, deadClicks: 2, errorClicks: 1, total: 6, sessions: 2 },
      });
      expect(usage.totalClicks).toBe(0);
      expect(usage.frustration.total).toBe(0);
      expect(usage.topClicks).toEqual([]);
      expect(usage.topPages).toEqual([]);
      expect(usage.frustratedElements).toEqual([]);
      expect(usage.frustratedPages).toEqual([]);
      expect(client.esql.query).toHaveBeenCalledTimes(1);
      const [[{ query }]] = client.esql.query.mock.calls;
      expect(query).toContain('SET unmapped_fields = "nullify"');
      expect(query).toContain('session_weight = CASE(');
      expect(query).toContain('session.sampling_rate');
      expect(query).toContain('clicks = SUM(click_count * session_weight)');
      expect(query).toContain('js_errors = SUM(js_error_count * session_weight)');
      expect(query).toContain(
        'crossing_rage_clicks = SUM(rage_click_count * session_weight) WHERE is_crossing'
      );
      expect(query).toContain(
        'affected_sessions = SUM(session_weight) WHERE frustration_count > 0'
      );
      expect(query).toContain('frustration_coverage = COUNT(*) WHERE');
    });

    it('rounds extrapolated counts from mixed-rate session summaries', async () => {
      const [total, ...rows] = sessionsRows(4);
      const { esClient } = setup([
        {
          ...total,
          page_loads: 63.6,
          clicks: 204.4,
          js_errors: 5.6,
          rage_clicks: 7.4,
          dead_clicks: 3.6,
          error_clicks: 2.2,
          frustration: 13.2,
          affected_sessions: 4.5,
        },
        ...rows.map((item) => ({ ...item, page_loads: 33.4, js_errors: 2.6 })),
      ]);
      const usage = await getOtelUsage({ esClient, ...MONTH });

      expect(usage.breakdowns.pageLoads).toBe(64);
      expect(usage.breakdowns.browsers[0]).toMatchObject({ pageLoads: 33, jsErrors: 3 });
      expect(usage.sessionTotals).toEqual({
        clicks: 204,
        jsErrors: 6,
        frustration: { rageClicks: 7, deadClicks: 4, errorClicks: 2, total: 13, sessions: 5 },
      });
    });

    it.each([
      { frustration_coverage: 0, frustration: null },
      { frustration_coverage: 99 },
      { rage_clicks: 100, crossing_rage_clicks: 3, frustration: 103 },
      { affected_sessions: 50, crossing_affected_sessions: 2, frustration: 120 },
    ])('omits only frustration for missing or inaccurate counts: %j', async (counts) => {
      const [total, ...rows] = sessionsRows(100);
      const { esClient } = setup([{ ...total, ...counts }, ...rows]);
      const usage = await getOtelUsage({ esClient, ...MONTH });

      expect(usage.sessionTotals).toEqual({ clicks: 100, jsErrors: 2 });
      expect(usage.summariesQuery).not.toBeNull();
    });

    it('keeps measured zeros and bounds clicks and exceptions independently of breakdowns', async () => {
      const [total, ...rows] = sessionsRows(4);
      const { esClient } = setup([{ ...total, crossing_clicks: 3, js_errors: 0 }, ...rows]);
      const usage = await getOtelUsage({ esClient, ...MONTH });

      expect(usage.sessionTotals?.clicks).toBeUndefined();
      expect(usage.sessionTotals?.jsErrors).toBe(0);
      expect(usage.sessionTotals?.frustration?.total).toBe(6);
      expect(usage.summariesQuery).not.toBeNull();
    });

    it('omits partial or out-of-bounds totals without losing accurate breakdowns', async () => {
      const [total, ...rows] = sessionsRows(100);
      const { esClient } = setup([
        {
          ...total,
          clicks_coverage: 99,
          frustration_coverage: 0,
          js_errors: 100,
          crossing_js_errors: 3,
        },
        ...rows,
      ]);
      const usage = await getOtelUsage({ esClient, ...MONTH });

      expect(usage.sessionTotals).toBeUndefined();
      expect(usage.summariesQuery).not.toBeNull();
    });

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

    it('includes region and city breakdowns from session summaries when GeoIP provides them', async () => {
      const { client, esClient } = setup([
        ...sessionsRows(4),
        row('regions', 'Community of Madrid, ES', 20, 1950),
        row('cities', 'Madrid, Community of Madrid, ES', 18, 1900),
      ]);

      const usage = await getOtelUsage({ esClient, ...OVERVIEW });

      expect(usage.breakdowns.regions).toEqual([
        {
          name: 'Community of Madrid, ES',
          pageLoads: 20,
          lcpP75Ms: 1950,
          inpP75Ms: 120,
          jsErrors: 2,
        },
      ]);
      expect(usage.breakdowns.cities).toEqual([
        {
          name: 'Madrid, Community of Madrid, ES',
          pageLoads: 18,
          lcpP75Ms: 1900,
          inpP75Ms: 120,
          jsErrors: 2,
        },
      ]);
      const [[{ query }]] = client.esql.query.mock.calls;
      expect(query).toContain('CONCAT(geo.region, ", ", geo.country_iso)');
      expect(query).toContain('CONCAT(geo.city, ", ", geo.region, ", ", geo.country_iso)');
      expect(query).toContain('BY name = geo_label');
      expect(Parser.parse(query).errors).toEqual([]);
    });

    it('uses retained history for breakdowns, segments and the country map beyond the lookback', async () => {
      const { client, esClient } = setup(sessionsRows(4));
      const start = NOW - 90 * DAY;

      const usage = await getOtelUsage({
        ...OVERVIEW,
        esClient,
        start,
        end: NOW,
        summaries: { ...OVERVIEW.summaries, summarizedFrom: start },
      });

      expect(usage.breakdowns.countries).toMatchObject([{ name: 'ES', lcpP75Ms: 2000 }]);
      expect(usage.sessionTotals?.clicks).toBe(100);
      expect(usage.hasCountryVitals).toBe(true);
      expect(usage.summariesQuery).not.toBeNull();
      expect(JSON.stringify(client.search.mock.calls[0][0]?.aggs)).not.toContain('segmentSignals');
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

      const { summariesQuery, sessionTotals } = await getOtelUsage({ esClient, ...MONTH });

      expect(sessionTotals?.clicks).toBe(100);
      expect(summariesQuery).toBeNull();
      expect(JSON.stringify(client.search.mock.calls[0][0]?.aggs)).toContain('"browsers"');
    });

    it('reads the breakdowns from the logs when the period has no session', async () => {
      const { client, esClient } = setup(sessionsRows(0));

      const { summariesQuery, sessionTotals } = await getOtelUsage({ esClient, ...MONTH });

      expect(sessionTotals).toBeUndefined();
      expect(summariesQuery).toBeNull();
      expect(JSON.stringify(client.search.mock.calls[0][0]?.aggs)).toContain('"browsers"');
    });

    it.each([
      { statusCode: 403, error: { type: 'security_exception', reason: 'summaries unavailable' } },
      {
        statusCode: 400,
        error: { type: 'verification_exception', reason: 'Unknown index [sessions]' },
      },
    ])('reads only events when the summaries return $error.type', async ({ statusCode, error }) => {
      const { client, esClient } = setup([]);
      client.esql.query.mockRejectedValue(
        new errors.ResponseError({
          statusCode,
          body: { error },
          headers: {},
          meta: {} as never,
          warnings: [],
        })
      );

      const { summariesQuery, sessionTotals } = await getOtelUsage({ esClient, ...MONTH });

      expect(sessionTotals).toBeUndefined();
      expect(summariesQuery).toBeNull();
      expect(client.search).toHaveBeenCalledTimes(1);
    });

    it('propagates an unrelated 404 instead of falling back to events', async () => {
      const { client, esClient } = setup([]);
      const error = new errors.ResponseError({
        statusCode: 404,
        body: { error: { type: 'resource_not_found_exception', reason: 'resource not found' } },
        headers: {},
        meta: {} as never,
        warnings: [],
      });
      client.esql.query.mockRejectedValue(error);

      await expect(getOtelUsage({ esClient, ...MONTH })).rejects.toBe(error);
      expect(client.search).not.toHaveBeenCalled();
    });

    it.each([
      ['the frustration page, which reads no segments', { withSegments: false }],
      ['unknown history beyond the lookback', { start: NOW - 90 * DAY }],
      [
        'incomplete retained history',
        { summaries: { ...OVERVIEW.summaries, summarizedFrom: OVERVIEW.start + 1 } },
      ],
      ['a range shorter than 6 hours', { end: NOW - 2 * DAY + 5 * 60 * MINUTE }],
      ['a KQL query', { kuery: { term: { 'user.id': 'u-1' } } }],
      ['a page filter', { filters: { pageUrl: [{ value: '/cart', exclude: false }] } }],
      ['summaries that are not there or are rebuilt', { summaries: null }],
    ])('reads the breakdowns from the logs alone for %s', async (_name, narrowing) => {
      const { client, esClient } = setup(sessionsRows(4));

      const { summariesQuery, sessionTotals } = await getOtelUsage({
        esClient,
        ...OVERVIEW,
        ...narrowing,
      });

      expect(sessionTotals).toBeUndefined();
      expect(summariesQuery).toBeNull();
      expect(client.esql.query).not.toHaveBeenCalled();
      expect(client.search).toHaveBeenCalledTimes(1);
    });
  });
});
