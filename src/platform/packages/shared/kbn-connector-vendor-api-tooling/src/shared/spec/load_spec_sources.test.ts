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
import { SILENT_LOG } from '../common/vendor_api_files';
import { loadSpecSources } from './load_spec_sources';

const swagger = {
  swagger: '2.0',
  info: { title: 'Items', version: '1.0.0' },
  host: 'api.example.com',
  schemes: ['https'],
  paths: {
    '/items': {
      get: { responses: { 200: { description: 'OK', schema: { $ref: 'item.json' } } } },
    },
  },
};

const notFetched = (url: string): Promise<string> =>
  Promise.reject(new Error(`unexpected fetch of ${url}`));

describe('loadSpecSources', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'load-spec-sources-'));
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('reads a spec file, with the files its $refs name, and converts it to OpenAPI 3', async () => {
    await fs.writeFile(path.join(directory, 'items.json'), JSON.stringify(swagger));
    await fs.writeFile(path.join(directory, 'item.json'), JSON.stringify({ type: 'object' }));

    const { items } = await loadSpecSources({
      sources: { items: path.join(directory, 'items.json') },
      fetchText: notFetched,
      log: SILENT_LOG,
    });

    expect(items).toMatchObject({
      openapi: expect.stringMatching(/^3\./),
      servers: [{ url: 'https://api.example.com' }],
    });
  });

  it('fetches URLs', async () => {
    const fetchText = jest.fn(async () => JSON.stringify(swagger).replace('item.json', '#/x'));

    await loadSpecSources({
      sources: { items: 'https://specs.example.com/items.json' },
      fetchText,
      log: SILENT_LOG,
    });

    expect(fetchText).toHaveBeenCalledWith('https://specs.example.com/items.json');
  });

  it('loads GraphQL sources with the endpoints their server answers on', async () => {
    await fs.writeFile(path.join(directory, 'schema.graphql'), 'type Query { item: String }');

    const { api } = await loadSpecSources({
      sources: { api: path.join(directory, 'schema.graphql') },
      formats: { api: 'graphql' },
      endpoints: { api: ['https://api.example.com/graphql'] },
      fetchText: notFetched,
      log: SILENT_LOG,
    });

    expect(api).toMatchObject({
      format: 'graphql',
      endpoints: ['https://api.example.com/graphql'],
      sdl: expect.stringContaining('item: String'),
    });
  });

  it.each([
    [
      'a GraphQL source without endpoints',
      { formats: { api: 'graphql' as const } },
      'GraphQL, MCP and JSON-RPC sources, and only they, take --endpoint',
    ],
    [
      'endpoints of an OpenAPI source',
      { endpoints: { api: ['https://api.example.com'] } },
      'GraphQL, MCP and JSON-RPC sources, and only they, take --endpoint',
    ],
    [
      'pages of a source that is no Markdown reference',
      { pages: { api: ['jobs/'] } },
      '--pages only applies to Markdown, Tenable.sc, Qualys, Microsoft Learn and JSON-RPC references',
    ],
    [
      'flags naming a source that was not given',
      { formats: { other: 'graphql' as const } },
      'there is no --source other',
    ],
  ])('rejects %s', async (_, options, message) => {
    await expect(
      loadSpecSources({
        sources: { api: 'https://specs.example.com/api.json' },
        ...options,
        fetchText: notFetched,
        log: SILENT_LOG,
      })
    ).rejects.toThrow(message);
  });
});
