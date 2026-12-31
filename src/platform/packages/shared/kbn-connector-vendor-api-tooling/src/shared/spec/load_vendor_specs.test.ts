/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import type { OpenApiDocument } from '../../emulator/schema/types';
import type { VendorApiManifest } from '../common/manifest';
import { serializeManifest } from '../common/manifest';
import { loadVendorSpecs, toEmulatorPagination } from './load_vendor_specs';

const SPEC_URL = 'https://specs.example.com/openapi.yaml';

const snapshot = (title: string) => ({
  openapi: '3.0.3',
  info: { title, version: '1' },
  servers: [{ url: 'https://api.example.com' }],
  paths: { '/items': { get: { responses: { '200': { description: 'ok' } } } } },
});

const itemsPagination = {
  style: 'page',
  request: { pageParam: 'page' },
  response: { itemsPath: '' },
} as const;

const manifest: VendorApiManifest = {
  sources: {
    v1: { format: 'openapi', url: SPEC_URL, fetchedAt: '2026-10-07T00:00:00.000Z' },
  },
  operations: {
    listItems: [{ source: 'v1', method: 'get', path: '/items', pagination: itemsPagination }],
    countItems: [{ source: 'v1', method: 'get', path: '/items', pagination: itemsPagination }],
    getItem: [{ source: 'v1', method: 'get', path: '/items/{id}' }],
    listTags: [{ source: 'v1', method: 'get', path: '/tags', pagination: 'none' }],
  },
};

const log = { info: jest.fn(), warning: jest.fn() };

describe('toEmulatorPagination', () => {
  it('lists each paginated operation once, without the ones declared "none"', () => {
    expect(toEmulatorPagination(manifest)).toEqual([
      {
        operation: { source: 'v1', method: 'get', path: '/items' },
        pagination: itemsPagination,
      },
    ]);
  });
});

