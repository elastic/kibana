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

  it('limits browsers by count and nonempty sessions by latest occurrence independently', async () => {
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
    expect(query).toContain('WHERE session_id IS NOT NULL');
    expect(query).toContain('last_seen = MAX(@timestamp)');
    expect(query).toContain('BY session_id | SORT last_seen DESC, session_id | LIMIT 3');
    expect(query).not.toContain('VALUES(');
  });

  it('keeps the session counts separate from browser totals, including sessions without a browser', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const latest = '2026-12-13T20:30:00.000Z';
    const earlier = '2026-12-13T20:10:00.000Z';
    client.esql.query.mockResolvedValue(
      esqlResponse([
        { session_id: 'new', browser_name: 'Chrome', last_seen: latest, events: 2 },
        { session_id: 'old', last_seen: earlier, events: 7 },
        { browser_name: 'Chrome', events: 11 },
        { browser_name: 'Firefox', events: 3 },
      ])
    );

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
});
