/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FULL_HASH_RANGE } from './hash_ranges';
import {
  MOBILE_SESSION_ATTRIBUTE_FIELDS,
  MOBILE_SESSION_ATTRIBUTE_GROUPS,
  cancelledRequestEval,
  mobileReplayStartQuery,
  mobileSessionEvents,
  mobileSessionRequestDurationQuery,
  mobileSessionSummaryQuery,
} from './mobile_summary_queries';
import { attributeColumn, changedSessionIdsQuery } from './summary_queries';

const WINDOW = { changedFrom: '2026-11-10T10:00:00.000Z', changedTo: '2026-11-10T10:01:00.000Z' };
const REBUILD = { changedTo: WINDOW.changedTo, rebuildFrom: '2026-11-09T10:00:00.000Z' };

// A crash with an unset observed time, e.g. an exporter's zero, is not late: it counts when sent.
const LATE_CRASH =
  'NOT COALESCE(event_name IN ("app.crash", "crash") AND TO_DATETIME(observed_timestamp) + 24 hours < @timestamp\n  AND TO_DATETIME(observed_timestamp) + 30 days >= @timestamp, false)';

describe('mobileSessionEvents', () => {
  it('reads the EDOT Android and EDOT iOS events by the Elastic distro on a mobile OS', () => {
    const events = mobileSessionEvents('changed_from', 'changed_to');

    expect(events).toContain(
      '`resource.attributes.telemetry.distro.name` == "elastic" AND (`resource.attributes.os.name` IN ("Android", "iOS", "iPadOS"))'
    );
    expect(events).not.toContain('telemetry.sdk.name');
    expect(events).not.toContain('telemetry.sdk.language == "java"');
    expect(events).toContain('@timestamp >= ?changed_from AND @timestamp < ?changed_to');
    expect(events).toContain('attributes.session.id IS NOT NULL');
  });

  it('leaves EDOT Browser out of the distro and OS match, as it is the Elastic distro too', () => {
    expect(mobileSessionEvents('changed_from', 'changed_to')).toContain(
      'AND COALESCE(`resource.attributes.telemetry.sdk.language`, "") != "webjs"'
    );
  });

  it('leaves out crashes sent more than the longest session after they happened', () => {
    expect(mobileSessionEvents('changed_from', 'changed_to')).toContain(LATE_CRASH);
  });

  it('excludes session replay event payloads while keeping replay start records', () => {
    const events = mobileSessionEvents('changed_from', 'changed_to');
    expect(events).toContain('(event_name IS NULL OR event_name != "elastic.replay.event")');
    expect(events).not.toContain('elastic.replay.start');
  });

  it('finds the changed sessions with the same filter', () => {
    const { query } = changedSessionIdsQuery(WINDOW, FULL_HASH_RANGE, mobileSessionEvents);

    expect(query).toContain('`resource.attributes.telemetry.distro.name` == "elastic"');
    expect(query).toContain(LATE_CRASH);
  });
});

