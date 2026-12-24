/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobileSessionsIndexMappings } from './mobile_sessions_index';
import { toMobileSessionDocuments } from './mobile_summary_documents';
import { attributeColumn } from './summary_queries';

interface MappingNode {
  type?: string;
  properties?: Record<string, MappingNode>;
}

const documentPaths = (value: object, prefix = ''): string[] =>
  Object.entries(value).flatMap(([name, field]) =>
    field !== null && typeof field === 'object' && !Array.isArray(field)
      ? documentPaths(field, `${prefix}${name}.`)
      : [`${prefix}${name}`]
  );

const mappedPaths = (properties: Record<string, MappingNode>, prefix = ''): string[] =>
  Object.entries(properties).flatMap(([name, mapping]) =>
    mapping.properties ? mappedPaths(mapping.properties, `${prefix}${name}.`) : [`${prefix}${name}`]
  );

const row = {
  service: 'shop-ios',
  session: 'Session-1',
  start_time: '2026-11-10T10:00:00.000Z',
  end_time: '2026-11-10T10:05:00.000Z',
  event_count: 40,
  replay_start_count: 1,
  crash_count: 2,
  exception_count: 3,
  native_crash_count: 1,
  anr_count: 1,
  perceived_anr_count: 1,
  hang_count: 1,
  hang_bin_1s_to_2s: 1,
  hang_thresholds_ms: [250, 250, 100],
  start_cold_sum_ms: 800,
  start_cold_count: 1,
  screen_view_count: 6,
  screen_names: ['Checkout', 'Cart', 'Cart', 'a'.repeat(300)],
  tap_count: 12,
  http_request_count: 9,
  http_failed_request_count: 2,
  // Two timed requests, each once, as the request duration query sums them.
  http_request_duration_sum_ms: 1800,
  http_request_duration_count: 2,
  [attributeColumn('environment')]: 'production',
  [attributeColumn('user')]: 'ana@example.com',
  [attributeColumn('appVersion')]: '2.3.0',
  [attributeColumn('appBuildId')]: '230',
  [attributeColumn('appInstallationId')]: 'Install-1',
  [attributeColumn('appFramework')]: 'react-native',
  [attributeColumn('deviceModel')]: 'iPhone15,2',
  [attributeColumn('deviceManufacturer')]: 'Apple',
  [attributeColumn('os')]: 'iOS',
  [attributeColumn('osVersion')]: '18.1',
  [attributeColumn('networkConnectionType')]: 'wifi',
  [attributeColumn('countryIso')]: 'NL',
  [attributeColumn('region')]: 'North Holland',
  [attributeColumn('city')]: 'Amsterdam',
};

