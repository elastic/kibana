/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CatalogHttpClient } from './catalog_http_client';
import { downloadPackage, findLatestPackage } from './epr_package_client';

const packageName = 'kibana_connector_specs';
const item = (overrides: Record<string, unknown> = {}) => ({
  name: packageName,
  version: '0.1.0',
  download: `/epr/${packageName}/${packageName}-0.1.0.zip`,
  ...overrides,
});

describe('epr package client', () => {
  const get = jest.fn();
  const httpClient: CatalogHttpClient = { get };
  const registryUrl = 'https://epr.test';
  const search = (body: unknown, url = registryUrl) => {
    get.mockResolvedValue(Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
    return findLatestPackage({ httpClient, registryUrl: url, packageName, kibanaVersion: '9.5.0' });
  };

  beforeEach(() => get.mockReset());

  describe('findLatestPackage', () => {
    it.each([
      ['https://epr.test', 'https://epr.test/search'],
      ['https://epr.test/', 'https://epr.test/search'],
      ['https://epr.test/prefix', 'https://epr.test/prefix/search'],
      ['https://epr.test/prefix//', 'https://epr.test/prefix/search'],
    ])('builds the search URL from %s', async (url, expected) => {
      await search([item()], url);

      const [searched] = get.mock.calls[0];
      expect(`${searched.origin}${searched.pathname}`).toBe(expected);
      expect(Object.fromEntries(searched.searchParams)).toEqual({
        package: packageName,
        'kibana.version': '9.5.0',
        all: 'true',
      });
    });

    it('picks the highest version whatever the response order', async () => {
      await expect(
        search([
          item({ version: '0.2.0', download: '/a/0.2.0.zip' }),
          item({ version: '0.10.0', download: '/a/0.10.0.zip' }),
          item({ version: '0.9.0', download: '/a/0.9.0.zip' }),
        ])
      ).resolves.toEqual({ version: '0.10.0', downloadPath: '/a/0.10.0.zip' });
    });

    it('ignores prereleases, other names, and invalid versions', async () => {
      await expect(
        search([
          item({ version: '9.0.0-beta1' }),
          item({ name: 'other', version: '5.0.0' }),
          item({ version: 'latest' }),
          item({ version: 7 }),
          null,
          'text',
          item({ version: '0.3.0', download: '/a/0.3.0.zip' }),
        ])
      ).resolves.toEqual({ version: '0.3.0', downloadPath: '/a/0.3.0.zip' });
    });

    it.each([
      'https://other.test/a.zip',
      'a.zip',
      '//other.test/a.zip',
      '/a/../b.zip',
      '/a\\b.zip',
      '/a//b.zip',
      42,
      undefined,
    ])('ignores the download path %p', async (download) => {
      await expect(search([item({ download })])).rejects.toThrow('No version');
    });

    it('throws when nothing matches', async () => {
      await expect(search([])).rejects.toThrow(`No version of package "${packageName}"`);
    });

    it('throws when the response is not a JSON array', async () => {
      await expect(search({ items: [] })).rejects.toThrow('not an array');
      await expect(search('<html>')).rejects.toThrow('not valid JSON');
    });
  });

  describe('downloadPackage', () => {
    it.each([
      ['https://epr.test', 'https://epr.test/epr/a.zip'],
      ['https://epr.test/', 'https://epr.test/epr/a.zip'],
      ['https://epr.test/prefix/', 'https://epr.test/prefix/epr/a.zip'],
    ])('downloads from %s', async (url, expected) => {
      const bytes = Buffer.from('zip');
      get.mockResolvedValue(bytes);

      await expect(
        downloadPackage({ httpClient, registryUrl: url, downloadPath: '/epr/a.zip' })
      ).resolves.toBe(bytes);
      expect(get.mock.calls[0][0].href).toBe(expected);
    });

    it('rejects a URL on another origin', async () => {
      await expect(
        downloadPackage({ httpClient, registryUrl, downloadPath: '@other.test/a.zip' })
      ).rejects.toThrow('origin');
      expect(get).not.toHaveBeenCalled();
    });
  });
});