describe('mobileSessionSummaryQuery', () => {
  const { query, params } = mobileSessionSummaryQuery(REBUILD, ['a', 'b"c']);

  it('rebuilds the sessions from their events since the rebuild start', () => {
    expect(query).toMatch(/^SET unmapped_fields = "NULLIFY";/);
    expect(query).toContain(
      'FROM traces-*.otel-*, -traces-browser.otel-*, logs-*.otel-*, -logs-rum.replay.otel-*, -logs-browser.otel-*\n'
    );
    expect(query).toContain('@timestamp >= ?rebuild_from AND @timestamp < ?changed_to');
    expect(query).toContain('attributes.session.id IN ("a", "A", "b\\"c", "B\\"C")');
    expect(query).toContain(
      'BY service = resource.attributes.service.name, session = TO_LOWER(attributes.session.id)'
    );
    expect(query).toContain('LIMIT 10000');
    expect(query).toContain('event_count = COUNT(@timestamp)');
    expect(query).not.toContain('is_replay_start');
    expect(query).not.toContain('replay_start_count');
    expect(params).toEqual([
      { rebuild_from: REBUILD.rebuildFrom },
      { changed_to: REBUILD.changedTo },
    ]);
  });

  it('times a crash when it happened, as the Crashes tab does', () => {
    expect(query).toContain(
      'EVAL event_time = CASE(is_crash, LEAST(@timestamp, CASE(TO_DATETIME(observed_timestamp) + 24 hours >= @timestamp, TO_DATETIME(observed_timestamp), @timestamp)), @timestamp)'
    );
    expect(query).toContain('start_time = MIN(event_time)');
    expect(query).toContain('end_time = MAX(event_time)');
  });

  it('ranks crashes below every other event for the attributes, as the next launch sends them', () => {
    expect(query).toContain('attribute_rank = CASE(is_crash, @timestamp - 100 years, @timestamp)');
    Object.keys(MOBILE_SESSION_ATTRIBUTE_GROUPS).forEach((group) =>
      expect(query).toMatch(new RegExp(`seen_${group} = CASE\\([^\\n]*, attribute_rank, null\\)`))
    );
    expect(query).not.toContain(', @timestamp, null)');
  });

  it('counts crashes, screen views, taps and HTTP requests', () => {
    expect(query).toContain('is_crash = event IN ("app.crash", "crash")');
    expect(query).toContain(
      'is_screen_view = COALESCE(scope.name == "UIViewController" OR name == "elastic.app.screen.load", false)'
    );
    expect(query).toContain('crash_count = COUNT(*) WHERE is_crash');
    expect(query).toContain('screen_view_count = COUNT(*) WHERE is_screen_view');
    expect(query).toContain('screen_names = VALUES(attributes.app.screen.name)');
    expect(query).toContain(
      'tap_count = COUNT(*) WHERE event IN ("app.widget.click", "app.screen.click")'
    );
    expect(query).toContain('foreground_lifecycle_count = COUNT(*) WHERE is_foreground_lifecycle');
    expect(query).toContain('background_lifecycle_count = COUNT(*) WHERE is_background_lifecycle');
    expect(query).toContain('http_request_count = COUNT_DISTINCT(span_id) WHERE is_http_request');
    expect(query).toContain(
      'http_failed_request_count = COUNT_DISTINCT(span_id) WHERE is_http_request'
    );
  });

  it('reads the foreground and background states of each SDK from its lifecycle events', () => {
    expect(query).toContain(
      'is_foreground_lifecycle = event == "device.app.lifecycle" AND COALESCE(TO_STRING(attributes.ios.app.state) IN ("active", "inactive", "foreground") OR TO_STRING(attributes.android.app.state) IN ("created", "foreground"), false)'
    );
    expect(query).toContain(
      'is_background_lifecycle = event == "device.app.lifecycle" AND COALESCE(TO_STRING(attributes.ios.app.state) IN ("background", "terminate") OR TO_STRING(attributes.android.app.state) IN ("background"), false)'
    );
  });

  it('counts the requests and failures as the Network tab classifies them', () => {
    // The status 0 is no response: an outcome only with an error span status, as on the Network tab.
    expect(query).toContain(
      'http_request_count = COUNT_DISTINCT(span_id) WHERE is_http_request AND ((TO_LONG(http.response.status_code) IS NOT NULL AND TO_LONG(http.response.status_code) != 0) OR no_response)'
    );
    // A 4xx or 5xx, or an error span without a status; a 200 that errored reading its body is not.
    expect(query).toContain(
      'http_failed_request_count = COUNT_DISTINCT(span_id) WHERE is_http_request AND ((TO_LONG(http.response.status_code) >= 400 AND TO_LONG(http.response.status_code) < 600) OR (no_response AND (TO_LONG(http.response.status_code) IS NULL OR TO_LONG(http.response.status_code) == 0)))'
    );
  });

  it('leaves the request durations to the request duration query', () => {
    expect(query).not.toContain('http_duration_ms');
    expect(query).not.toContain('http_request_duration');
  });

  describe('cancelled requests', () => {
    it('has no error.type clause while no marker is agreed', () => {
      expect(cancelledRequestEval()).toBe('');
      expect(query).not.toContain('attributes.error.type');
    });

    it('leaves the spans carrying a marker out of the requests and failures', () => {
      expect(cancelledRequestEval(['X'])).toBe(
        '\n| EVAL is_http_request = is_http_request AND NOT COALESCE(attributes.error.type IN ("X"), false)'
      );
    });

    it('redefines is_http_request before the counts read it', () => {
      jest.isolateModules(() => {
        jest.doMock('../../../common/mobile/network', () => ({
          ...jest.requireActual('../../../common/mobile/network'),
          HTTP_CANCELLED_ERROR_TYPES: ['X'],
        }));
        const marked: typeof import('./mobile_summary_queries') = jest.requireActual(
          './mobile_summary_queries'
        );
        const { query: withMarker } = marked.mobileSessionSummaryQuery(REBUILD, ['a']);
        const shadow = withMarker.indexOf('EVAL is_http_request = is_http_request AND NOT');
        expect(shadow).toBeGreaterThan(withMarker.indexOf('is_http_request = COALESCE('));
        expect(shadow).toBeLessThan(withMarker.indexOf('| STATS'));

        const { query: durations } = marked.mobileSessionRequestDurationQuery(
          REBUILD,
          ['a'],
          [{ service: 'shop', session: 'a' }]
        );
        const durationShadow = durations.indexOf('EVAL is_http_request = is_http_request AND NOT');
        expect(durationShadow).toBeGreaterThan(durations.indexOf('is_http_request = COALESCE('));
        expect(durationShadow).toBeLessThan(durations.indexOf('| WHERE is_http_request'));
      });
    });
  });

  it('filters a session id as sent and lowercased, and groups by the lowercased id', () => {
    const { query: mixed } = mobileSessionSummaryQuery(REBUILD, ['ABC-1']);

    expect(mixed).toContain('attributes.session.id IN ("ABC-1", "abc-1")');
    expect(mixed).toContain('session = TO_LOWER(attributes.session.id)');
  });

  it('counts exceptions, native crashes, freezes, hang durations and app starts', () => {
    expect(query).toContain('exception_count = COUNT(attributes.exception.type)');
    expect(query).toContain('native_crash_count = COUNT(*) WHERE is_native_crash');
    expect(query).toContain(
      'is_native_crash = is_crash AND NOT COALESCE(attributes.exception.type LIKE "*JavascriptException" OR attributes.elastic.exception.source == "javascript", false)'
    );
    expect(query).toContain('error_kind = TO_STRING(attributes.elastic.error.kind)');
    expect(query).toContain('is_anr = data_stream.type == "logs" AND error_kind == "anr"');
    expect(query).toContain('is_hang = data_stream.type == "logs" AND error_kind == "hang"');
    expect(query).toContain('anr_count = COUNT(*) WHERE is_anr');
    expect(query).toContain('hang_count = COUNT(*) WHERE is_hang');
    expect(query).toContain(
      'is_perceived_anr = is_anr AND COALESCE(TO_BOOLEAN(attributes.elastic.error.user_perceived), true)'
    );
    expect(query).toContain(
      'hang_bin_under_1s = COUNT(*) WHERE is_hang AND hang_duration_ms >= 0 AND hang_duration_ms < 1000'
    );
    expect(query).toContain(
      'hang_bin_1s_to_2s = COUNT(*) WHERE is_hang AND hang_duration_ms >= 1000 AND hang_duration_ms < 2000'
    );
    expect(query).toContain(
      'hang_bin_5s_and_over = COUNT(*) WHERE is_hang AND hang_duration_ms >= 5000'
    );
    expect(query).toContain('hang_thresholds_ms = VALUES(hang_threshold_ms) WHERE is_hang');
    expect(query).toContain('start_cold_sum_ms = SUM(start_cold_ms)');
    expect(query).toContain('start_warm_count = COUNT(start_warm_ms)');
    expect(query).toContain('TO_DOUBLE(attributes.elastic.app.start.duration) <= 60000');
  });

  it('reads every attribute of the groups, and drops the raw columns', () => {
    Object.keys(MOBILE_SESSION_ATTRIBUTE_FIELDS).forEach((attribute) =>
      expect(query).toContain(`${attributeColumn(attribute)} = `)
    );
    expect(Object.values(MOBILE_SESSION_ATTRIBUTE_GROUPS).flat().sort()).toEqual(
      Object.keys(MOBILE_SESSION_ATTRIBUTE_FIELDS).sort()
    );
    expect(query).toContain('resource.attributes.device.model.identifier');
    expect(query).not.toContain('device.model.name');
    expect(query).toContain(
      'c_raw_resource_attributes_app_build_id = CASE(TRIM(TO_STRING(raw_resource_attributes_app_build_id))'
    );
    expect(query).toContain('| DROP raw_*, c_raw_*');
  });

  it('reads the build id from service.build when EDOT iOS uses its legacy names', () => {
    expect(query).toMatch(
      /attribute_app_build_id = COALESCE\(c_raw_resource_attributes_app_build_id, c_raw_resource_attributes_service_build\)/
    );
  });

  it('reads the release and OS version of an EDOT iOS report from the report, before ranking', () => {
    expect(query).toMatch(
      /\| EVAL resource\.attributes\.service\.version = COALESCE\(CASE\([^\n]*Incident Identifier:[^\n]*, resource\.attributes\.service\.version\),/
    );
    expect(query).toMatch(
      /resource\.attributes\.os\.version = COALESCE\(CASE\([^\n]*OS Version:[^\n]*, resource\.attributes\.os\.version\)\n\| EVAL event = /
    );
  });

  it('does not read the SDK name, which is the upstream one', () => {
    expect(query).not.toContain('sdk_name');
    expect(query).not.toContain('telemetry.sdk.name');
  });

  it('caps the rows at a lower cluster limit', () => {
    expect(mobileSessionSummaryQuery(REBUILD, ['a'], 1_000).query).toContain('LIMIT 1000');
  });
});

describe('mobileSessionRequestDurationQuery', () => {
  const keys = [
    { service: 'shop', session: 'abc-1' },
    { service: 'cart', session: 'abc-1' },
  ];
  const { query, params, filter } = mobileSessionRequestDurationQuery(
    REBUILD,
    ['ABC-1'],
    keys,
    500
  );

  it('reads the timed client spans from the traces', () => {
    expect(query).toContain('FROM traces-*.otel-*, -traces-browser.otel-*\n');
    expect(query).toContain('AND kind == "Client"\n');
    expect(query).toContain('AND TO_DOUBLE(duration) >= 0 AND span_id IS NOT NULL');
    expect(query).toContain('| WHERE is_http_request');
    expect(params).toEqual([
      { rebuild_from: REBUILD.rebuildFrom },
      { changed_to: REBUILD.changedTo },
    ]);
  });

  it('filters the sessions, as sent and lowercased, and their services outside the statement', () => {
    expect(filter).toEqual({
      bool: {
        filter: [
          { terms: { 'attributes.session.id': ['ABC-1', 'abc-1'] } },
          { terms: { 'resource.attributes.service.name': ['shop', 'cart'] } },
        ],
      },
    });
    expect(query).not.toContain('abc-1');
    expect(query).not.toContain('ABC-1');
    expect(query).not.toContain('"shop"');
  });

  it('keeps the statement the same size however many sessions it reads', () => {
    const ids = Array.from({ length: 5000 }, (_, index) => `session-${index}`);
    const { query: large } = mobileSessionRequestDurationQuery(
      REBUILD,
      ids,
      ids.map((session) => ({ service: 'shop', session })),
      500
    );
    expect(large).toBe(query);
  });

  it('takes each request once, by trace and span id, before summing per session', () => {
    const perRequest = query.indexOf('STATS http_duration_ms = MAX(TO_DOUBLE(duration) / 1000000)');
    const perSession = query.indexOf('STATS http_request_duration_sum_ms = SUM(http_duration_ms)');
    expect(perRequest).toBeGreaterThan(-1);
    expect(query).toContain('trace = trace_id, span = span_id');
    expect(perSession).toBeGreaterThan(perRequest);
    expect(query).toContain('http_request_duration_count = COUNT(*)');
    expect(query).toContain('BY service, session');
    expect(query).toContain('session = TO_LOWER(attributes.session.id)');
  });

  it('returns at most one row per session, within the row limit', () => {
    expect(query).toMatch(/\| LIMIT 500$/);
  });
});

describe('mobileReplayStartQuery', () => {
  it('reads elastic.replay.start from logs-rum.replay.otel-* for the matched mobile sessions', () => {
    const { query, params, filter } = mobileReplayStartQuery(
      REBUILD,
      ['ABC-1'],
      [{ service: 'shop', session: 'abc-1' }],
      500
    );

    expect(query).toContain('FROM logs-rum.replay.otel-*');
    expect(query).toContain('event_name == "elastic.replay.start"');
    expect(query).toContain('session = TO_LOWER(attributes.session.id)');
    expect(query).toContain('| LIMIT 500');
    expect(params).toEqual([
      { rebuild_from: REBUILD.rebuildFrom },
      { changed_to: REBUILD.changedTo },
    ]);
    expect(filter).toEqual({
      bool: {
        filter: [
          { terms: { 'attributes.session.id': ['ABC-1', 'abc-1'] } },
          { terms: { 'resource.attributes.service.name': ['shop'] } },
        ],
      },
    });
  });
});
