/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { errorsGroupsFilter } from '../errors/otel/errors_query';
import { getErrorDetails } from './get_error_details';

const fingerprint = 'a'.repeat(64);
const search = { indices: LOCAL_INDICES, serviceName: 'shop', start: 10, end: 20 };

describe('getErrorDetails', () => {
  it('reads the selected group from the same filtered exception logs as the Errors tab', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    const params = {
      ...search,
      environment: 'production',
      kuery: { match: { 'service.version': '1.0' } },
      filters: {
        browser: [{ value: 'Chrome', exclude: false }],
        pageUrl: [{ value: '/checkout', exclude: false }],
      },
    };

    await expect(getErrorDetails({ esClient, ...params }, fingerprint)).resolves.toEqual({
      browsers: [],
      sampleSessions: [],
    });

    expect(client.esql.query).toHaveBeenCalledTimes(1);
    const [[request]] = client.esql.query.mock.calls;
    expect(request).toMatchObject({
      filter: errorsGroupsFilter(params),
      params: [{ fingerprint }],
      allow_partial_results: false,
    });
    const query = request?.query;
    expect(query).toContain('SET unmapped_fields = "nullify"; FROM logs-*.otel-*');
    expect(query).toContain('WHERE event_name == "exception"');
    expect(query).toContain('filter_browser IN ("Chrome")');
    expect(query).toContain('filter_page_url IN ("/checkout")');
    expect(query).toContain('fingerprint = COALESCE(stored_fingerprint, SHA256(');
    expect(query).toContain('WHERE fingerprint == ?fingerprint');
  });

  it('limits browsers, versions and latest nonempty sessions independently', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    await getErrorDetails({ esClient, ...search }, fingerprint);

    const [[request]] = client.esql.query.mock.calls;
    const query = request?.query;
    expect(query).toContain(
      'session_id = CASE(TRIM(TO_STRING(attributes.session.id)) IN ("", "null"), NULL'
    );
    expect(query).toContain('FORK (WHERE browser_name IS NOT NULL');
    expect(query).toContain('BY browser_name | SORT events DESC, browser_name | LIMIT 10');
    expect(query).toContain('WHERE app_version IS NOT NULL');
    expect(query).toContain('first_seen = MIN(@timestamp) BY app_version');
    expect(query).toContain('SORT events DESC, app_version | LIMIT 10');
    // The branches' same-named columns have to be of one type: the weighted events are doubles
    expect(query).toContain('events = TO_DOUBLE(COUNT(*))');
    expect(query).toContain('WHERE session_id IS NOT NULL');
    expect(query).toContain('last_seen = MAX(@timestamp)');
    expect(query).toContain('BY session_id | SORT last_seen DESC, session_id | LIMIT 3');
    expect(query).toMatch(/LIMIT 23$/);
    expect(query).not.toContain('VALUES(');
  });

  it('keeps the session counts separate from browser totals, including sessions without a browser', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const latest = '2026-12-13T20:30:00.000Z';
    const earlier = '2026-12-13T20:10:00.000Z';
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          { session_id: 'new', browser_name: 'Chrome', last_seen: latest, events: 2 },
          { session_id: 'old', last_seen: earlier, events: 7 },
          { browser_name: 'Chrome', events: 11 },
          { browser_name: 'Firefox', events: 3 },
        ])
      )
      .mockResolvedValueOnce(esqlResponse([]));

    await expect(getErrorDetails({ esClient, ...search }, fingerprint)).resolves.toEqual({
      browsers: [
        { name: 'Chrome', count: 11 },
        { name: 'Firefox', count: 3 },
      ],
      sampleSessions: [
        { sessionId: 'new', browser: 'Chrome', lastSeen: latest, count: 2 },
        { sessionId: 'old', browser: null, lastSeen: earlier, count: 7 },
      ],
    });
  });

  it('counts only the top error buckets against all matching views, preferring navigations globally', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const firstSeen = '2026-12-13T20:04:00.000Z';
    const version = 'release "1"';
    const params = {
      ...search,
      environment: 'production',
      kuery: { term: { 'os.name': 'Linux' } },
      filters: {
        browser: [{ value: 'Firefox', exclude: false }],
        pageUrl: [{ value: '/checkout', exclude: false }],
      },
    };
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          { app_version: version, first_seen: firstSeen, events: 12 },
          { browser_name: 'Firefox', events: 11 },
          { app_version: '2', first_seen: firstSeen, events: 3 },
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          {
            event_name: 'browser.navigation_timing',
            page_views: 80,
            browser_0: 80,
            version_0: 60,
            version_1: 20,
          },
          {
            event_name: 'browser.navigation',
            page_views: 200,
            browser_0: 200,
            version_0: 100,
            version_1: 0,
          },
        ])
      );

    const details = await getErrorDetails({ esClient, ...params }, fingerprint);
    expect(details.traffic).toEqual({
      pageViews: 200,
      browsers: [{ name: 'Firefox', pageViews: 200 }],
      versions: [
        { name: version, count: 12, firstSeen, pageViews: 100 },
        { name: '2', count: 3, firstSeen, pageViews: 0 },
      ],
    });
    const [, [request]] = client.esql.query.mock.calls;
    expect(request).toMatchObject({
      filter: errorsGroupsFilter(params),
      params: [{ browser_0: 'Firefox' }, { version_0: version }, { version_1: '2' }],
      allow_partial_results: false,
    });
    const query = request?.query;
    expect(query).toContain('filter_browser IN ("Firefox")');
    expect(query).toContain('filter_page_url IN ("/checkout")');
    expect(query).toContain('event_name IN ("browser.navigation", "browser.navigation_timing")');
    expect(query).toContain('resource.attributes.service.version');
    expect(query).toContain('session_weight = CASE(');
    expect(query).toContain('SUM(session_weight) WHERE app_version == ?version_0');
    expect(query).toContain('SUM(session_weight) WHERE browser_name == ?browser_0');
    expect(query).toContain('BY event_name | LIMIT 2');
    expect(query).not.toContain('fingerprint');
  });

  it('rounds extrapolated browser, version and traffic counts while keeping sample session counts as recorded', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const firstSeen = '2026-12-13T20:04:00.000Z';
    const lastSeen = '2026-12-13T20:30:00.000Z';
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([
          { session_id: 's1', browser_name: 'Chrome', last_seen: lastSeen, events: 2 },
          { browser_name: 'Chrome', events: 13.4 },
          { app_version: '2.0', first_seen: firstSeen, events: 6.6 },
        ])
      )
      .mockResolvedValueOnce(
        esqlResponse([
          {
            event_name: 'browser.navigation',
            page_views: 120.6,
            browser_0: 80.4,
            version_0: 40.5,
          },
        ])
      );

    const details = await getErrorDetails({ esClient, ...search }, fingerprint);
    expect(details).toEqual({
      browsers: [{ name: 'Chrome', count: 13 }],
      sampleSessions: [{ sessionId: 's1', browser: 'Chrome', lastSeen, count: 2 }],
      traffic: {
        pageViews: 121,
        browsers: [{ name: 'Chrome', pageViews: 80 }],
        versions: [{ name: '2.0', firstSeen, count: 7, pageViews: 41 }],
      },
    });
  });

  it.each([0, 350])('keeps affected versions with %i fallback page loads', async (pageViews) => {
    const { client, esClient } = createTracedEsClientMock();
    const firstSeen = '2026-12-13T20:04:00.000Z';
    client.esql.query
      .mockResolvedValueOnce(
        esqlResponse([{ app_version: '1.1', first_seen: firstSeen, events: 7 }])
      )
      .mockResolvedValueOnce(
        esqlResponse(
          pageViews
            ? [
                {
                  event_name: 'browser.navigation_timing',
                  page_views: pageViews,
                  version_0: pageViews,
                },
              ]
            : []
        )
      );
    const details = await getErrorDetails({ esClient, ...search }, fingerprint);
    expect(details.traffic).toEqual({
      pageViews,
      browsers: [],
      versions: [{ name: '1.1', count: 7, firstSeen, pageViews }],
    });
  });
});
