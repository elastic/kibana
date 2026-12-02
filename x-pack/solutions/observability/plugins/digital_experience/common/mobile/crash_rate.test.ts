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
    expect(query).toContain('sessions = COUNT_DISTINCT(TO_LOWER(`attributes.session.id`))');
    expect(query).not.toContain('session.start');
    expect(query).toContain('BY bucket = TBUCKET("300 seconds")');
    expect(query).toContain('SORT bucket ASC | LIMIT 10000');
  });

  it('counts only EDOT Android and iOS crash events sent on time, with lowercased session IDs', () => {
    const query = mobileDocuments().pipe`STATS ${[
      crashedSessionsStat(),
      crashedUsersStat(),
    ]}`.toRequest().query;

    expect(query).toContain('event_name IN ("app.crash", "crash")');
    expect(query).toContain('NOT COALESCE(TO_DATETIME(observed_timestamp) + 24 hours < @timestamp');
    expect(query).toContain(
      'crashed_sessions = COUNT_DISTINCT(TO_LOWER(`attributes.session.id`)) WHERE (event_name IN ("app.crash", "crash"))'
    );
    expect(query).toContain(
      'crashed_users = COUNT_DISTINCT(`resource.attributes.app.installation.id`) WHERE (event_name IN ("app.crash", "crash"))'
    );
    expect(query).not.toContain('elastic.error.kind');
  });

  it('dates delayed iOS crashes at crash time and attributes them to the release in the report before filtering', () => {
    const { query, params } = mobilePanelRangeQuery(
      { serviceName: 'shop-mobile', osName: 'iOS', release: '8.4.0' },
      START,
      END
    ).toRequest();

    expect(query).toContain('FORK (WHERE @timestamp < TO_DATETIME(?range_end)');
    expect(query).toContain('`service.version` == ?release');
    expect(query).toContain(
      'EVAL @timestamp = LEAST(@timestamp, CASE(TO_DATETIME(observed_timestamp) + 24 hours >= @timestamp, TO_DATETIME(observed_timestamp), @timestamp))'
    );
    expect(query).toContain(
      'WHERE @timestamp >= TO_DATETIME(?crash_start) AND @timestamp < TO_DATETIME(?crash_end)'
    );
    expect(query).toContain('LIKE "Incident Identifier:*"');
    expect(query).toContain('| WHERE `service.version` == ?crash_release)');
    expect(params).toEqual([
      { service_name: 'shop-mobile' },
      { os_name: 'iOS' },
      { range_end: '2021-01-18T13:00:00.000Z' },
      { release: '8.4.0' },
      { crash_start: '2021-01-18T12:00:00.000Z' },
      { crash_end: '2021-01-18T13:00:00.000Z' },
      { crash_release: '8.4.0' },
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

  it('returns null when there are no sessions or installations', () => {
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
