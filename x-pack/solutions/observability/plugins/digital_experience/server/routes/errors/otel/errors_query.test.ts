/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import { LOCAL_INDICES } from '../../../../common/indices';
import { errorsGroupsFilter, jsErrorGroupsQuery, jsErrorImpactQuery } from './errors_query';

const PARAMS = { serviceName: 'shop', start: 1000, end: 2000 };

const RANGE = {
  indices: LOCAL_INDICES,
  start: Date.UTC(2021, 0, 18, 12),
  end: Date.UTC(2021, 0, 18, 13),
};

const queryOf = (filters = {}) => jsErrorGroupsQuery(filters, RANGE).toRequest().query;

describe('jsErrorGroupsQuery', () => {
  it('groups the exception events of the local OTel logs by fingerprint, most frequent first', () => {
    const query = queryOf();

    expect(query).toContain('FROM logs-*.otel-*');
    expect(query).toContain('WHERE event_name == "exception"');
    expect(query).toContain('BY fingerprint');
    expect(query).toContain('SORT events DESC, last_seen DESC, fingerprint');
    // One more than the tab lists, to tell that less frequent groups were left out.
    expect(query).toContain('LIMIT 101');
    expect(query).not.toMatch(/first_seen|total_sessions|app_version/);
  });

  it('uses only nonempty v1 fingerprints and skips stack and message normalization for them', () => {
    const query = queryOf();

    expect(query).toContain(
      'stored_fingerprint = CASE(TO_STRING(`attributes.browser.error.fingerprint_version`) == "1" AND TO_STRING(`attributes.browser.error.fingerprint`) != "", TO_STRING(`attributes.browser.error.fingerprint`), NULL)'
    );
    expect(query).toContain(
      'stack_body = REPLACE(CASE(stored_fingerprint IS NULL, `exception.stacktrace`, NULL),'
    );
    expect(query).toContain(
      'REPLACE(CASE(stored_fingerprint IS NULL AND COALESCE(stack_body, "") == "", `exception.message`, NULL),'
    );
  });

  it('keeps stored groups distinct while reading fallback frames once per outline', () => {
    const query = queryOf();

    expect(
      query.match(/REPLACE\(CASE\(stored_fingerprint IS NULL, `exception\.stacktrace`/g)
    ).toHaveLength(1);
    expect(query).toContain(
      'BY `exception.type`, stored_fingerprint, stack_body, no_frames_message'
    );
    expect(query).toContain('EVAL stack_outline = REPLACE(stack_body,');
    expect(query).toContain(
      'BY `exception.type`, stored_fingerprint, stack_outline, no_frames_message'
    );
    expect(query).toContain('EVAL stack_frames = CASE(REPLACE(REPLACE(');
    expect(query).not.toMatch(/REPLACE\(stack_body, "\(\?m\)/);
  });

  it('merges stored groups with matching type and frame or message fingerprints', () => {
    expect(queryOf()).toContain(
      'EVAL fingerprint = COALESCE(stored_fingerprint, SHA256(CONCAT(COALESCE(`exception.type`, ""), "|", CASE(stack_frames != "", stack_frames, COALESCE(no_frames_message, "")))))'
    );
  });

  it('gives each group its latest error as its example, and never groups on the message', () => {
    const query = queryOf();

    expect(query).toContain('`exception.stacktrace` = LAST(`exception.stacktrace`, @timestamp)');
    expect(query).toContain('type = LAST(`exception.type`, last_seen)');
    expect(query).toContain('message = LAST(`exception.message`, last_seen)');
    expect(query).toContain('stacktrace = LAST(`exception.stacktrace`, last_seen)');
    expect(query).toMatch(/BY fingerprint \| SORT/);
  });

  it('buckets both date and date_nanos timestamps in epoch milliseconds', () => {
    expect(queryOf()).toContain(
      `bucket = TO_INTEGER(LEAST(23::LONG, GREATEST(0::LONG, (TO_LONG(TO_DATETIME(@timestamp)) - ${RANGE.start}) * 24 / 3600000)))`
    );
  });

  it('counts the errors per bucket of the range per group, scaled by session sampling rate, without the bucket in a key', () => {
    const query = queryOf();
    expect(query).toContain('session_weight = CASE(');
    expect(query).toContain('events = SUM(session_weight)');
    expect(query).toContain('bucket_0 = SUM(session_weight) WHERE bucket == 0');
    expect(query).toContain('bucket_23 = SUM(session_weight) WHERE bucket == 23');
    expect(query).toContain('bucket_23 = SUM(bucket_23)');
    expect(query).not.toMatch(/BY [^|]*bucket\b/);
    expect(Parser.parse(query).errors).toEqual([]);
  });

  it('reads an attribute an index does not map as missing', () => {
    expect(queryOf()).toMatch(/^SET unmapped_fields = "nullify";/);
  });

  it('narrows the errors to the selected filters, the page included', () => {
    const query = queryOf({
      browser: [{ value: 'Chrome', exclude: false }],
      pageUrl: [{ value: '/checkout', exclude: false }],
    });

    expect(query).toContain('EVAL filter_browser = COALESCE(');
    expect(query).toContain('filter_browser IN ("Chrome")');
    expect(query).toContain('filter_page_url IN ("/checkout")');
  });

  it('does not narrow the errors by the URL text, as an error carries no URL', () => {
    const query = queryOf({ pageContains: [{ value: 'checkout', exclude: false }] });

    expect(query).not.toContain('checkout');
  });

  it('is unchanged without a selection', () => {
    expect(queryOf()).not.toContain('filter_');
  });
});

describe('jsErrorImpactQuery', () => {
  const { query } = jsErrorImpactQuery(
    { pageUrl: [{ value: '/checkout', exclude: false }] },
    RANGE
  ).toRequest();

  it('uses the same filters and fingerprints for errors in both periods before limiting groups', () => {
    expect(query).toContain('filter_page_url IN ("/checkout")');
    expect(query).toContain('fingerprint = COALESCE(stored_fingerprint, SHA256(');
    expect(query).toContain(`is_current = TO_DATETIME(@timestamp) >= TO_DATETIME(${RANGE.start})`);
    expect(query).toContain('previous_count = SUM(CASE(NOT is_current, session_weight, 0.0))');
    expect(query).toContain('first_seen = MIN(@timestamp) WHERE is_current');
    expect(query).toContain('message = LAST(`exception.message`, @timestamp) WHERE is_current');
    expect(query).toContain('sessions = SUM(sessions / session_rate)');
    expect(query).toContain(
      'BY fingerprint | WHERE events > 0 | SORT events DESC, last_seen DESC, fingerprint | LIMIT 101'
    );
    expect(query).toContain(
      'STATS BY fingerprint, is_current | STATS groups = COUNT(*) BY is_current'
    );
    expect(Parser.parse(query).errors).toEqual([]);
  });

  it('fingerprints only exceptions and collapses repeated stacks only for the group totals', () => {
    const [beforeFork, branches] = query.split(' | FORK ');
    expect(beforeFork).not.toMatch(/stack_body|SHA256/);
    expect(
      branches.match(/WHERE event_name == "exception" \| EVAL stored_fingerprint/g)
    ).toHaveLength(2);
    expect(branches).toContain(
      'STATS BY `exception.type`, stored_fingerprint, stack_body, no_frames_message, is_current | EVAL stack_outline = REPLACE(stack_body,'
    );
    expect(branches.indexOf('COUNT_DISTINCT(session_id)')).toBeLessThan(
      branches.indexOf('STATS BY `exception.type`')
    );
  });

  it('counts distinct observed sessions across navigation and errors, extrapolated per sampling rate, bucketing only current errors', () => {
    expect(query).toContain(
      'event_name IN ("exception", "browser.navigation", "browser.navigation_timing")'
    );
    expect(query).toContain('TRIM(TO_STRING(attributes.session.id)) IN ("", "null")');
    expect(query).toContain('session_rate = CASE(');
    expect(query).toContain('session_weight = 1.0 / session_rate');
    expect(query).toContain('sessions = COUNT_DISTINCT(session_id) WHERE is_current');
    expect(query).toContain('total_sessions = COUNT_DISTINCT(session_id),');
    expect(query).toContain(
      'sessions = COUNT_DISTINCT(session_id) WHERE event_name == "exception"'
    );
    expect(query).toContain('total_sessions = SUM(total_sessions / session_rate)');
    expect(query).not.toContain('VALUES(');
    expect(query).toContain('bucket = CASE(is_current AND event_name == "exception"');
    expect(query).toContain(
      'nav_views = SUM(CASE(event_name == "browser.navigation", session_weight, 0.0))'
    );
    expect(query).toContain(
      'load_views = SUM(CASE(event_name == "browser.navigation_timing", session_weight, 0.0))'
    );
  });

  it('dates each version across both periods and reserves room for five markers and a baseline', () => {
    expect(query).toContain(
      'app_version = COALESCE(CASE(TRIM(TO_STRING(resource.attributes.service.version))'
    );
    expect(query).toContain('TRIM(TO_STRING(attributes.service.version))');
    expect(query).toContain(
      `WHERE app_version IS NOT NULL | STATS first_seen = MIN(@timestamp) BY app_version | EVAL is_current = TO_DATETIME(first_seen) >= TO_DATETIME(${RANGE.start})`
    );
    expect(query).toContain('SORT first_seen DESC, app_version | LIMIT 6)');
    expect(query).toMatch(/LIMIT 111$/);
  });
});

describe('errorsGroupsFilter', () => {
  it('keeps the browser documents of the application in the range, whatever the environment', () => {
    const filter = errorsGroupsFilter(PARAMS).bool?.filter;

    expect(filter).toContainEqual({ term: { 'telemetry.sdk.language': 'webjs' } });
    expect(filter).toContainEqual({ term: { 'service.name': 'shop' } });
    expect(filter).toContainEqual({ match_all: {} });
  });

  it('keeps the documents of the selected environment', () => {
    const request = errorsGroupsFilter({ ...PARAMS, environment: 'production' });

    expect(JSON.stringify(request)).toContain('production');
  });

  it('keeps the documents the KQL query matches', () => {
    const kuery = { match: { 'browser.name': 'Chrome' } };
    const filter = errorsGroupsFilter({ ...PARAMS, kuery }).bool?.filter;

    expect(filter).toContainEqual(kuery);
  });
});
