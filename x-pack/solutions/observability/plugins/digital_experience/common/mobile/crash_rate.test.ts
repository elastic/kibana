/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobileDocuments } from './documents';
import {
  crashFreeShareOf,
  crashRateOf,
  crashedSessionsStat,
  crashedUsersStat,
  mobilePanelRangeQuery,
  withCrashRateSeries,
} from './crash_rate';

const START = Date.parse('2021-01-18T12:00:00.000Z');
const END = Date.parse('2021-01-18T13:00:00.000Z');

describe('crash rate queries', () => {
  it('counts case-normalized sessions across logs and traces without requiring session.start', () => {
    const query = withCrashRateSeries(
      mobilePanelRangeQuery({ serviceName: 'shop-mobile' }, START, END),
      {
        value: 300,
        unit: 's',
      }
    ).toRequest().query;

    expect(query).toContain('FROM traces-*.otel-*, logs-*.otel-*');
    expect(query).toContain(
      'sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL)))'
    );
    expect(query).not.toContain('session.start');
    expect(query).toContain('BY bucket = TBUCKET(300 seconds)');
    expect(query).toContain('SORT bucket ASC | LIMIT 10000');
  });

  it('counts only EDOT Android and iOS crash events sent on time, by non-empty lowercased session and installation IDs', () => {
    const query = mobileDocuments().pipe`STATS ${[
      crashedSessionsStat(),
      crashedUsersStat(),
    ]}`.toRequest().query;

    expect(query).toContain('event_name IN ("app.crash", "crash")');
    expect(query).toContain('NOT COALESCE(TO_DATETIME(observed_timestamp) + 24 hours < @timestamp');
    expect(query).toContain(
      'crashed_sessions = COUNT_DISTINCT(TO_LOWER(CASE(`attributes.session.id` != "", `attributes.session.id`, NULL))) WHERE (event_name IN ("app.crash", "crash"))'
    );
    expect(query).toContain(
      'crashed_users = COUNT_DISTINCT(CASE(`resource.attributes.app.installation.id` != "", `resource.attributes.app.installation.id`, NULL)) WHERE (event_name IN ("app.crash", "crash"))'
    );
    expect(query).not.toContain('elastic.error.kind');
  });

  it('leaves fatal React Native JavaScript errors out of the crashed sessions and users', () => {
    const query = mobileDocuments().pipe`STATS ${[
      crashedSessionsStat(),
      crashedUsersStat(),
    ]}`.toRequest().query;
    const notJavascript =
      'AND NOT COALESCE(`attributes.exception.type` LIKE "*JavascriptException" OR `attributes.elastic.exception.source` == "javascript", FALSE)';

    expect(query.split(notJavascript)).toHaveLength(3);
  });

  it('dates delayed iOS crashes at crash time and attributes them to the release in the report before filtering', () => {
    const { query, params } = mobilePanelRangeQuery(
      {
        serviceName: 'shop-mobile',
        filters: {
          os: [{ value: 'iOS', exclude: false }],
          release: [{ value: '8.4.0', exclude: false }],
        },
      },
      START,
      END
    ).toRequest();

    expect(query).not.toContain('FORK');
    expect(query).toContain(
      '| WHERE (`service.version` IN ("8.4.0")) OR (event_name IN ("app.crash", "crash")) | EVAL is_crash = COALESCE(event_name IN ("app.crash", "crash"), FALSE) | WHERE NOT COALESCE(is_crash AND TO_DATETIME(observed_timestamp) + 24 hours < @timestamp'
    );
    // The other filters before the attribution, on the documents' own fields.
    expect(query.indexOf('`resource.attributes.os.name` IN ("iOS")')).toBeLessThan(
      query.indexOf('| EVAL is_crash')
    );
    expect(query).toContain(
      '| EVAL @timestamp = CASE(is_crash, LEAST(@timestamp, CASE(TO_DATETIME(observed_timestamp) + 24 hours >= @timestamp, TO_DATETIME(observed_timestamp), @timestamp)), TO_DATETIME(@timestamp)) | WHERE @timestamp >= TO_DATETIME(?range_start) AND @timestamp < TO_DATETIME(?range_end)'
    );
    expect(query).toContain(
      '| EVAL crash_release = CASE(is_crash, CASE(`attributes.exception.stacktrace` LIKE "Incident Identifier:*"'
    );
    expect(query).toContain(
      '| EVAL `service.version` = CASE(crash_release != "", crash_release, TO_STRING(`service.version`)),'
    );
    expect(query).toMatch(
      /\| DROP is_crash, crash_release, crash_os_version \| WHERE `service\.version` IN \("8\.4\.0"\)$/
    );
    expect(params).toEqual([
      { service_name: 'shop-mobile' },
      { range_start: '2021-01-18T12:00:00.000Z' },
      { range_end: '2021-01-18T13:00:00.000Z' },
    ]);
  });

  it('leaves out an excluded release after the attribution, keeping every document before it', () => {
    const { query } = mobilePanelRangeQuery(
      { serviceName: 'shop-mobile', filters: { release: [{ value: '8.4.0', exclude: true }] } },
      START,
      END
    ).toRequest();

    expect(query.indexOf('`service.version` IN')).toBeGreaterThan(
      query.indexOf('| DROP is_crash, crash_release')
    );
    expect(query).toMatch(
      /\| DROP is_crash, crash_release, crash_os_version \| WHERE `service\.version` IS NULL OR NOT \(`service\.version` IN \("8\.4\.0"\)\)$/
    );
  });

  it('attributes iOS crash reports to the OS version in the report before the OS version filter', () => {
    const { query } = mobilePanelRangeQuery(
      { serviceName: 'shop-mobile', filters: { osVersion: [{ value: 'iOS 17', exclude: false }] } },
      START,
      END
    ).toRequest();

    expect(query).toContain(
      'crash_os_version = CASE(is_crash, CASE(`attributes.exception.stacktrace` LIKE "Incident Identifier:*"'
    );
    expect(query).toContain(
      '`resource.attributes.os.version` = CASE(crash_os_version != "", crash_os_version, `resource.attributes.os.version`)'
    );
    // Only after the attribution, so a crash sent from an updated OS counts on the one that crashed.
    const osVersionFilter = query.indexOf(
      'CONCAT(`resource.attributes.os.name`, " ", MV_FIRST(SPLIT(`resource.attributes.os.version`, ".")))'
    );
    expect(osVersionFilter).toBeGreaterThan(query.indexOf('| DROP is_crash'));
    expect(query).toMatch(/\) IN \("iOS 17"\)$/);
  });

  it('narrows to the included OS versions on the indexed fields first, but keeps every crash', () => {
    const { query } = mobilePanelRangeQuery(
      {
        serviceName: 'shop-mobile',
        filters: {
          osVersion: [
            { value: 'iOS 17', exclude: false },
            { value: 'iPadOS 18', exclude: false },
          ],
        },
      },
      START,
      END
    ).toRequest();

    expect(query).toContain(
      '| WHERE `resource.attributes.os.name` == "iOS" AND (`resource.attributes.os.version` == "17" OR `resource.attributes.os.version` LIKE "17.*") OR `resource.attributes.os.name` == "iPadOS" AND (`resource.attributes.os.version` == "18" OR `resource.attributes.os.version` LIKE "18.*") OR (event_name IN ("app.crash", "crash"))'
    );
    expect(query.indexOf('LIKE "17.*"')).toBeLessThan(query.indexOf('| EVAL is_crash'));
  });

  it.each([
    ['an excluded OS version', [{ value: 'iOS 17', exclude: true }]],
    ['an OS version without a numeric major', [{ value: 'iOS beta', exclude: false }]],
  ])("doesn't narrow on the indexed fields first for %s", (_, osVersion) => {
    const { query } = mobilePanelRangeQuery(
      { serviceName: 'shop-mobile', filters: { osVersion } },
      START,
      END
    ).toRequest();

    expect(query).not.toContain('`resource.attributes.os.version` LIKE');
    expect(query).not.toContain('OR (event_name IN');
  });

  it('filters crashes on the connection of the launch that sent them, as no crash records its own', () => {
    const { query } = mobilePanelRangeQuery(
      { serviceName: 'shop-mobile', filters: { network: [{ value: 'cell', exclude: false }] } },
      START,
      END
    ).toRequest();

    expect(query.indexOf('`attributes.network.connection.type` IN ("cell")')).toBeLessThan(
      query.indexOf('| EVAL is_crash')
    );
    expect(query).not.toContain('`attributes.network.connection.type` =');
  });

  it("counts an iOS report without a release on its resource's release for the rates", () => {
    const { query } = mobilePanelRangeQuery({ serviceName: 'shop-mobile' }, START, END).toRequest();

    expect(query).toContain(
      '| EVAL `service.version` = CASE(crash_release != "", crash_release, TO_STRING(`service.version`)),'
    );
    expect(query).not.toContain('crash_release IS NULL');
  });

  it('counts an iOS report without a release on no release for the release sightings', () => {
    const { query } = mobilePanelRangeQuery({ serviceName: 'shop-mobile' }, START, END, {
      releaseSightings: true,
    }).toRequest();

    expect(query).toContain(
      '| EVAL `service.version` = CASE(crash_release IS NULL, TO_STRING(`service.version`), CASE(crash_release != "", crash_release, NULL)),'
    );
    expect(query).not.toContain('COALESCE(CASE(crash_release != ""');
  });

  it('keeps whether each document is a release sighting: all but an iOS report without a release', () => {
    const { query } = mobilePanelRangeQuery({ serviceName: 'shop-mobile' }, START, END).toRequest();

    expect(query).toMatch(
      /, release_sighting = COALESCE\(crash_release != "", TRUE\) \| EVAL `service\.version` = /
    );
    expect(query).toMatch(/\| DROP is_crash, crash_release, crash_os_version$/);
  });

  it('keeps every release without a release filter', () => {
    const { query, params } = mobilePanelRangeQuery(
      { serviceName: 'shop-mobile' },
      START,
      END
    ).toRequest();

    expect(query).toMatch(/\| DROP is_crash, crash_release, crash_os_version$/);
    expect(query).not.toContain('`service.version` ==');
    expect(params).toEqual([
      { service_name: 'shop-mobile' },
      { range_start: '2021-01-18T12:00:00.000Z' },
      { range_end: '2021-01-18T13:00:00.000Z' },
    ]);
  });
});

describe('crashRateOf and crashFreeShareOf', () => {
  it('computes the crash rate and crash-free share from distinct totals and crashed counts', () => {
    expect(crashRateOf(200, 1)).toBeCloseTo(0.005);
    expect(crashFreeShareOf(200, 1)).toBeCloseTo(0.995);
    expect(crashRateOf(10, 0)).toBe(0);
    expect(crashFreeShareOf(10, 0)).toBe(1);
  });

  it('returns null when there are no sessions or installations, as when every ID is empty', () => {
    expect(crashRateOf(0, 0)).toBeNull();
    expect(crashRateOf(0, 1)).toBeNull();
    expect(crashFreeShareOf(0, 0)).toBeNull();
  });

  it('clamps COUNT_DISTINCT estimates into [0, 1] when crashed exceeds total', () => {
    expect(crashRateOf(3000, 3005)).toBe(1);
    expect(crashFreeShareOf(3000, 3005)).toBe(0);
    expect(crashRateOf(100, -1)).toBe(0);
    expect(crashFreeShareOf(100, -1)).toBe(1);
  });
});
