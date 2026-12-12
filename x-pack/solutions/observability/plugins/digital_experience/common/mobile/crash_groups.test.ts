/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CRASH_DELAY_MS,
  crashEventsInDiscoverRange,
  crashGroupLabelsQuery,
  sessionCrashEvents,
  withCrashFingerprint,
  withCrashGroup,
  withLatestCrash,
  withStoredCrashGroup,
} from './crash_groups';
import { LOCAL_INDICES, resolveIndices } from '../indices';

const SESSION = { serviceName: 'ride-ios', sessionId: 'abc-session' };

describe('crashEventsInDiscoverRange', () => {
  const { query, params } = crashEventsInDiscoverRange({
    serviceName: 'ride-ios',
    filters: {
      os: [{ value: 'iOS', exclude: false }],
      release: [{ value: '8.5.0', exclude: false }],
      osVersion: [{ value: 'iOS 17', exclude: false }],
      network: [{ value: 'wifi', exclude: true }],
    },
  }).toRequest();

  it('reads the crash events of the logs indices only', () => {
    expect(query).toContain('FROM logs-*.otel-* |');
    expect(query).not.toContain('traces-');
    expect(query).toContain('WHERE (event_name IN ("app.crash", "crash")) AND NOT COALESCE(');
  });

  it('leaves out the crashes sent late, as the session summaries do', () => {
    // A crash whose observed time is unset, e.g. an exporter's zero, is not late.
    expect(query).toContain(
      'AND NOT COALESCE(TO_DATETIME(observed_timestamp) + 24 hours < @timestamp AND TO_DATETIME(observed_timestamp) + 30 days >= @timestamp, FALSE)'
    );
  });

  it('keeps the crashes that happened in the range, by the earlier of their two times', () => {
    // An observed time is the crash's when it was sent at most as late as the range's crashes are
    // fetched; a crash sent later, or without one, is dated when it was sent.
    expect(query).toContain(
      'EVAL crash_time = LEAST(@timestamp, CASE(TO_DATETIME(observed_timestamp) + 24 hours >= @timestamp, TO_DATETIME(observed_timestamp), @timestamp))'
    );
    expect(query).toContain('AND crash_time >= ?_tstart');
    expect(params).toEqual([{ service_name: 'ride-ios' }]);
  });

  it("filters by the release and OS version that crashed: an iOS report's own, else the resource's", () => {
    expect(query).toContain(
      '| EVAL crash_release = CASE(`attributes.exception.stacktrace` LIKE "Incident Identifier:*", REPLACE(`attributes.exception.stacktrace`, "(?s)^(?:.*?\\\\nVersion: +(\\\\S+))?.*$", "$1"), NULL), crash_os_version = CASE(`attributes.exception.stacktrace` LIKE "Incident Identifier:*", REPLACE(`attributes.exception.stacktrace`, "(?s)^(?:.*?\\\\nOS Version: +[^0-9\\\\n]*([0-9][0-9.]*).*|.*)$", "$1"), NULL) | EVAL crash_release = COALESCE(CASE(crash_release != "", crash_release, NULL), CASE(`service.version` != "", `service.version`, NULL)), crash_os_version = COALESCE(CASE(crash_os_version != "", crash_os_version, NULL), CASE(`resource.attributes.os.version` != "", `resource.attributes.os.version`, NULL)) | WHERE crash_release IN ("8.5.0")'
    );
    expect(query).toContain('MV_FIRST(SPLIT(crash_os_version, "."))');
    expect(query).not.toContain('`service.version` IN');
  });

  it('filters by the other filters on the crash itself, before it is dated', () => {
    expect(query).toContain('WHERE `resource.attributes.os.name` IN ("iOS")');
    expect(query).toContain(
      'WHERE `attributes.network.connection.type` IS NULL OR NOT (`attributes.network.connection.type` IN ("wifi"))'
    );
    expect(query.indexOf('`resource.attributes.os.name` IN')).toBeLessThan(
      query.indexOf('EVAL crash_time')
    );
  });

  it('lets the timestamp filter reach a day past the range, for crashes sent on the next launch', () => {
    expect(CRASH_DELAY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it('reads the freezes when asked, dated when they were sent, as none is sent late', () => {
    const freezes = crashEventsInDiscoverRange(
      { serviceName: 'ride-ios', filters: { release: [{ value: '8.5.0', exclude: false }] } },
      'freezes'
    ).print('basic');

    expect(freezes).toContain('FROM logs-*.otel-* |');
    expect(freezes).toContain(
      '| WHERE TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang") | EVAL crash_time = @timestamp |'
    );
    expect(freezes).not.toContain('event_name IN');
    expect(freezes).not.toContain('observed_timestamp');
    // Filtered by release as the crashes are
    expect(freezes).toContain('WHERE crash_release IN ("8.5.0")');
  });
});

describe('sessionCrashEvents', () => {
  it("reads one session's crashes, its id in any case, without a release filter", () => {
    const { query, params } = sessionCrashEvents(SESSION, LOCAL_INDICES).toRequest();

    expect(query).toContain('FROM logs-*.otel-* |');
    expect(query).toContain(
      'WHERE `attributes.session.id` IN (?session_id, ?session_id_lower, ?session_id_upper)'
    );
    expect(query).toContain('| EVAL crash_time = ');
    expect(query).not.toContain('?release');
    expect(params).toEqual(
      expect.arrayContaining([{ session_id: 'abc-session' }, { session_id_upper: 'ABC-SESSION' }])
    );
  });

  it("reads one session's freezes when asked, dated when they were sent", () => {
    expect(sessionCrashEvents(SESSION, LOCAL_INDICES, 'freezes').print('basic')).toContain(
      '| WHERE TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang") | EVAL crash_time = @timestamp |'
    );
  });
});

describe('crash queries with remote clusters searched', () => {
  const remote = resolveIndices(['eu-west']);

  it("reads one session's crashes from the logs of the clusters it is given", () => {
    expect(sessionCrashEvents(SESSION, remote).toRequest().query).toContain(
      'FROM logs-*.otel-*, eu-west:logs-*.otel-*'
    );
  });

  it("reads the groups' messages from the logs of the clusters it is given", () => {
    const { query } = crashGroupLabelsQuery({
      indices: remote,
      serviceName: 'shop',
      groups: [{ fingerprint: 'abc', sessionId: 'abc-session', lastTime: 1_000 }],
    }).toRequest();

    expect(query).toContain('FROM logs-*.otel-*, eu-west:logs-*.otel-*');
  });
});

describe('withCrashFingerprint', () => {
  it('adds the fingerprint of each crash', () => {
    const { query } = withCrashFingerprint(sessionCrashEvents(SESSION, LOCAL_INDICES)).toRequest();

    expect(query).toContain(
      '| EVAL fingerprint = COALESCE(`attributes.elastic.error.grouping_key`'
    );
  });
});

describe('crash group detail', () => {
  const groupCrashes = () =>
    withCrashGroup(withCrashFingerprint(sessionCrashEvents(SESSION, LOCAL_INDICES)), 'abc');

  it("keeps the group's crashes, the fingerprint as a param", () => {
    const { query, params } = groupCrashes().toRequest();

    expect(query).toContain('| WHERE fingerprint == ?fingerprint');
    expect(params).toEqual(expect.arrayContaining([{ fingerprint: 'abc' }]));
  });

  it("keeps a stored group's crashes by their stored fingerprint, computing none", () => {
    const { query, params } = withStoredCrashGroup(
      sessionCrashEvents(SESSION, LOCAL_INDICES),
      'ingest-fingerprint'
    ).toRequest();

    expect(query).toContain('| WHERE `attributes.elastic.error.grouping_key` == ?fingerprint');
    expect(query).not.toContain('SHA256');
    expect(params).toEqual(expect.arrayContaining([{ fingerprint: 'ingest-fingerprint' }]));
  });

  it("reads the crash that happened last with its stack trace and session, and a freeze's duration, threshold and fatal", () => {
    expect(withLatestCrash(groupCrashes()).print('basic')).toContain(
      '| SORT crash_time DESC | LIMIT 1 | EVAL exception_type = `attributes.exception.type`, message = `attributes.exception.message`, stacktrace = `attributes.exception.stacktrace`, release = crash_release, os_version = crash_os_version, device_model = COALESCE(CASE(`resource.attributes.device.model.name` != "", `resource.attributes.device.model.name`, NULL), CASE(`resource.attributes.device.model.identifier` != "", `resource.attributes.device.model.identifier`, NULL)), session_id = CASE(`attributes.session.id` != "", `attributes.session.id`, NULL), duration_ms = TO_DOUBLE(`attributes.elastic.error.duration`), threshold = TO_DOUBLE(`attributes.elastic.error.threshold`), fatal = TO_BOOLEAN(`attributes.elastic.error.fatal`), reported_at = @timestamp | KEEP crash_time, reported_at, exception_type, message, stacktrace, release, os_version, device_model, session_id, duration_ms, threshold, fatal'
    );
  });
});
