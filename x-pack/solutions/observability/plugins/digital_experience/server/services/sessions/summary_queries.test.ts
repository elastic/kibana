/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { SESSION_ATTRIBUTE_FIELDS } from '../../../common/session_attribute_fields';
import {
  SESSIONS_FRUSTRATION_URL_CANDIDATES,
  SESSIONS_FRUSTRATION_VALUES,
  SESSIONS_JOURNEY_URL_CANDIDATES,
  SESSIONS_VISIT_CANDIDATES,
} from '../../../common/sessions';
import { FULL_HASH_RANGE, HASH_SPACE } from './hash_ranges';
import {
  SESSION_ATTRIBUTE_GROUPS,
  attributeColumn,
  attributeQueryParts,
  browserReplayStartQuery,
  browserSessionEvents,
  bucketDigitsOf,
  changedSessionIdsQuery,
  changedSessionsCountQuery,
  sessionSummaryQuery,
} from './summary_queries';

const WINDOW = { changedFrom: '2026-11-10T10:00:00.000Z', changedTo: '2026-11-10T10:01:00.000Z' };
const REBUILD = { changedTo: WINDOW.changedTo, rebuildFrom: '2026-11-09T10:00:00.000Z' };

describe('attributeQueryParts', () => {
  it('cleans shared raw fields once and coalesces only cleaned columns in priority order', () => {
    const { cleanedEvals, evals } = attributeQueryParts(
      { first: ['source.a', 'source.b'], second: ['source.b', 'source.c'] },
      { group: ['first', 'second'] }
    );

    expect(cleanedEvals).toEqual(
      ['a', 'b', 'c'].map(
        (field) =>
          `c_raw_source_${field} = CASE(TRIM(TO_STRING(raw_source_${field})) IN ("", "null"), null, TRIM(TO_STRING(raw_source_${field})))`
      )
    );
    expect(evals).toEqual([
      'attribute_first = COALESCE(c_raw_source_a, c_raw_source_b)',
      'attribute_second = COALESCE(c_raw_source_b, c_raw_source_c)',
    ]);
  });
});

describe('SESSION_ATTRIBUTE_FIELDS geo', () => {
  it('reads the ECS names of an ingest pipeline before the OTel names of the collector', () => {
    expect(SESSION_ATTRIBUTE_FIELDS.countryIso).toEqual([
      'attributes.client.geo.country_iso_code',
      'resource.attributes.client.geo.country_iso_code',
      'attributes.geo.country.iso_code',
      'resource.attributes.geo.country.iso_code',
    ]);
    expect(SESSION_ATTRIBUTE_FIELDS.region).toEqual([
      'attributes.client.geo.region_name',
      'resource.attributes.client.geo.region_name',
      'attributes.geo.region_name',
      'resource.attributes.geo.region_name',
      'attributes.geo.region.iso_code',
      'resource.attributes.geo.region.iso_code',
    ]);
    expect(SESSION_ATTRIBUTE_FIELDS.city).toEqual([
      'attributes.client.geo.city_name',
      'resource.attributes.client.geo.city_name',
      'attributes.geo.city_name',
      'resource.attributes.geo.city_name',
    ]);
  });
});

describe('browserSessionEvents', () => {
  const REPLAY_EVENTS = '(event_name IS NULL OR event_name != "elastic.replay.event")';

  it('leaves out the replay events, of which a recording has far more than its session has telemetry', () => {
    expect(browserSessionEvents('from', 'to')).toContain(REPLAY_EVENTS);
  });

  it('keeps the spans, which have no event name, and the replay start records', () => {
    const events = browserSessionEvents('from', 'to');

    // A bare `!=` would drop the events without a name, and a COALESCE couldn't be pushed down.
    expect(events).toContain('event_name IS NULL OR');
    expect(events).not.toContain('COALESCE');
    expect(events).not.toContain('elastic.replay.start');
  });

  it('is what the changed sessions and the summaries are read from', () => {
    expect(changedSessionsCountQuery(WINDOW, browserSessionEvents).query).toContain(REPLAY_EVENTS);
    expect(changedSessionIdsQuery(WINDOW, FULL_HASH_RANGE, browserSessionEvents).query).toContain(
      REPLAY_EVENTS
    );
    expect(sessionSummaryQuery(REBUILD, ['a']).query).toContain(REPLAY_EVENTS);
  });
});