describe('loadVendorSpecs', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vendor-api-'));
    await fs.mkdir(path.join(directory, 'snapshots'));
    await fs.writeFile(path.join(directory, 'manifest.json'), serializeManifest(manifest));
    await fs.writeFile(
      path.join(directory, 'snapshots', 'v1.openapi.json'),
      JSON.stringify(snapshot('Snapshot'))
    );
    await fs.writeFile(
      path.join(directory, 'overlay.yaml'),
      [
        'overlay: 1.0.0',
        'info: { title: Fix, version: 1.0.0 }',
        'actions:',
        '  - target: $.info',
        '    description: Marks the overlay as applied.',
        '    update: { x-corrected: true }',
      ].join('\n')
    );
    log.info.mockClear();
    log.warning.mockClear();
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('reads the committed snapshots and applies the overlay', async () => {
    const fetchText = jest.fn();

    const { specs, pagination } = await loadVendorSpecs({ directory, fetchText, log });

    expect((specs.v1 as OpenApiDocument).info).toEqual({
      title: 'Snapshot',
      version: '1',
      'x-corrected': true,
    });
    expect(pagination).toHaveLength(1);
    expect(fetchText).not.toHaveBeenCalled();
  });

  it('fetches every source with latest', async () => {
    const fetchText = jest.fn(async () => JSON.stringify(snapshot('Latest')));

    const { specs } = await loadVendorSpecs({ directory, latest: true, fetchText, log });

    expect(fetchText).toHaveBeenCalledWith(SPEC_URL);
    expect((specs.v1 as OpenApiDocument).info).toEqual({
      title: 'Latest',
      version: '1',
      'x-corrected': true,
    });
  });

  it('reads a captured source from its snapshot even with latest, as it has no latest', async () => {
    const capturedManifest: VendorApiManifest = {
      ...manifest,
      sources: {
        v1: {
          ...manifest.sources.v1,
          captured: true,
          note: 'The vendor only serves this spec to a request carrying credentials.',
        },
      },
    };
    await fs.writeFile(path.join(directory, 'manifest.json'), serializeManifest(capturedManifest));
    const fetchText = jest.fn(async () => JSON.stringify(snapshot('Latest')));

    const { specs } = await loadVendorSpecs({ directory, latest: true, fetchText, log });

    expect(fetchText).not.toHaveBeenCalled();
    expect((specs.v1 as OpenApiDocument).info).toMatchObject({ title: 'Snapshot' });
  });

  it('reads an authenticated source from its snapshot even with latest, as it has no credential', async () => {
    const authenticatedManifest: VendorApiManifest = {
      ...manifest,
      sources: {
        v1: {
          ...manifest.sources.v1,
          authenticated: { secret: 'vendor' },
          note: 'The vendor only serves this spec to a request carrying credentials.',
        },
      },
    };
    await fs.writeFile(
      path.join(directory, 'manifest.json'),
      serializeManifest(authenticatedManifest)
    );
    const fetchText = jest.fn(async () => JSON.stringify(snapshot('Latest')));

    const { specs } = await loadVendorSpecs({ directory, latest: true, fetchText, log });

    expect(fetchText).not.toHaveBeenCalled();
    expect((specs.v1 as OpenApiDocument).info).toMatchObject({ title: 'Snapshot' });
  });

  it('fails on a captured source without a snapshot, instead of asking the vendor for it', async () => {
    const capturedManifest: VendorApiManifest = {
      ...manifest,
      sources: {
        v1: { ...manifest.sources.v1, captured: true, note: 'Captured with credentials.' },
      },
    };
    await fs.writeFile(path.join(directory, 'manifest.json'), serializeManifest(capturedManifest));
    await fs.rm(path.join(directory, 'snapshots', 'v1.openapi.json'));
    const fetchText = jest.fn();

    await expect(loadVendorSpecs({ directory, latest: true, fetchText, log })).rejects.toThrow(
      'v1 is captured, but snapshots/v1.openapi.json is missing'
    );
    expect(fetchText).not.toHaveBeenCalled();
  });

  it('judges the overlay of the OpenAPI sources although a captured MCP source was not fetched', async () => {
    const withMcp: VendorApiManifest = {
      ...manifest,
      sources: {
        ...manifest.sources,
        tools: {
          format: 'mcp',
          url: 'https://specs.example.com/tools.json',
          endpoints: ['https://mcp.example.com/mcp'],
          captured: true,
          note: 'Captured with credentials.',
          fetchedAt: '2026-10-07T00:00:00.000Z',
        },
      },
    };
    await fs.writeFile(path.join(directory, 'manifest.json'), serializeManifest(withMcp));
    await fs.writeFile(
      path.join(directory, 'snapshots', 'tools.mcp.json'),
      JSON.stringify({ tools: [{ name: 'search', inputSchema: { type: 'object' } }] })
    );
    await fs.appendFile(
      path.join(directory, 'overlay.yaml'),
      [
        '',
        "  - target: $.paths['/gone']",
        '    description: Fixes a route.',
        '    remove: true',
        '',
      ].join('\n')
    );
    const fetchText = jest.fn(async () => JSON.stringify(snapshot('Latest')));

    await loadVendorSpecs({ directory, latest: true, fetchText, log });

    expect(log.warning).toHaveBeenCalledWith(
      'overlay.yaml action 1 matches nothing in any source; the vendor may have fixed it'
    );
  });

  it('fetches a Markdown reference with latest from its index and pages', async () => {
    const markdownManifest: VendorApiManifest = {
      sources: {
        v1: {
          format: 'brave-markdown',
          url: 'https://docs.example.com/llms.txt',
          pages: ['api/'],
          fetchedAt: '2026-10-07T00:00:00.000Z',
        },
      },
      operations: {},
    };
    await fs.writeFile(path.join(directory, 'manifest.json'), serializeManifest(markdownManifest));
    await fs.rm(path.join(directory, 'overlay.yaml'));
    const documents: Record<string, string> = {
      'https://docs.example.com/llms.txt': '- [Search](api/search.md)',
      'https://docs.example.com/api/search.md': [
        '# Search',
        '',
        '`GET` `/v1/search`',
        '',
        '**Base URL:** `https://api.example.com`',
      ].join('\n'),
    };

    const { specs } = await loadVendorSpecs({
      directory,
      latest: true,
      fetchText: async (url) => documents[url],
      log,
    });

    expect(Object.keys((specs.v1 as OpenApiDocument).paths ?? {})).toEqual(['/v1/search']);
  });

  describe('with an overlay action that matches nothing', () => {
    const STALE_WARNING =
      'overlay.yaml action 0 matches nothing in any source; the vendor may have fixed it';
    const fetchText = async () => JSON.stringify(snapshot('Latest'));

    beforeEach(async () => {
      await fs.writeFile(
        path.join(directory, 'overlay.yaml'),
        [
          'overlay: 1.0.0',
          'info: { title: Fix, version: 1.0.0 }',
          'actions:',
          "  - target: $.paths['/gone']",
          '    remove: true',
        ].join('\n')
      );
    });

    it('stays quiet against the snapshots, which only have the operations the connector calls', async () => {
      await loadVendorSpecs({ directory, fetchText, log });

      expect(log.warning).not.toHaveBeenCalled();
    });

    it('warns when every source is fetched', async () => {
      await loadVendorSpecs({ directory, latest: true, fetchText, log });

      expect(log.warning).toHaveBeenCalledWith(STALE_WARNING);
    });

    it('stays quiet when only some sources are fetched', async () => {
      await fs.writeFile(
        path.join(directory, 'manifest.json'),
        serializeManifest({
          ...manifest,
          sources: {
            ...manifest.sources,
            v2: { format: 'openapi', url: SPEC_URL, fetchedAt: '2026-10-07T00:00:00.000Z' },
          },
        })
      );

      await loadVendorSpecs({ directory, fetchText, log });

      expect(log.warning).not.toHaveBeenCalled();
    });
  });

  it('fails without a manifest', async () => {
    await fs.rm(path.join(directory, 'manifest.json'));

    await expect(loadVendorSpecs({ directory, fetchText: jest.fn(), log })).rejects.toThrow(
      /has no manifest\.json/
    );
  });
});
