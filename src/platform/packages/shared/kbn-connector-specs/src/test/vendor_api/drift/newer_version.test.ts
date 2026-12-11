/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { compareVersions, findNewerVersion, newerUrlOf, versionIn } from './newer_version';

describe('findNewerVersion', () => {
  const source = {
    url: 'https://vendor.example.com/network/v10.4.57/openapi.json',
    latest: { url: 'https://vendor.example.com/network/', pattern: '/network/(v\\d+(?:\\.\\d+)+)' },
  };

  it('returns the highest version the page names when it is above the URL’s', async () => {
    const page = 'a /network/v9.0.1/x, /network/v11.0.97/y and /network/v10.4.57/z';

    expect(await findNewerVersion(source, async () => page)).toEqual({
      current: 'v10.4.57',
      latest: 'v11.0.97',
      match: '/network/v11.0.97',
    });
  });

  it('compares versions by number, not alphabetically', async () => {
    expect(await findNewerVersion(source, async () => '/network/v10.10.0/x')).toEqual({
      current: 'v10.4.57',
      latest: 'v10.10.0',
      match: '/network/v10.10.0',
    });
  });

  it('returns nothing when the URL is at the highest version', async () => {
    expect(
      await findNewerVersion(source, async () => '/network/v10.4.57/x /network/v9.0.1/x')
    ).toBeUndefined();
  });

  it('throws when the page names no version, which means the page changed', async () => {
    await expect(findNewerVersion(source, async () => 'nothing here')).rejects.toThrow(
      /finds no version in https:\/\/vendor.example.com\/network\//
    );
  });

  it('throws when the pattern finds no version in the URL', async () => {
    await expect(
      findNewerVersion(
        { ...source, url: 'https://vendor.example.com/openapi.json' },
        async () => ''
      )
    ).rejects.toThrow(/finds no version in https:\/\/vendor.example.com\/openapi.json/);
  });
});

describe('compareVersions', () => {
  it('orders dates and numbers by value', () => {
    expect(compareVersions('2026-01-01', '2023-01-01')).toBeGreaterThan(0);
    expect(compareVersions('v10', 'v9')).toBeGreaterThan(0);
    expect(compareVersions('v1.2', 'v1.2')).toBe(0);
  });

  it('puts a pre-release below its release and above the release before it', () => {
    expect(compareVersions('2024-03-01-preview', '2024-03-01')).toBeLessThan(0);
    expect(compareVersions('2024-03-01', '2024-03-01-preview')).toBeGreaterThan(0);
    expect(compareVersions('2024-03-01-preview', '2023-10-01')).toBeGreaterThan(0);
    expect(compareVersions('v2.0-beta', 'v2.0-alpha')).toBeGreaterThan(0);
  });

  it('reports a release of a preview the URL names as newer', async () => {
    const preview = {
      url: 'https://x.test/preview/2024-03-01-preview/metricAlert.json',
      latest: {
        url: 'https://x.test/tree',
        pattern: '(?:stable|preview)/(\\d{4}-\\d{2}-\\d{2}(?:-preview)?)/metricAlert\\.json',
      },
    };

    expect(
      await findNewerVersion(preview, async () => 'stable/2024-03-01/metricAlert.json')
    ).toEqual({
      current: '2024-03-01-preview',
      latest: '2024-03-01',
      match: 'stable/2024-03-01/metricAlert.json',
    });
  });
});

describe('newerUrlOf', () => {
  const latest = { url: 'https://x.test/tree', pattern: 'stable/(\\d{4}-\\d{2}-\\d{2})' };

  it('replaces the version the pattern finds in the URL, and only that', () => {
    expect(
      newerUrlOf(
        { url: 'https://x.test/2021-09-01/stable/2021-09-01/actionGroups.json', latest },
        '2023-01-01'
      )
    ).toBe('https://x.test/2021-09-01/stable/2023-01-01/actionGroups.json');
  });

  it('fills in next where the vendor moved the file', () => {
    const next = 'https://x.test/stable/{version}/openapi.json';

    expect(
      newerUrlOf(
        { url: 'https://x.test/stable/2024-11-01/WebApps.json', latest: { ...latest, next } },
        '2026-09-01'
      )
    ).toBe('https://x.test/stable/2026-09-01/openapi.json');
  });

  // Azure publishes a newer version under `stable/` or `preview/`, which the version alone can't say
  it('fills in next with all the pattern matched around the version', async () => {
    const metricAlerts = {
      url: 'https://x.test/Insights/preview/2024-03-01-preview/metricAlert.json',
      latest: {
        url: 'https://x.test/tree',
        pattern: '(?:stable|preview)/(\\d{4}-\\d{2}-\\d{2}(?:-preview)?)/metricAlert\\.json',
        next: 'https://x.test/Insights/{match}',
      },
    };
    const listing =
      'stable/2026-01-01/metricAlert.json preview/2026-06-01-preview/metricAlert.json';

    const newer = await findNewerVersion(metricAlerts, async () => listing);

    expect(newer).toMatchObject({ latest: '2026-06-01-preview' });
    expect(newerUrlOf(metricAlerts, '2026-06-01-preview', newer?.match)).toBe(
      'https://x.test/Insights/preview/2026-06-01-preview/metricAlert.json'
    );
  });

  it('reads the version of a URL', () => {
    expect(versionIn('https://x.test/stable/2024-11-01/WebApps.json', { latest })).toBe(
      '2024-11-01'
    );
    expect(versionIn('https://x.test/main/WebApps.json', { latest })).toBeUndefined();
  });
});
