/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../indices';
import { mobileSessionTimelineEvents, sessionEventsBefore } from './session_events';

describe('sessionEventsBefore', () => {
  const { query, params } = sessionEventsBefore({
    serviceName: 'ride-ios',
    sessionId: 'Df831c22-A367',
    before: '2021-01-18T12:30:00.000Z',
    limit: 20,
    indices: LOCAL_INDICES,
  }).toRequest();

  it('reads the logs and the traces of the session, by its id as sent or in either case', () => {
    expect(query).toContain('FROM traces-*.otel-*, logs-*.otel-*');
    expect(query).toContain(
      '`attributes.session.id` IN (?session_id, ?session_id_lower, ?session_id_upper)'
    );
    expect(params).toEqual([
      { service_name: 'ride-ios' },
      { session_id: 'Df831c22-A367' },
      { session_id_lower: 'df831c22-a367' },
      { session_id_upper: 'DF831C22-A367' },
      { before: '2021-01-18T12:30:00.000Z' },
    ]);
  });

  it('keeps the latest listed events before the time', () => {
    expect(query).toContain('| WHERE @timestamp < TO_DATETIME(?before)');
    expect(query).toContain('| WHERE event_kind IS NOT NULL |');
    expect(query).toContain('| SORT @timestamp DESC | LIMIT 20');
  });

  it('lists a span an SDK sent twice once, before the limit', () => {
    expect(query).toContain('FROM traces-*.otel-*, logs-*.otel-* METADATA _index, _id |');
    // A span id is only unique within a trace, and a document id within an index.
    expect(query).toContain(
      '(WHERE event_kind IN ("request", "screen") | EVAL document_key = CONCAT(_index, "/", _id) | INLINE STATS kept_key = MIN(document_key) BY trace_id, span_id, event_kind | WHERE trace_id IS NULL OR span_id IS NULL OR document_key == kept_key | SORT @timestamp DESC | LIMIT 20)'
    );
  });

  it('sorts and cuts the events that are no spans without grouping them', () => {
    expect(query).toContain(
      '| FORK (WHERE NOT (event_kind IN ("request", "screen")) | SORT @timestamp DESC | LIMIT 20)'
    );
    // Both branches' latest events, cut again to the limit.
    expect(query).toContain('LIMIT 20) | SORT @timestamp DESC | LIMIT 20 | EVAL');
  });

  it("computes each kind's timeline fields", () => {
    expect(query).toContain('http_method = TO_STRING(`attributes.http.request.method`)');
    expect(query).toContain('http_status_code = TO_LONG(`attributes.http.response.status_code`)');
    expect(query).toContain('name = COALESCE(CASE(event_kind == "request", http_method');
    expect(query).toContain('status_code = CASE(event_kind == "request", http_status_code, NULL)');
    expect(query).toContain('detail = CASE(event_kind == "request", `attributes.url.full`');
    expect(query).toContain(
      'duration_ms = CASE(event_kind == "request", duration / 1000000.0, NULL)'
    );
  });

  it('lists requests, screens, taps, handled errors and logs', () => {
    expect(query).toContain(
      'kind == "Client" AND TO_STRING(`attributes.http.request.method`) IS NOT NULL, "request"'
    );
    expect(query).toContain(
      '`scope.name` == "UIViewController" OR name == "elastic.app.screen.load", "screen"'
    );
    expect(query).toContain('event_name IN ("app.widget.click", "app.screen.click"), "tap"');
    expect(query).toContain('event_name == "exception", "error"');
    expect(query).toContain(
      'event_name IS NULL AND CASE(severity_number > 0, severity_number >= 13, TO_UPPER(severity_text) IN ("WARN", "WARN2", "WARN3", "WARN4", "WARNING", "ERR", "ERROR", "ERROR2", "ERROR3", "ERROR4", "SEVERE", "FAULT", "FATAL", "FATAL2", "FATAL3", "FATAL4", "CRITICAL")), "log"'
    );
  });

  it('reads the remote clusters too, which a crash of a remote session needs', () => {
    const { query: remoteQuery } = sessionEventsBefore({
      serviceName: 'ride-ios',
      sessionId: 'Df831c22-A367',
      before: '2021-01-18T12:30:00.000Z',
      limit: 20,
      indices: resolveIndices(['eu-west']),
    }).toRequest();

    expect(remoteQuery).toContain(
      'FROM traces-*.otel-*, eu-west:traces-*.otel-*, logs-*.otel-*, eu-west:logs-*.otel-*'
    );
  });
});

describe('mobileSessionTimelineEvents', () => {
  const { query, params } = mobileSessionTimelineEvents({
    serviceName: 'ride-ios',
    sessionId: 'Df831c22-A367',
    startTime: '2026-11-10T10:00:00.000Z',
    endTime: '2026-11-10T10:15:00.000Z',
    limit: 1000,
    indices: LOCAL_INDICES,
  }).toRequest();

  it('bounds @timestamp from startTime through endTime plus 24h for delayed iOS crash reports', () => {
    expect(query).toContain('@timestamp >= TO_DATETIME(?start_time)');
    expect(query).toContain('@timestamp <= TO_DATETIME(?end_time_with_delay)');
    expect(params).toEqual([
      { service_name: 'ride-ios' },
      { session_id: 'Df831c22-A367' },
      { session_id_lower: 'df831c22-a367' },
      { session_id_upper: 'DF831C22-A367' },
      { start_time: '2026-11-10T10:00:00.000Z' },
      { end_time_with_delay: '2026-11-11T10:15:00.000Z' },
    ]);
  });

  it('classifies crashes, freezes, requests, screens, taps, errors, and logs in chronological order', () => {
    expect(query).toContain('event_name IN ("app.crash", "crash"), "crash"');
    expect(query).toContain(
      '(TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang")), "freeze"'
    );
    expect(query).toContain('SORT event_time ASC | LIMIT 1001');
    expect(query).toContain('reported_at = CASE(event_kind == "crash" AND @timestamp > event_time');
  });

  it('deduplicates retried request and screen spans before applying limit', () => {
    expect(query).toContain(
      'INLINE STATS kept_key = MIN(document_key) BY trace_id, span_id, event_kind'
    );
  });

  it('marks a request failed as the Network tab and the summaries count it', () => {
    expect(query).toContain(
      'COALESCE(http_status_code >= 400 AND http_status_code < 600 OR `status.code` == "Error" AND (http_status_code IS NULL OR http_status_code == 0), FALSE)'
    );
  });

  it('keeps every crash, freeze and error when it cuts, then the earliest of the other events', () => {
    const issues = 'event_kind IN ("crash", "freeze", "error")';
    // Each group is a branch of its own, so the cap of one can't push another out.
    expect(query).toContain(`(WHERE ${issues} | SORT event_time ASC | LIMIT 1001)`);
    expect(query).toContain(
      `(WHERE NOT (${issues}) AND NOT (event_kind IN ("request", "screen")) | SORT event_time ASC | LIMIT 1001)`
    );
    // The issues come first, so the cap never cuts the crash a long session ends with.
    expect(query).toContain(
      `| EVAL issue_rank = CASE(${issues}, 0, 1) | SORT issue_rank ASC, event_time ASC | LIMIT 1001 | SORT event_time ASC | EVAL`
    );
  });
});