describe('changedSessionsCountQuery', () => {
  it('counts the browser sessions with an event in the window', () => {
    const { query, params } = changedSessionsCountQuery(WINDOW, browserSessionEvents);

    expect(query).toMatch(/^SET unmapped_fields = "NULLIFY";/);
    expect(query).toContain('telemetry.sdk.language == "webjs"');
    expect(query).toContain('COUNT_DISTINCT(attributes.session.id)');
    expect(params).toEqual([
      { changed_from: WINDOW.changedFrom },
      { changed_to: WINDOW.changedTo },
    ]);
  });
});

describe('changedSessionIdsQuery', () => {
  it('lists the ids of the sessions with an event in the window, a row per hash bucket', () => {
    const { query, params } = changedSessionIdsQuery(WINDOW, FULL_HASH_RANGE, browserSessionEvents);

    expect(query).toContain('@timestamp >= ?changed_from AND @timestamp < ?changed_to');
    expect(query).toContain('STATS BY session_id = attributes.session.id');
    expect(query).toContain('EVAL session_hash = HASH("sha256", session_id)');
    // 4,096 buckets of ids stay under the row limit however many sessions changed.
    expect(query).toContain(
      'STATS session_ids = VALUES(session_id) BY bucket = SUBSTRING(session_hash, 1, 3)'
    );
    expect(query).toContain('LIMIT 10000');
    expect(query).not.toContain('?hash_from');
    expect(params).toEqual([
      { changed_from: WINDOW.changedFrom },
      { changed_to: WINDOW.changedTo },
    ]);
  });

  it('buckets the ids so that every bucket fits a response the cluster caps lower', () => {
    expect(bucketDigitsOf(10_000)).toBe(3);
    expect(bucketDigitsOf(4_096)).toBe(3);
    expect(bucketDigitsOf(4_095)).toBe(2);
    expect(bucketDigitsOf(255)).toBe(1);
    expect(bucketDigitsOf(15)).toBe(0);

    const { query } = changedSessionIdsQuery(WINDOW, FULL_HASH_RANGE, browserSessionEvents, 1_000);

    expect(query).toContain(
      'STATS session_ids = VALUES(session_id) BY bucket = SUBSTRING(session_hash, 1, 2)'
    );
    expect(query).toContain('LIMIT 1000');
  });

  it('puts every id in one row when even 16 buckets would not fit', () => {
    const { query } = changedSessionIdsQuery(WINDOW, FULL_HASH_RANGE, browserSessionEvents, 10);

    expect(query).toContain('STATS session_ids = VALUES(session_id)\n');
    expect(query).not.toContain('SUBSTRING');
  });

  it('keeps the sessions of a hash range only', () => {
    const { query, params } = changedSessionIdsQuery(
      WINDOW,
      { from: HASH_SPACE / 4, to: HASH_SPACE / 2 },
      browserSessionEvents
    );

    expect(query).toContain('WHERE session_hash >= ?hash_from AND session_hash < ?hash_to');
    expect(params).toEqual(
      expect.arrayContaining([{ hash_from: '40000000' }, { hash_to: '80000000' }])
    );
  });

  it('leaves out the bound of a range that starts or ends the hash space', () => {
    expect(
      changedSessionIdsQuery(WINDOW, { from: 0, to: HASH_SPACE / 2 }, browserSessionEvents).params
    ).toContainEqual({ hash_to: '80000000' });
    expect(
      changedSessionIdsQuery(WINDOW, { from: HASH_SPACE / 2, to: HASH_SPACE }, browserSessionEvents)
        .query
    ).not.toContain('?hash_to');
  });
});

