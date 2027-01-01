/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'fs';
import path from 'path';
import { loadVendorSpec } from './load_vendor_spec';

const id = (name: string) => `example.items#${name}`;

const model = {
  smithy: '2.0',
  shapes: {
    [id('Items')]: {
      type: 'service',
      version: '2024-01-01',
      operations: [{ target: id('ListItems') }],
      traits: {
        'aws.api#service': { sdkId: 'Items', endpointPrefix: 'items' },
        'aws.auth#sigv4': { name: 'items' },
        'aws.protocols#restJson1': {},
      },
    },
    [id('ListItems')]: {
      type: 'operation',
      output: { target: id('ListItemsOutput') },
      traits: { 'smithy.api#http': { method: 'GET', uri: '/items', code: 200 } },
    },
    [id('ListItemsOutput')]: {
      type: 'structure',
      members: { name: { target: 'smithy.api#String' } },
    },
  },
};

describe('loadVendorSpec', () => {
  it('converts an AWS Smithy model to OpenAPI', async () => {
    const url = 'https://models.example.com/items-2024-01-01.json';
    const fetchText = jest.fn().mockResolvedValue(JSON.stringify(model));

    const { format, apiVersion, document } = await loadVendorSpec(url, fetchText);

    expect(fetchText).toHaveBeenCalledWith(url);
    expect(format).toBe('smithy');
    expect(apiVersion).toBe('2024-01-01');
    expect(document.openapi).toMatch(/^3\./);
    expect(Object.keys(document.paths ?? {})).toEqual(['/items']);
  });

  it('keeps reporting OpenAPI documents as openapi', async () => {
    const openApi = { openapi: '3.0.3', info: { title: 'Example', version: '1' }, paths: {} };

    const { format, apiVersion } = await loadVendorSpec('https://example.com/spec.json', () =>
      Promise.resolve(JSON.stringify(openApi))
    );

    expect(format).toBe('openapi');
    expect(apiVersion).toBe('1');
  });

  it('reads a Markdown reference from its index and pages, without a version', async () => {
    const pages: Record<string, string> = {
      'https://docs.example.com/llms.txt': '- [Search](api/search.md)\n- [Guide](guide.md)',
      'https://docs.example.com/api/search.md': [
        '# Search',
        '',
        '`GET` `/v1/search`',
        '',
        '**Base URL:** `https://api.example.com`',
        '',
        '## Responses',
        '',
        '### 200',
        'Successful Response',
      ].join('\n'),
    };

    const { format, apiVersion, document } = await loadVendorSpec(
      'https://docs.example.com/llms.txt',
      async (url) => pages[url],
      { format: 'brave-markdown', pages: ['api/'] }
    );

    expect(format).toBe('brave-markdown');
    expect(apiVersion).toBeUndefined();
    expect(Object.keys(document.paths ?? {})).toEqual(['/v1/search']);
  });

  const aglioPage =
    '<div id="items-list-get" class="action get"><h4 class="action-heading">' +
    '<div class="name">List</div><a class="method get">GET</a>' +
    '<code class="uri">/items{?limit}</code></h4></div>';

  it('converts an Aglio reference, and takes its version from the file name', async () => {
    const url = 'https://docs.example.com/api/Reference_v6.16.0.html';

    const { format, apiVersion, document } = await loadVendorSpec(url, async () => aglioPage, {
      format: 'threatq-html',
    });

    expect(format).toBe('threatq-html');
    expect(apiVersion).toBe('6.16.0');
    expect(document.info).toMatchObject({ version: '6.16.0' });
    expect(Object.keys(document.paths ?? {})).toEqual(['/items']);
  });

  it('reads the version of an Aglio reference from the file name, not the rest of the URL', async () => {
    const { apiVersion } = await loadVendorSpec(
      'https://docs.example.com/v6.15.0/Reference_v6.16.0.html',
      async () => aglioPage,
      { format: 'threatq-html' }
    );

    expect(apiVersion).toBe('6.16.0');
  });

  it('leaves out the version of an Aglio reference whose file name has none', async () => {
    const { apiVersion } = await loadVendorSpec(
      'https://docs.example.com/v6.15.0/reference.html',
      async () => aglioPage,
      { format: 'threatq-html' }
    );

    expect(apiVersion).toBeUndefined();
  });

  it('reads a Check Point reference from apis.json and examples.json, with its API version', async () => {
    const folder = 'https://sc1.checkpoint.com/documents/latest/APIs/data/v2.2.1/dynamic/';
    const fetchText = jest.fn(async (url: string) =>
      readFileSync(
        path.join(__dirname, '../convert/checkpoint_docgen/__fixtures__', url.slice(folder.length)),
        'utf8'
      )
    );

    const { format, apiVersion, document } = await loadVendorSpec(`${folder}apis.json`, fetchText, {
      format: 'checkpoint-docgen',
    });

    expect(fetchText.mock.calls.map(([url]) => url).sort()).toEqual([
      `${folder}apis.json`,
      `${folder}examples.json`,
    ]);
    expect(format).toBe('checkpoint-docgen');
    expect(apiVersion).toBe('v2.2.1');
    expect(Object.keys(document.paths ?? {})).toEqual(['/web_api/login', '/web_api/add-host']);
  });

  it('rejects an Aglio page with no operations, such as a vendor landing page', async () => {
    await expect(
      loadVendorSpec('https://docs.example.com/api/reference.html', async () => '<html></html>', {
        format: 'threatq-html',
      })
    ).rejects.toThrow('No operations found');
  });
});