describe('toMobileSessionDocuments', () => {
  it('turns a row into a summary, searchable by its id and attributes', () => {
    expect(toMobileSessionDocuments([row])).toEqual([
      {
        session: { id: 'session-1' },
        service: { name: 'shop-ios' },
        start_time: row.start_time,
        end_time: row.end_time,
        duration_ms: 5 * 60 * 1000,
        event_count: 40,
        has_replay: true,
        crash_count: 2,
        exception_count: 3,
        native_crash_count: 1,
        anr_count: 1,
        perceived_anr_count: 1,
        hang_count: 1,
        hang_duration_bins: { under_1s: 0, '1s_to_2s': 1, '2s_to_5s': 0, '5s_and_over': 0 },
        hang_thresholds_ms: [100, 250],
        app_start: { cold: { sum_ms: 800, count: 1 }, warm: { sum_ms: 0, count: 0 } },
        screen_view_count: 6,
        screen_names: ['Cart', 'Checkout'],
        tap_count: 12,
        http_request_count: 9,
        http_failed_request_count: 2,
        http_request_duration: { sum_ms: 1800, count: 2 },
        background_only: false,
        platform: 'ios',
        environment: 'production',
        user: { key: 'ana@example.com' },
        app: {
          version: '2.3.0',
          build_id: '230',
          installation_id: 'Install-1',
          framework: 'react-native',
        },
        device: { model: 'iPhone15,2', manufacturer: 'Apple' },
        os: { name: 'iOS', version: '18.1' },
        network: { connection_type: 'wifi' },
        geo: { country_iso: 'NL', region: 'North Holland', city: 'Amsterdam' },
        search: [
          'session-1',
          'ana@example.com',
          'install-1',
          '2.3.0',
          'iphone15,2',
          'ios',
          '18.1',
          'nl',
          'amsterdam',
        ],
      },
    ]);
  });

  it('marks background-only sessions only when positive background evidence exists without foreground activity', () => {
    const base = {
      service: 'shop-android',
      session: 'bg-1',
      start_time: row.start_time,
      end_time: row.end_time,
    };
    expect(
      toMobileSessionDocuments([{ ...base, background_lifecycle_count: 1 }])[0].background_only
    ).toBe(true);
    expect(
      toMobileSessionDocuments([{ ...base, anr_count: 1, perceived_anr_count: 0 }])[0]
        .background_only
    ).toBe(true);
    // Foreground activity wins even if background lifecycle events also fired.
    expect(
      toMobileSessionDocuments([
        { ...base, background_lifecycle_count: 2, foreground_lifecycle_count: 1 },
      ])[0].background_only
    ).toBe(false);
    // Older SDKs without lifecycle or screen events are never falsely hidden.
    expect(toMobileSessionDocuments([{ ...base, http_request_count: 3 }])[0].background_only).toBe(
      false
    );
  });

  it('maps every field of the summary, and maps the request duration as app starts are', () => {
    const [document] = toMobileSessionDocuments([row]);
    const { properties } = mobileSessionsIndexMappings;

    // `kibana_url` is set when the summary is written, not built from a row.
    expect([...documentPaths(document), 'kibana_url'].sort()).toEqual(
      mappedPaths(properties).sort()
    );
    expect(properties.http_request_duration.properties).toEqual({
      sum_ms: { type: 'double' },
      count: { type: 'long' },
    });
  });

  it('takes the request duration as the request duration query summed it', () => {
    // 10 ms once and 1,000 ms stored twice by a retried export: each request counts once.
    const [document] = toMobileSessionDocuments([
      { ...row, http_request_duration_sum_ms: 1010, http_request_duration_count: 2 },
    ]);

    expect(document.http_request_duration).toEqual({ sum_ms: 1010, count: 2 });
    expect(document.http_request_duration.sum_ms / document.http_request_duration.count).toBe(505);
  });

  it('defaults missing counts and attributes', () => {
    const [document] = toMobileSessionDocuments([
      {
        service: 'shop-android',
        session: 's',
        start_time: row.start_time,
        end_time: row.start_time,
      },
    ]);

    expect(document).toEqual(
      expect.objectContaining({
        duration_ms: 0,
        event_count: 0,
        crash_count: 0,
        native_crash_count: 0,
        hang_duration_bins: { under_1s: 0, '1s_to_2s': 0, '2s_to_5s': 0, '5s_and_over': 0 },
        hang_thresholds_ms: [],
        screen_names: [],
        app_start: { cold: { sum_ms: 0, count: 0 }, warm: { sum_ms: 0, count: 0 } },
        tap_count: 0,
        http_request_duration: { sum_ms: 0, count: 0 },
        platform: null,
        environment: null,
        app: { version: null, build_id: null, installation_id: null, framework: null },
        search: ['s'],
      })
    );
  });

  it.each([
    ['Android', 'android'],
    ['iOS', 'ios'],
    ['iPadOS', 'ios'],
    ['Linux', null],
  ])('reads the platform of %s as %s', (os, platform) => {
    const [document] = toMobileSessionDocuments([{ ...row, [attributeColumn('os')]: os }]);

    expect(document.platform).toBe(platform);
  });

  it.each(['android', 'iOS', 'opentelemetry'])(
    'reads the platform of a session without an OS as unknown, whatever its SDK name %s',
    (sdkName) => {
      const [document] = toMobileSessionDocuments([
        { ...row, [attributeColumn('os')]: null, sdk_name: sdkName },
      ]);

      expect(document.platform).toBeNull();
    }
  );

  it('reads the platform from the OS, not the SDK name', () => {
    const [document] = toMobileSessionDocuments([{ ...row, sdk_name: 'android' }]);

    expect(document.platform).toBe('ios');
  });

  it.each(['service', 'session', 'start_time', 'end_time'])('skips a row without %s', (column) => {
    expect(toMobileSessionDocuments([{ ...row, [column]: null }])).toEqual([]);
  });
});
