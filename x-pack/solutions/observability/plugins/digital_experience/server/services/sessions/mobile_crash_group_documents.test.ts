/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { crashGroupDocumentId, toMobileCrashGroupDocuments } from './mobile_crash_group_documents';

const ROW = {
  service: 'rides',
  session: 'ABC-1',
  fingerprint: 'f1',
  kind: 'crash',
  type: 'java.lang.IllegalStateException',
  message: 'boom',
  top_frame: 'com.example.Feed.load(Feed.java)',
  count: 2,
  first_time: '2026-11-10T10:00:00.000Z',
  last_time: '2026-11-10T10:05:00.000Z',
  times: ['2026-11-10T10:00:00.000Z', '2026-11-10T10:05:00.000Z'],
  release: '8.4.0',
  os_name: 'iOS',
  os_version: '17.6.1',
  device_model: 'iPhone15,2',
  device_model_name: 'iPhone 14 Pro',
  installation_id: 'install-1',
  environment: 'production',
  ios_reports: 2,
  javascript_crashes: 0,
  screen_names: ['Feed', 'Checkout', 'Feed', ''],
};

const SESSION_ROW = {
  service: 'rides',
  session: 'abc-1',
  attribute_network_connection_type: 'wifi',
  attribute_country_iso: 'ES',
};

describe('toMobileCrashGroupDocuments', () => {
  it('maps a row to a crash group summary of the lowercased session, without its message or frames', () => {
    expect(toMobileCrashGroupDocuments([ROW], [SESSION_ROW])).toEqual([
      {
        session: { id: 'abc-1' },
        service: { name: 'rides' },
        fingerprint: 'f1',
        kind: 'crash',
        ios_report: true,
        javascript: false,
        type: 'java.lang.IllegalStateException',
        count: 2,
        first_time: '2026-11-10T10:00:00.000Z',
        last_time: '2026-11-10T10:05:00.000Z',
        times: ['2026-11-10T10:00:00.000Z', '2026-11-10T10:05:00.000Z'],
        release: '8.4.0',
        os: { name: 'iOS', version: '17.6.1' },
        device: { model: 'iPhone15,2', model_name: 'iPhone 14 Pro' },
        network: { connection_type: 'wifi' },
        geo: { country_iso: 'ES' },
        app: { installation_id: 'install-1' },
        environment: 'production',
        platform: 'ios',
        screen_names: ['Checkout', 'Feed'],
      },
    ]);
  });

  it('keeps no screens for a group whose crashes carry none', () => {
    const [document] = toMobileCrashGroupDocuments([{ ...ROW, screen_names: null }], []);

    expect(document.screen_names).toEqual([]);
  });

  it('flags a group with a JavaScript crash, and reads an unknown kind as a crash', () => {
    const [document] = toMobileCrashGroupDocuments(
      [{ ...ROW, ios_reports: 0, javascript_crashes: 1, kind: 'other', os_name: 'Android' }],
      []
    );

    expect(document).toMatchObject({
      ios_report: false,
      javascript: true,
      kind: 'crash',
      platform: 'android',
    });
  });

  it("takes the network and country of the group's session, not another service's", () => {
    const [document] = toMobileCrashGroupDocuments(
      [ROW],
      [
        { ...SESSION_ROW, service: 'maps', attribute_network_connection_type: 'cell' },
        { ...SESSION_ROW, attribute_network_connection_type: 'wifi' },
      ]
    );

    expect(document).toMatchObject({
      network: { connection_type: 'wifi' },
      geo: { country_iso: 'ES' },
    });
  });

  it('has no network nor country for a group whose session has none or no row', () => {
    const [withoutThem] = toMobileCrashGroupDocuments(
      [ROW],
      [{ ...SESSION_ROW, attribute_network_connection_type: null, attribute_country_iso: '' }]
    );
    const [withoutRow] = toMobileCrashGroupDocuments([ROW], []);

    for (const document of [withoutThem, withoutRow]) {
      expect(document).toMatchObject({
        network: { connection_type: null },
        geo: { country_iso: null },
      });
    }
  });

  it('keeps the time of a group with one crash as a list', () => {
    const [document] = toMobileCrashGroupDocuments(
      [{ ...ROW, count: 1, times: '2026-11-10T10:00:00.000Z' }],
      []
    );

    expect(document.times).toEqual(['2026-11-10T10:00:00.000Z']);
  });

  it('leaves the platform of a group without an OS unset, whatever its SDK name', () => {
    const [document] = toMobileCrashGroupDocuments(
      [{ ...ROW, os_name: null, sdk_name: 'android' }],
      []
    );

    expect(document.platform).toBeNull();
  });

  it('keeps hangs and ANRs by their kind', () => {
    const kinds = toMobileCrashGroupDocuments(
      [
        { ...ROW, kind: 'anr' },
        { ...ROW, kind: 'hang', fingerprint: 'f2' },
      ],
      []
    ).map(({ kind }) => kind);

    expect(kinds).toEqual(['anr', 'hang']);
  });

  it('leaves out rows without a service, session, fingerprint or times', () => {
    expect(
      toMobileCrashGroupDocuments(
        [
          { ...ROW, service: null },
          { ...ROW, session: null },
          { ...ROW, fingerprint: null },
          { ...ROW, first_time: null },
          { ...ROW, last_time: null },
        ],
        [SESSION_ROW]
      )
    ).toEqual([]);
  });
});

describe('crashGroupDocumentId', () => {
  const GROUP = {
    service: { name: 'rides' },
    session: { id: 'abc-1' },
    kind: 'crash',
    fingerprint: 'f1',
  } as const;

  it('stays short however long the stored grouping key is', () => {
    expect(crashGroupDocumentId({ ...GROUP, fingerprint: 'x'.repeat(2_000) })).toHaveLength(43);
  });

  it('tells apart a crash and a freeze that share a grouping key', () => {
    expect(crashGroupDocumentId(GROUP)).not.toEqual(
      crashGroupDocumentId({ ...GROUP, kind: 'anr' })
    );
  });
});