describe('sessionSummaryQuery', () => {
  it('produces valid ES|QL with the visit and document load aggregations', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);
    expect(Parser.parse(query).errors).toEqual([]);
  });

  it('rebuilds the listed sessions from their earlier events, with the ids as literals', () => {
    const { query, params } = sessionSummaryQuery(REBUILD, ['a', 'b"c']);

    expect(query).toContain('@timestamp >= ?rebuild_from AND @timestamp < ?changed_to');
    expect(query).toContain('attributes.session.id IN ("a", "b\\"c")');
    expect(query).not.toContain('IN (FROM');
    expect(params).toEqual([
      { rebuild_from: REBUILD.rebuildFrom },
      { changed_to: REBUILD.changedTo },
    ]);
  });

  it('aggregates per session in one branch and per page view in another, then merges them per session', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain(
      'BY service = resource.attributes.service.name, session = attributes.session.id)'
    );
    // On the source fields, so that Lucene applies the filter.
    expect(query).toContain('(WHERE event_name IN ("browser.navigation")\n');
    expect(query).toContain(
      'BY service = resource.attributes.service.name, session = attributes.session.id, page_url = attributes.url.full, page_route = attributes.url.template)'
    );
    expect(query).toContain('start_time = MAX(start_time)');
    expect(query).toContain('event_count = MAX(event_count)');
    expect(query).toContain(
      `pages = TOP(first_view, ${SESSIONS_JOURNEY_URL_CANDIDATES}, "asc", page_ref) WHERE page_url IS NOT NULL`
    );
    expect(query).toContain('exit = LAST(page_ref, last_view) WHERE page_url IS NOT NULL');
    // A page's route and URL travel together, split by a tab
    expect(query).toContain(
      '| EVAL page_ref = CONCAT(COALESCE(TO_STRING(page_route), ""), "\\t", COALESCE(TO_STRING(page_url), ""))'
    );
    expect(query).toMatch(
      /BY service, session\n\| EVAL [^|]+\n\| EVAL [^|]+\n\| EVAL [^|]+\n\| DROP raw_\*, c_raw_\*\n\| LIMIT 10000$/
    );
  });

  it('keeps the latest visits, including repeats, in timestamp order apart from the distinct journey', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain(
      '(WHERE event_name IN ("browser.navigation") OR name == "documentLoad"'
    );
    expect(query).toContain(
      'visit_url = CONCAT(COALESCE(TO_STRING(attributes.url.template), ""), "\\t", COALESCE(TO_STRING(attributes.url.full), ""))'
    );
    expect(query).toContain(
      `visit_urls = TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc", visit_url) WHERE is_page_view`
    );
    expect(query).toContain(
      `visit_starts = TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc") WHERE is_page_view`
    );
    expect(query).toContain('visit_urls = LAST(visit_urls, visit_count)');
    expect(query).toContain('visit_starts = LAST(visit_starts, visit_count)');
    expect(query).toContain('visit_count = MAX(visit_count)');
  });

  it('counts a page load once, from its navigation log rather than also its documentLoad span', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain('is_page_view = event IN ("browser.navigation"),');
    expect(query).toContain('page_view_count = COUNT(*) WHERE is_page_view');
    expect(query).toContain('visit_count = COUNT(*) WHERE is_page_view');
    expect(query.slice(0, query.indexOf('STATS first_view'))).not.toContain('documentLoad');
  });

  it('keeps document starts and their URLs apart from full-page navigation times', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);
    const top = `TOP(@timestamp, ${SESSIONS_VISIT_CANDIDATES}, "desc"`;

    expect(query).toContain(
      `load_navigations = ${top}) WHERE is_page_view AND TO_STRING(attributes.browser.navigation.same_document) == "false"`
    );
    expect(query).toContain(`document_urls = ${top}, visit_url) WHERE span == "documentLoad"`);
    expect(query).toContain(`document_starts = ${top}) WHERE span == "documentLoad"`);
    for (const field of ['load_navigations', 'document_urls', 'document_starts']) {
      expect(query).toContain(`${field} = LAST(${field}, visit_count)`);
    }
  });

  it('excludes session replay and mobile-only streams, reading telemetry without replay_start filters', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain('-logs-rum.replay.otel-*');
    expect(query).toContain('-logs-android.otel-*');
    expect(query).toContain('-traces-android.otel-*');
    expect(query).toContain('-logs-ios.otel-*');
    expect(query).toContain('-logs-react_native.otel-*');
    expect(query).toContain('start_time = MIN(@timestamp)');
    expect(query).toContain('end_time = MAX(@timestamp)');
    expect(query).toContain('event_count = COUNT(*)');
    expect(query).not.toContain('is_replay_start');
    expect(query).not.toContain('replay_start_count');
  });

  it('narrows FROM when concrete source streams are provided', () => {
    const { query } = sessionSummaryQuery(
      REBUILD,
      ['a'],
      10_000,
      'logs-browser.otel-default, traces-browser.otel-default'
    );

    expect(query).toContain('FROM logs-browser.otel-default, traces-browser.otel-default\n');
    expect(Parser.parse(query).errors).toEqual([]);
  });

  it('takes the load time in a branch of its own, from the page loads that have a load event', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);
    const loadTimeBranch = query.indexOf('(WHERE event_name == "browser.navigation_timing"');

    // On the source field, so that Lucene applies the filter; load_event_end is checked after
    // TO_DOUBLE so a long/float mapping conflict across backing indices does not fail the query.
    expect(query).toContain('(WHERE event_name == "browser.navigation_timing"\n');
    expect(query.slice(0, loadTimeBranch)).not.toContain('load_time');
    expect(query.slice(loadTimeBranch)).toContain(
      'EVAL load_time = TO_DOUBLE(attributes.browser.navigation_timing.load_event_end)\n        | WHERE load_time IS NOT NULL'
    );
    expect(query).not.toContain('attributes.browser.navigation_timing.load_event_end IS NOT NULL');
    expect(query).toContain('load_time_p75 = PERCENTILE(load_time, 75)');
    expect(query).toContain('load_time_p75 = MAX(load_time_p75)');
    // A session without a timed page load has no row in that branch.
    expect(query).toContain('load_time_samples = COALESCE(load_time_samples, 0)');
  });

  it('counts the frustration signals per session', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain(
      'rage_click_count = COUNT(*) WHERE event == "elastic.frustration.rage_click"'
    );
    expect(query).toContain(
      'dead_click_count = COUNT(*) WHERE event == "elastic.frustration.dead_click"'
    );
    expect(query).toContain(
      'error_click_count = COUNT(*) WHERE event == "elastic.frustration.error_click"'
    );
    expect(query).toContain('frustration_count = COUNT(*) WHERE is_frustration');
    expect(query).toContain(
      'is_frustration = event IN ("elastic.frustration.rage_click", "elastic.frustration.dead_click", "elastic.frustration.error_click")'
    );
    expect(query).toContain('frustration_count = MAX(frustration_count)');
  });

  it('adds up the duration of the HTTP requests that report one, for the average latency', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain('http_request_duration_sum = SUM(duration) WHERE is_http_request');
    expect(query).toContain('http_timed_request_count = COUNT(duration) WHERE is_http_request');
    expect(query).toContain('http_request_duration_sum = MAX(http_request_duration_sum)');
    expect(query).toContain('http_timed_request_count = MAX(http_timed_request_count)');
  });

  it('keeps the sampling rate of the session, which its events without one read as 1', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain(
      'session_rate = CASE(TO_DOUBLE(attributes.session.sampling_rate) > 0 AND TO_DOUBLE(attributes.session.sampling_rate) <= 1, TO_DOUBLE(attributes.session.sampling_rate), 1.0)'
    );
    expect(query).toContain('sampling_rate = MIN(session_rate)');
    expect(query).toContain('sampling_rate = MAX(sampling_rate)');
  });

  it('keeps the latest load times and web vital samples of a session, whole, for its histograms', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain(
      'load_time_values = TOP(@timestamp, 50, "desc", load_time) WHERE load_time IS NOT NULL'
    );
    expect(query).toContain('lcp_values = TOP(@timestamp, 50, "desc", lcp) WHERE lcp IS NOT NULL');
    // MAX would keep only the highest sample.
    expect(query).toContain('load_time_values = TOP(load_time_values, 50, "asc")');
    expect(query).toContain('cls_values = TOP(cls_values, 50, "asc")');
  });

  it('counts the signals of each frustrated selector and URL in their own branches, and keeps the most signaled', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain(
      'STATS target_signals = COUNT(*)\n            BY service = resource.attributes.service.name, session = attributes.session.id, target = attributes.browser.css_selector'
    );
    expect(query).toContain(
      'STATS url_signals = COUNT(*)\n            BY service = resource.attributes.service.name, session = attributes.session.id, frustration_url = attributes.url.full'
    );
    expect(query).toContain(
      `frustration_targets = TOP(target_signals, ${SESSIONS_FRUSTRATION_VALUES}, "desc", target) WHERE target IS NOT NULL`
    );
    expect(query).toContain(
      `frustration_urls = TOP(url_signals, ${SESSIONS_FRUSTRATION_URL_CANDIDATES}, "desc", frustration_url) WHERE frustration_url IS NOT NULL`
    );
    // Unbounded per session, so not collected in the session branch.
    expect(query).not.toContain('VALUES(attributes.browser.css_selector)');
    expect(query).not.toContain('VALUES(attributes.url.full)');
  });

  it('reads every attribute field from its group’s latest event', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    Object.entries(SESSION_ATTRIBUTE_GROUPS).forEach(([group, attributes]) => {
      attributes
        .flatMap((attribute) => SESSION_ATTRIBUTE_FIELDS[attribute])
        .forEach((field) => {
          const raw = `raw_${field.replace(/\./g, '_')}`;
          expect(query).toContain(`TO_STRING(${field}) IS NOT NULL`);
          expect(query).toContain(`${raw} = LAST(TO_STRING(${field}), seen_${group})`);
          expect(query).toContain(`${raw} = MAX(${raw})`);
        });
    });
  });

  it('reads the mobile flag apart from the user agent, so an event with only the flag keeps the browser', () => {
    expect(SESSION_ATTRIBUTE_GROUPS.user_agent).not.toContain('mobile');
    expect(SESSION_ATTRIBUTE_GROUPS.mobile).toEqual(['mobile']);
  });

  it('cleans the attributes once per session, after the last stage', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);
    const lastStage = query.lastIndexOf('BY service, session');

    expect(query.slice(0, lastStage)).not.toContain('TRIM(');
    expect(query.slice(lastStage)).toContain(
      'c_raw_resource_attributes_browser_name = CASE(TRIM(TO_STRING(raw_resource_attributes_browser_name))'
    );
    expect(query.slice(lastStage)).toContain(
      `${attributeColumn('browser')} = COALESCE(c_raw_resource_attributes_browser_name,`
    );
  });

  it('shows a signed-in user by name before their id, which EDOT Browser always writes', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);
    const userEval = query.slice(query.indexOf(`${attributeColumn('user')} = COALESCE(`));

    expect(userEval.indexOf('raw_attributes_user_full_name')).toBeLessThan(
      userEval.indexOf('raw_attributes_user_id')
    );
  });

  it('rates each web vital from its own column, against the thresholds as floats store them', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);

    expect(query).toContain('lcp = CASE(vital == "lcp", vital_value, null)');
    expect(query).toContain('lcp_p75 = PERCENTILE(lcp, 75)');
    expect(query).toContain('lcp_samples = COUNT(lcp)');
    expect(query).toContain('cls_good = COUNT(*) WHERE cls <= 0.10000000149011612');
    expect(query).toContain('lcp_up_to_needs_improvement = COUNT(*) WHERE lcp <= 4000');
    expect(query).toContain('lcp_p75 = MAX(lcp_p75)');
    expect(query).toContain('lcp_samples = MAX(lcp_samples)');
  });

  it('aggregates the web vitals in a branch of their own, which reads only web vital events', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);
    const vitalsBranch = query.indexOf('(WHERE event_name == "browser.web_vital"');

    // On the source fields, so that Lucene applies the filter; web_vital.value is checked after
    // TO_DOUBLE so a long/float mapping conflict across backing indices does not fail the query.
    expect(query).toContain(
      '(WHERE event_name == "browser.web_vital" OR name == "browser.web_vital"\n'
    );
    expect(query.slice(0, vitalsBranch)).not.toContain('PERCENTILE(');
    expect(query.slice(0, vitalsBranch)).not.toContain('vital_value');
    expect(query.slice(vitalsBranch)).toContain(
      'EVAL vital = TO_LOWER(TO_STRING(attributes.browser.web_vital.name)), vital_value = TO_DOUBLE(attributes.browser.web_vital.value)\n        | WHERE vital_value IS NOT NULL'
    );
    expect(query).not.toContain('attributes.browser.web_vital.value IS NOT NULL');
  });

  it('counts no web vitals, rather than none known, for a session without any', () => {
    const { query } = sessionSummaryQuery(REBUILD, ['a']);
    const lastStage = query.lastIndexOf('BY service, session');

    expect(query.slice(lastStage)).toContain('lcp_samples = COALESCE(lcp_samples, 0)');
    expect(query.slice(lastStage)).toContain('lcp_good = COALESCE(lcp_good, 0)');
    expect(query.slice(lastStage)).toContain(
      'ttfb_up_to_needs_improvement = COALESCE(ttfb_up_to_needs_improvement, 0)'
    );
    expect(query.slice(lastStage)).not.toContain('lcp_p75 = COALESCE');
  });
});

describe('browserReplayStartQuery', () => {
  it('reads elastic.replay.start from logs-rum.replay.otel-* using a terms filter', () => {
    const { query, params, filter } = browserReplayStartQuery(
      REBUILD,
      ['S1', 's2'],
      [
        { service: 'shop', session: 'S1' },
        { service: 'shop', session: 's2' },
      ],
      500
    );

    expect(Parser.parse(query).errors).toEqual([]);
    expect(query).toContain('FROM logs-rum.replay.otel-*');
    expect(query).toContain('event_name == "elastic.replay.start"');
    expect(query).toContain('replay_start_count = COUNT(*)');
    expect(query).toContain('| LIMIT 500');
    expect(params).toEqual([
      { rebuild_from: REBUILD.rebuildFrom },
      { changed_to: REBUILD.changedTo },
    ]);
    expect(filter).toEqual({
      bool: {
        filter: [
          { terms: { 'attributes.session.id': ['S1', 's2'] } },
          { terms: { 'resource.attributes.service.name': ['shop'] } },
        ],
      },
    });
  });
});
