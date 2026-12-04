/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql } from '@elastic/esql';
import {
  CRASH_DELAY_MS,
  crashEvents,
  withCrashBreakdown,
  withCrashFingerprint,
  withCrashGroup,
  withCrashGroupHistory,
  withCrashGroupStats,
  withCrashTypes,
  withLatestCrash,
  withReleaseSightings,
  withStoredCrashGroup,
} from './crash_groups';

const START = Date.parse('2021-01-18T12:00:00.000Z');
const END = Date.parse('2021-01-18T13:00:00.000Z');

describe('crashEvents', () => {
  const { query, params } = crashEvents({
    serviceName: 'ride-ios',
    filters: {
      os: [{ value: 'iOS', exclude: false }],
      release: [{ value: '8.5.0', exclude: false }],
      osVersion: [{ value: 'iOS 17', exclude: true }],
    },
    start: START,
    end: END,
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

  it('keeps the crashes sent late when asked, dated when they happened, for a group history', () => {
    const withLate = crashEvents(
      { serviceName: 'ride-ios', start: START, end: END },
      { includeSentLate: true }
    ).print('basic');
    expect(withLate).toContain('WHERE event_name IN ("app.crash", "crash") | EVAL crash_time =');
    expect(withLate).not.toContain('NOT COALESCE(');
    // Within the age past which an observed time is unset, not the delay the counts allow.
    expect(withLate).toContain(
      'EVAL crash_time = LEAST(@timestamp, CASE(TO_DATETIME(observed_timestamp) + 30 days >= @timestamp, TO_DATETIME(observed_timestamp), @timestamp))'
    );
  });

  it('keeps the crashes that happened in the range, by the earlier of their two times', () => {
    // An observed time is the crash's when it was sent at most as late as the range's crashes are
    // fetched; a crash sent later, or without one, is dated when it was sent.
    expect(query).toContain(
      'EVAL crash_time = LEAST(@timestamp, CASE(TO_DATETIME(observed_timestamp) + 24 hours >= @timestamp, TO_DATETIME(observed_timestamp), @timestamp))'
    );
    expect(query).toContain(
      'WHERE crash_time >= TO_DATETIME(?crash_start) AND crash_time < TO_DATETIME(?crash_end)'
    );
    expect(params).toEqual([
      { service_name: 'ride-ios' },
      { crash_start: '2021-01-18T12:00:00.000Z' },
      { crash_end: '2021-01-18T13:00:00.000Z' },
    ]);
  });

  it("filters by the release that crashed, and reads the OS that crashed: an iOS report's own, else the resource's", () => {
    expect(query).toContain(
      '| EVAL crash_release = CASE(`attributes.exception.stacktrace` LIKE "Incident Identifier:*", REPLACE(`attributes.exception.stacktrace`, "(?s)^(?:.*?\\\\nVersion: +(\\\\S+))?.*$", "$1"), NULL), crash_os_version = CASE(`attributes.exception.stacktrace` LIKE "Incident Identifier:*", REPLACE(`attributes.exception.stacktrace`, "(?s)^(?:.*?\\\\nOS Version: +[^0-9\\\\n]*([0-9][0-9.]*).*|.*)$", "$1"), NULL) | EVAL crash_release = COALESCE(CASE(crash_release != "", crash_release, NULL), CASE(`service.version` != "", `service.version`, NULL)), crash_os_version = COALESCE(CASE(crash_os_version != "", crash_os_version, NULL), CASE(`resource.attributes.os.version` != "", `resource.attributes.os.version`, NULL)) |'
    );
    expect(query).toContain('| WHERE crash_release IN ("8.5.0")');
    expect(query).not.toContain('`service.version` IN');
    // The OS name is the resource's, which every crash carries.
    expect(query).toContain('| WHERE `resource.attributes.os.name` IN ("iOS")');
  });

  it('filters by the OS version that crashed, its name and major', () => {
    expect(query).toContain(
      '| WHERE CASE(crash_os_version IS NULL OR crash_os_version == "", NULL, CONCAT(`resource.attributes.os.name`, " ", MV_FIRST(SPLIT(crash_os_version, ".")))) IS NULL OR NOT (CASE('
    );
    expect(query).not.toContain('MV_FIRST(SPLIT(`resource.attributes.os.version`');
  });

  it('lets the timestamp filter reach a day past the range, for crashes sent on the next launch', () => {
    expect(CRASH_DELAY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it.each([false, true])(
    'reads the freezes when asked, dated when they were sent, as none is sent late (includeSentLate: %s)',
    (includeSentLate) => {
      const freezes = crashEvents(
        {
          serviceName: 'ride-ios',
          filters: { release: [{ value: '8.5.0', exclude: false }] },
          start: START,
          end: END,
        },
        { kind: 'freezes', includeSentLate }
      ).print('basic');

      expect(freezes).toContain('FROM logs-*.otel-* |');
      expect(freezes).toContain(
        '| WHERE TO_STRING(`attributes.elastic.error.kind`) IN ("anr", "hang") | EVAL crash_time = @timestamp |'
      );
      expect(freezes).not.toContain('event_name IN');
      expect(freezes).not.toContain('observed_timestamp');
      // Filtered by release as the crashes are
      expect(freezes).toContain('WHERE crash_release IN ("8.5.0")');
    }
  );
});

describe('withCrashFingerprint', () => {
  it('adds the fingerprint of each crash', () => {
    const { query } = withCrashFingerprint(
      crashEvents({ serviceName: 'ride-ios', start: START, end: END })
    ).toRequest();

    expect(query).toContain(
      '| EVAL fingerprint = COALESCE(`attributes.elastic.error.grouping_key`'
    );
  });
});

describe('withCrashGroupStats', () => {
  const query = withCrashGroupStats(
    withCrashFingerprint(crashEvents({ serviceName: 'ride-ios', start: START, end: END }))
  ).print('basic');

  it('counts each group by installations, events and sessions', () => {
    // An empty id is none, as the flyout reads an empty session.
    expect(query).toContain(
      'users = COUNT_DISTINCT(CASE(`resource.attributes.app.installation.id` != "", `resource.attributes.app.installation.id`, NULL))'
    );
    expect(query).toContain('events = COUNT(*)');
    expect(query).toContain(
      'sessions = COUNT_DISTINCT(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL))'
    );
  });

  it('reads the first and last crash, and the latest type and message, by crash time', () => {
    expect(query).toContain('first_seen = MIN(crash_time), last_seen = MAX(crash_time)');
    expect(query).toContain('message = LAST(`attributes.exception.message`, crash_time)');
    expect(query).toContain('first_release = FIRST(crash_release, crash_time)');
    expect(query).toContain('last_release = LAST(crash_release, crash_time)');
    expect(query).toContain('BY fingerprint');
    // Stored fingerprints, which can be of any type, so the group's type can't narrow its crashes.
    expect(query).toContain(
      'stored_fingerprints = COUNT(*) WHERE `attributes.elastic.error.grouping_key` IS NOT NULL'
    );
    // EDOT iOS reports, whose fingerprint changes with every build, so they are never marked new.
    expect(query).toContain(
      'ios_reports = COUNT(*) WHERE `attributes.exception.stacktrace` LIKE "Incident Identifier:*"'
    );
  });

  it('ranks by affected users, so a crash loop on one device does not lead', () => {
    expect(query).toContain('| SORT users DESC, events DESC | LIMIT 100');
  });

  it('reads the top frame of freeze groups only, from the frames they are grouped on', () => {
    const freezes = withCrashGroupStats(
      withCrashFingerprint(
        crashEvents({ serviceName: 'ride-ios', start: START, end: END }, { kind: 'freezes' })
      ),
      'freezes'
    ).print('basic');

    expect(query).not.toContain('top_frame');
    expect(freezes).toContain('top_frame = LAST(REPLACE(CASE(');
    expect(freezes).toContain('"(?s)^[ \\\\t]*(?:at |\\\\d+ )?([^\\\\n]*).*$", "$1"), crash_time)');
  });
});

describe('withCrashGroupHistory', () => {
  it('lists the releases and the first crash of the listed groups only', () => {
    const query = withCrashGroupHistory(
      withCrashFingerprint(crashEvents({ serviceName: 'ride-ios', start: START, end: END })),
      ['abc', 'd"e']
    ).print('basic');

    expect(query).toContain('| WHERE fingerprint IN ("abc", "d\\"e")');
    expect(query).toContain(
      // The crashes without a release too, which `VALUES` leaves out, and the lookback's iOS reports.
      '| STATS releases = VALUES(crash_release), unversioned = COUNT(*) WHERE crash_release IS NULL, ios_reports = COUNT(*) WHERE `attributes.exception.stacktrace` LIKE "Incident Identifier:*", first_seen = MIN(crash_time), first_release = FIRST(crash_release, crash_time) BY fingerprint | LIMIT 2'
    );
  });
});

describe('withCrashTypes', () => {
  const crashes = () => crashEvents({ serviceName: 'ride-ios', start: START, end: END });

  it('keeps the crashes of the types, and those with a stored fingerprint, of any type', () => {
    expect(withCrashTypes(crashes(), ['SIGSEGV', 'SIGABRT', 'SIGSEGV']).print('basic')).toContain(
      '| WHERE `attributes.elastic.error.grouping_key` IS NOT NULL OR (`attributes.exception.type` IN ("SIGSEGV", "SIGABRT"))'
    );
  });

  it('keeps the crashes without a type for a group without one, as the fingerprint reads them', () => {
    const query = withCrashTypes(crashes(), ['SIGSEGV', null]).print('basic');

    expect(query).toContain(
      'OR `attributes.exception.type` IS NULL OR `attributes.exception.type` == ""'
    );
    expect(withCrashTypes(crashes(), ['SIGSEGV']).print('basic')).not.toContain(
      '`attributes.exception.type` IS NULL'
    );
  });
});

describe('crash group detail', () => {
  const groupCrashes = () =>
    withCrashGroup(
      withCrashFingerprint(crashEvents({ serviceName: 'ride-ios', start: START, end: END })),
      'abc'
    );

  it("keeps the group's crashes, the fingerprint as a param", () => {
    const { query, params } = groupCrashes().toRequest();

    expect(query).toContain('| WHERE fingerprint == ?fingerprint');
    expect(params).toEqual(expect.arrayContaining([{ fingerprint: 'abc' }]));
  });

  it("keeps a stored group's crashes by their stored fingerprint, computing none", () => {
    const { query, params } = withStoredCrashGroup(
      crashEvents({ serviceName: 'ride-ios', start: START, end: END }),
      'ingest-fingerprint'
    ).toRequest();

    expect(query).toContain('| WHERE `attributes.elastic.error.grouping_key` == ?fingerprint');
    expect(query).not.toContain('SHA256');
    expect(params).toEqual(expect.arrayContaining([{ fingerprint: 'ingest-fingerprint' }]));
  });

  it("reads the crash that happened last with its stack trace and session, and a freeze's duration, threshold and fatal", () => {
    expect(withLatestCrash(groupCrashes()).print('basic')).toContain(
      '| SORT crash_time DESC | LIMIT 1 | EVAL exception_type = `attributes.exception.type`, message = `attributes.exception.message`, stacktrace = `attributes.exception.stacktrace`, release = crash_release, os_version = crash_os_version, device_model = COALESCE(CASE(`resource.attributes.device.model.name` != "", `resource.attributes.device.model.name`, NULL), CASE(`resource.attributes.device.model.identifier` != "", `resource.attributes.device.model.identifier`, NULL)), session_id = CASE(`attributes.session.id` != "", `attributes.session.id`, NULL), stored_fingerprint = `attributes.elastic.error.grouping_key`, duration_ms = TO_DOUBLE(`attributes.elastic.error.duration`), threshold = TO_DOUBLE(`attributes.elastic.error.threshold`), fatal = TO_BOOLEAN(`attributes.elastic.error.fatal`), reported_at = @timestamp | KEEP crash_time, reported_at, exception_type, message, stacktrace, release, os_version, device_model, session_id, stored_fingerprint, duration_ms, threshold, fatal'
    );
  });

  it('hashes only the latest crash for the fingerprint its type and frames compute, when asked', () => {
    const printed = withLatestCrash(groupCrashes(), { computedFingerprint: true }).print('basic');
    expect(printed).toContain(
      'reported_at = @timestamp | EVAL computed_fingerprint = SHA256(CONCAT(COALESCE(`attributes.exception.type`, ""), "|"'
    );
    // The frames too, as a `|` in them can make another type's crash hash the same.
    expect(printed).toContain(', computed_frames = CASE(');
    expect(printed).toMatch(/KEEP .*, fatal, computed_fingerprint, computed_frames$/);
  });

  it('counts the crashes per release, OS version and device model, with the total for "Other"', () => {
    // The total is counted before the top values are cut, so "Other" holds every crash they leave out.
    expect(withCrashBreakdown(groupCrashes(), 'releases').print('basic')).toContain(
      '| INLINE STATS total = COUNT(*) | STATS count = COUNT(*), total = MAX(total) BY value = crash_release | SORT count DESC, value | LIMIT 6'
    );
    expect(withCrashBreakdown(groupCrashes(), 'osVersions').print('basic')).toContain(
      'BY value = crash_os_version'
    );
    expect(withCrashBreakdown(groupCrashes(), 'deviceModels').print('basic')).toContain(
      'BY value = COALESCE(CASE(`resource.attributes.device.model.name` != "", `resource.attributes.device.model.name`, NULL), CASE(`resource.attributes.device.model.identifier` != "", `resource.attributes.device.model.identifier`, NULL))'
    );
  });
});

describe('withReleaseSightings', () => {
  const { query, params } = withReleaseSightings(esql.from('logs-*'), END).toRequest();

  it('keeps every document sent in the range, and the crashes sent after it that happened in it', () => {
    expect(params).toEqual([{ release_end: '2021-01-18T13:00:00.000Z' }]);
    // The lookback's branch filters on `@timestamp` alone, so it reaches the index.
    expect(query).toContain(
      '| EVAL release_end = TO_DATETIME(?release_end) | FORK (WHERE @timestamp < release_end | EVAL release_seen_at = @timestamp) (WHERE @timestamp >= release_end AND (event_name IN ("app.crash", "crash")) | EVAL crash_time = LEAST(@timestamp, CASE(TO_DATETIME(observed_timestamp) + 24 hours >= @timestamp, TO_DATETIME(observed_timestamp), @timestamp)) | WHERE crash_time < release_end |'
    );
  });

  it("reads a late iOS report's release from its report once, and other crashes' from their resource", () => {
    expect(query).toContain(
      '| EVAL crash_release = CASE(`attributes.exception.stacktrace` LIKE "Incident Identifier:*", REPLACE('
    );
    expect(query).toContain(
      '| EVAL `service.version` = CASE(crash_release IS NULL, `service.version`, CASE(crash_release != "", crash_release, NULL))'
    );
    expect(query.match(/LIKE "Incident Identifier:\*"/g)).toHaveLength(1);
  });

  it('dates a crash sent after the range when it happened', () => {
    expect(query).toContain('release_seen_at = crash_time)');
  });
});
