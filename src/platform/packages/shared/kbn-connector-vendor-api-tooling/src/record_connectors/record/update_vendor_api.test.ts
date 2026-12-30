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
import { z } from '@kbn/zod/v4';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { parseManifest, serializeManifest } from '../../shared/common/manifest';
import type { UpdateVendorApiOptions } from './update_vendor_api_types';
import { updateVendorApi } from './update_vendor_api';

const BASE = 'https://api.example.com';
const SPEC_URL = 'https://specs.example.com/openapi.yaml';
const MODELS_URL = 'https://specs.example.com/models.yaml';

const specYaml = (version: string) => `
openapi: 3.0.3
info: { title: Example, version: '${version}' }
servers: [{ url: '${BASE}' }]
paths:
  /items:
    get:
      description: Lists items
      parameters: [{ name: page, in: query, schema: { type: integer } }]
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: { type: array, items: { $ref: 'models.yaml#/Item' } }
  /tags:
    get:
      responses:
        '200':
          description: ok
          content:
            application/json:
              schema: { type: array, items: { type: string } }
  /unused:
    get:
      responses: { '204': { description: none } }
components:
  schemas:
    Legacy: { type: object }
`;

const modelsYaml = `
Item:
  type: object
  properties: { name: { type: string } }
`;

// A captured document is loaded on its own, so it can't reference models.yaml.
const selfContainedSpecYaml = (version: string) =>
  specYaml(version).replace(
    "{ $ref: 'models.yaml#/Item' }",
    '{ type: object, properties: { name: { type: string } } }'
  );

const connector: ConnectorSpec = {
  metadata: {
    id: '.example',
    displayName: 'Example',
    description: 'Example',
    minimumLicense: 'enterprise',
    supportedFeatureIds: ['workflows'],
  },
  auth: { types: ['none'] },
  test: { enabled: false, handler: async () => ({}) },
  actions: {
    listItems: {
      scope: 'read',
      input: z.object({}),
      handler: async ({ client }) => (await client.get(`${BASE}/items`)).data,
    },
  },
};

const withLegacy: ConnectorSpec = {
  ...connector,
  actions: {
    ...connector.actions,
    legacy: {
      scope: 'read',
      input: z.object({}),
      handler: async ({ client }) => (await client.get(`${BASE}/legacy`)).data,
    },
  },
};

const withTags: ConnectorSpec = {
  ...connector,
  actions: {
    ...connector.actions,
    listTags: {
      scope: 'read',
      input: z.object({}),
      handler: async ({ client }) => (await client.get(`${BASE}/tags`)).data,
    },
  },
};

const itemsOperation = {
  source: 'main',
  method: 'get',
  path: '/items',
  pagination: { style: 'page', request: { pageParam: 'page' }, response: { itemsPath: '' } },
};

describe('updateVendorApi', () => {
  let directory: string;
  let documents: Record<string, string>;
  let fetched: string[];
  let warnings: string[];

  const update = (options: Partial<UpdateVendorApiOptions> = {}) =>
    updateVendorApi({
      connector,
      directory,
      fetchText: async (url) => {
        fetched.push(url);
        return documents[url];
      },
      now: () => new Date('2026-10-07T12:00:00.000Z'),
      log: { info: () => {}, warning: (message) => warnings.push(message) },
      ...options,
    });
  const readJson = async (file: string) =>
    JSON.parse(await fs.readFile(path.join(directory, file), 'utf8'));

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vendor-api-'));
    documents = { [SPEC_URL]: specYaml('1.0'), [MODELS_URL]: modelsYaml };
    fetched = [];
    warnings = [];
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('requires --source for a connector without a manifest', async () => {
    await expect(update()).rejects.toThrow('.example has no manifest.json yet');
  });

  it('fetches and bundles new sources, and writes the manifest and a projected snapshot', async () => {
    const result = await update({ sources: { main: SPEC_URL } });

    expect(result).toMatchObject({
      changed: ['snapshots/main.openapi.json', 'manifest.json'],
      problems: [],
    });
    expect(fetched).toEqual([SPEC_URL, MODELS_URL]);
    expect(await readJson('manifest.json')).toEqual({
      sources: {
        main: {
          format: 'openapi',
          url: SPEC_URL,
          apiVersion: '1.0',
          fetchedAt: '2026-10-07T12:00:00.000Z',
        },
      },
      operations: { listItems: [itemsOperation] },
    });
    const snapshot = await readJson('snapshots/main.openapi.json');
    expect(Object.keys(snapshot.paths)).toEqual(['/items']);
    expect(snapshot.paths['/items'].get.description).toBeUndefined();
    expect(snapshot.components.schemas.Item).toEqual(expect.objectContaining({ type: 'object' }));
  });

  it('records the sources an inspection added to the manifest, as fetched then', async () => {
    await fs.writeFile(
      path.join(directory, 'manifest.json'),
      JSON.stringify({
        sources: {
          main: {
            format: 'openapi',
            url: SPEC_URL,
            apiVersion: '0.9',
            fetchedAt: '2026-10-01T08:00:00.000Z',
          },
        },
        operations: {},
      })
    );

    const result = await update({ fetchedAt: () => new Date('2026-10-01T08:00:00.000Z') });

    expect(result.problems).toEqual([]);
    expect(fetched).toEqual([SPEC_URL, MODELS_URL]);
    expect(await readJson('manifest.json')).toEqual({
      sources: {
        main: {
          format: 'openapi',
          url: SPEC_URL,
          apiVersion: '1.0',
          fetchedAt: '2026-10-01T08:00:00.000Z',
        },
      },
      operations: { listItems: [itemsOperation] },
    });
  });

  it('records offline against the snapshots and changes nothing on a re-run', async () => {
    await update({ sources: { main: SPEC_URL } });
    fetched = [];

    expect(await update({ now: () => new Date('2027-01-01T00:00:00.000Z') })).toMatchObject({
      changed: [],
      problems: [],
    });
    expect(fetched).toEqual([]);
  });

  it('keeps fetchedAt while the snapshot is unchanged and updates it when it changes', async () => {
    await update({ sources: { main: SPEC_URL } });
    documents[SPEC_URL] = specYaml('1.1');

    const later = () => new Date('2027-01-01T00:00:00.000Z');
    expect((await update({ refresh: true, now: later })).changed).toEqual(['manifest.json']);
    expect((await readJson('manifest.json')).sources.main).toEqual(
      expect.objectContaining({ apiVersion: '1.1', fetchedAt: '2026-10-07T12:00:00.000Z' })
    );

    documents[MODELS_URL] = `${modelsYaml}  required: [name]\n`;
    await update({ refresh: true, now: later });
    expect((await readJson('manifest.json')).sources.main.fetchedAt).toBe(
      '2027-01-01T00:00:00.000Z'
    );
  });

  it('keeps the note written on a source', async () => {
    await update({ sources: { main: SPEC_URL } });
    const manifest = await readJson('manifest.json');
    manifest.sources.main.note = 'A test fixture the vendor generates from its API definitions';
    await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest));
    documents[SPEC_URL] = specYaml('1.1');

    await update({ refresh: true });
    expect((await readJson('manifest.json')).sources.main.note).toBe(
      'A test fixture the vendor generates from its API definitions'
    );
  });

  it('reports unmatched requests until the manifest explains them', async () => {
    await update({ sources: { main: SPEC_URL } });

    const { problems } = await update({ connector: withLegacy });
    expect(problems).toEqual([
      expect.stringContaining('legacy: GET /legacy matches no operation of any source'),
    ]);
    expect(problems[0]).toContain('rerun with --refresh');

    const manifest = await readJson('manifest.json');
    await fs.writeFile(
      path.join(directory, 'manifest.json'),
      JSON.stringify({
        ...manifest,
        unmatched: { legacy: [{ method: 'get', path: '/legacy', reason: 'Not documented' }] },
      })
    );
    expect((await update({ connector: withLegacy })).problems).toEqual([]);
    expect((await readJson('manifest.json')).unmatched).toEqual({
      legacy: [{ method: 'get', path: '/legacy', reason: 'Not documented' }],
    });
  });

  it('acknowledges unmatched requests by path template', async () => {
    await update({ sources: { main: SPEC_URL } });
    const legacyItem = { method: 'get', path: '/legacy/{id}', reason: 'Not documented' };
    const manifest = await readJson('manifest.json');
    await fs.writeFile(
      path.join(directory, 'manifest.json'),
      JSON.stringify({ ...manifest, unmatched: { legacyItem: [legacyItem] } })
    );
    const withLegacyItem: ConnectorSpec = {
      ...connector,
      actions: {
        ...connector.actions,
        legacyItem: {
          scope: 'read',
          input: z.object({ id: z.string() }),
          handler: async ({ client }, { id }) => (await client.get(`${BASE}/legacy/${id}`)).data,
        },
      },
    };

    expect((await update({ connector: withLegacyItem })).problems).toEqual([]);
    expect((await readJson('manifest.json')).unmatched).toEqual({ legacyItem: [legacyItem] });
  });

  it('proposes pagination for review once, then keeps what the manifest declares', async () => {
    await update({ sources: { main: SPEC_URL } });
    expect(warnings).toEqual([
      'main GET /items: proposed "pagination" from parameter and field names in manifest.json; review it',
    ]);

    const manifest = await readJson('manifest.json');
    const declared = {
      ...manifest,
      operations: { listItems: [{ ...itemsOperation, pagination: 'none' }] },
    };
    await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify(declared));
    warnings = [];

    expect((await update()).problems).toEqual([]);
    expect((await readJson('manifest.json')).operations).toEqual(declared.operations);
    expect(warnings).toEqual([]);
  });

  it('reports requests the spec rejects as problems', async () => {
    const invalid: ConnectorSpec = {
      ...connector,
      actions: {
        listItems: {
          scope: 'read',
          input: z.object({}),
          handler: async ({ client }) => (await client.get(`${BASE}/items?page=first`)).data,
        },
      },
    };

    const { problems } = await update({ connector: invalid, sources: { main: SPEC_URL } });

    expect(problems).toEqual([
      expect.stringMatching(/^listItems: GET .*\/items breaks the spec: /),
    ]);
  });

  it('reports operations the auth type requests too few OAuth scopes for, until an overlay corrects them', async () => {
    documents[SPEC_URL] = specYaml('1.0')
      .replace(
        `servers: [{ url: '${BASE}' }]`,
        `servers: [{ url: '${BASE}' }]\nsecurity: [{ oauth: [items:all, items:admin] }]`
      )
      .replace(
        'components:\n',
        `components:\n  securitySchemes:\n    oauth:\n      type: oauth2\n      flows: { clientCredentials: { tokenUrl: '${BASE}/token', scopes: {} } }\n`
      );
    const scoped: ConnectorSpec = {
      ...connector,
      auth: {
        types: [
          {
            type: 'oauth_client_credentials',
            defaults: { tokenUrl: `${BASE}/token`, scope: 'items:read' },
          },
        ],
      },
    };

    const { problems } = await update({ connector: scoped, sources: { main: SPEC_URL } });

    expect(problems).toEqual([
      "listItems: under auth type oauth_client_credentials, GET /items needs OAuth scopes the auth type doesn't request: Token was granted items:read, but the operation needs one of items:all items:admin; add one to the auth type's default \"scope\", or correct the spec's scopes in overlay.yaml",
    ]);

    await fs.writeFile(
      path.join(directory, 'overlay.yaml'),
      `
overlay: 1.0.0
info: { title: Example fixes, version: '1' }
actions:
  - target: $.security[?@.oauth]
    remove: true
  - target: $.security
    update:
      - oauth: [items:read]
`
    );

    expect((await update({ connector: scoped })).problems).toEqual([]);
  });

  it('reports an auth type that cannot be recorded as a problem, so no manifest lacks its operations', async () => {
    const twoAuthTypes: ConnectorSpec = { ...connector, auth: { types: ['none', 'unavailable'] } };

    const { problems } = await update({ connector: twoAuthTypes, sources: { main: SPEC_URL } });

    expect(problems).toEqual([
      expect.stringMatching(/^auth type unavailable can't be used against the contract emulator/),
    ]);
    expect(warnings.filter((warning) => warning.includes('auth type'))).toEqual([]);
  });

  it('records past operations whose schemas are broken, reporting the actions that call them', async () => {
    const broken = (yaml: string) =>
      yaml.replace(
        `schema: { type: array, items: { type: string } }`,
        `schema: { $ref: '#/components/schemas/Void' }`
      );
    documents[SPEC_URL] = broken(specYaml('1.0'));

    expect((await update({ sources: { main: SPEC_URL } })).problems).toEqual([]);
    expect(warnings).toContainEqual(
      expect.stringMatching(
        /^GET \/tags is left out of the emulator, as its schema in the spec is invalid/
      )
    );
    expect((await readJson('manifest.json')).operations).toEqual({ listItems: [itemsOperation] });

    const { problems } = await update({ connector: withTags, refresh: true });
    expect(problems).toEqual([
      expect.stringMatching(
        /^listTags: calls GET \/tags, whose schema in the spec is invalid \(response 200 application\/json\): .*Void.*; correct the spec in overlay\.yaml$/
      ),
    ]);
  });

  it('reports list-like operations it cannot propose pagination for', async () => {
    const { problems } = await update({ connector: withTags, sources: { main: SPEC_URL } });

    expect(problems).toEqual([
      'GET /tags (main) looks like it returns a collection, as it returns an array; declare its "pagination" in manifest.json, or "none" if it returns everything at once',
    ]);
  });

  it('records against the overlay but snapshots the vendor spec without it', async () => {
    await update({ sources: { main: SPEC_URL } });
    warnings = [];
    await fs.writeFile(
      path.join(directory, 'overlay.yaml'),
      `
overlay: 1.0.0
info: { title: Example fixes, version: '1' }
actions:
  - target: $.paths
    update:
      /legacy:
        get:
          responses: { '200': { description: ok } }
  - target: $.paths['/gone']
    remove: true
`
    );

    const { problems } = await update({ connector: withLegacy });

    expect(problems).toEqual([]);
    expect((await readJson('manifest.json')).operations.legacy).toEqual([
      { source: 'main', method: 'get', path: '/legacy' },
    ]);
    expect(Object.keys((await readJson('snapshots/main.openapi.json')).paths)).toEqual(['/items']);
  });

  describe('with an overlay action that matches nothing', () => {
    beforeEach(async () => {
      await update({ sources: { main: SPEC_URL } });
      warnings = [];
      await fs.writeFile(
        path.join(directory, 'overlay.yaml'),
        `
overlay: 1.0.0
info: { title: Example fixes, version: '1' }
actions:
  - target: $.paths['/gone']
    remove: true
`
      );
    });

    it('stays quiet offline, as the route may just be left out of the snapshot', async () => {
      await update();

      expect(warnings).toEqual([]);
    });

    it('warns with --refresh, as the vendor spec has been fetched', async () => {
      await update({ refresh: true });

      expect(warnings).toEqual([
        'overlay.yaml action 0 matches nothing in any source; the vendor may have fixed it',
      ]);
    });
  });

  describe('with a pinned source that says where newer versions are announced', () => {
    const V1 = 'https://specs.example.com/v1/openapi.yaml';
    const V2 = 'https://specs.example.com/v2/openapi.yaml';
    const NOTE = 'The vendor publishes a file per release and no URL for the latest.';
    const LATEST = { url: 'https://specs.example.com/releases', pattern: '/(v\\d+)/' };

    it('stays pinned, and keeps where to look, when it moves to the next version', async () => {
      for (const version of ['v1', 'v2']) {
        documents[`https://specs.example.com/${version}/openapi.yaml`] = documents[SPEC_URL];
        documents[`https://specs.example.com/${version}/models.yaml`] = documents[MODELS_URL];
      }
      await update({ sources: { main: V1 } });
      const manifest = await readJson('manifest.json');
      manifest.sources.main = {
        ...manifest.sources.main,
        pinned: true,
        note: NOTE,
        latest: LATEST,
      };
      await fs.writeFile(
        path.join(directory, 'manifest.json'),
        serializeManifest(parseManifest(JSON.stringify(manifest)))
      );

      await update({ sources: { main: V2 } });

      expect((await readJson('manifest.json')).sources.main).toMatchObject({
        url: V2,
        pinned: true,
        note: NOTE,
        latest: LATEST,
      });
    });
  });

  it('drops the pin, and where to look, when a capture replaces a pinned source', async () => {
    const V1 = 'https://specs.example.com/v1/openapi.yaml';
    documents[V1] = documents[SPEC_URL];
    documents['https://specs.example.com/v1/models.yaml'] = documents[MODELS_URL];
    await update({ sources: { main: V1 } });
    const manifest = await readJson('manifest.json');
    manifest.sources.main = {
      ...manifest.sources.main,
      pinned: true,
      note: 'The vendor publishes a file per release.',
      latest: { url: 'https://specs.example.com/releases', pattern: '/(v\\d+)/' },
    };
    await fs.writeFile(
      path.join(directory, 'manifest.json'),
      serializeManifest(parseManifest(JSON.stringify(manifest)))
    );

    await update({
      sources: { main: V1 },
      captures: { main: selfContainedSpecYaml('2.0') },
      notes: { main: 'Captured with credentials.' },
    });

    const { main } = (await readJson('manifest.json')).sources;
    expect(main).toMatchObject({ captured: true });
    expect(main.pinned).toBeUndefined();
    expect(main.latest).toBeUndefined();
  });

  describe('with a captured source', () => {
    const NOTE = 'The vendor only serves this spec to a request carrying credentials.';
    const writeManifest = (manifest: unknown) =>
      fs.writeFile(
        path.join(directory, 'manifest.json'),
        serializeManifest(parseManifest(JSON.stringify(manifest)))
      );

    beforeEach(async () => {
      await update({ sources: { main: SPEC_URL } });
      const manifest = await readJson('manifest.json');
      manifest.sources.main = { ...manifest.sources.main, captured: true, note: NOTE };
      await writeManifest(manifest);
      fetched = [];
      warnings = [];
    });

    it('keeps the snapshot it was captured into on --refresh, without fetching it', async () => {
      documents = {};

      const { changed, problems } = await update({ refresh: true });

      expect(problems).toEqual([]);
      expect(changed).toEqual([]);
      expect(fetched).toEqual([]);
      expect((await readJson('manifest.json')).sources.main).toMatchObject({
        captured: true,
        note: NOTE,
      });
    });

    it('refuses to point it somewhere else while its snapshot is the copy of the old URL', async () => {
      await expect(
        update({ sources: { main: 'https://specs.example.com/other.yaml' } })
      ).rejects.toThrow('main is captured from https://specs.example.com/openapi.yaml');

      expect((await readJson('manifest.json')).sources.main.url).toBe(SPEC_URL);
      expect(fetched).toEqual([]);
    });

    it('accepts the URL it already has, and refuses to change how it is read', async () => {
      await expect(update({ sources: { main: SPEC_URL } })).resolves.toMatchObject({ changed: [] });
      await expect(update({ pages: { main: ['api/'] } })).rejects.toThrow('main is captured');
    });

    it('is captured again from the document passed with --capture, without fetching it', async () => {
      const { changed } = await update({
        sources: { main: 'https://specs.example.com/other.yaml' },
        captures: { main: selfContainedSpecYaml('2.0') },
      });

      expect(fetched).toEqual([]);
      // The capture inlines the item schema the old snapshot referenced.
      expect(changed).toEqual(
        expect.arrayContaining(['manifest.json', 'snapshots/main.openapi.json'])
      );
      expect((await readJson('manifest.json')).sources.main).toMatchObject({
        url: 'https://specs.example.com/other.yaml',
        captured: true,
        apiVersion: '2.0',
        note: NOTE,
      });
    });

    it('is never fetched when its snapshot is missing, with or without --refresh', async () => {
      await fs.rm(path.join(directory, 'snapshots/main.openapi.json'));

      for (const refresh of [false, true]) {
        await expect(update({ refresh })).rejects.toThrow(
          'main is captured but has no snapshot; capture it again with --capture main=<file>'
        );
      }
      expect(fetched).toEqual([]);
    });

    it('only loads the document it was captured from', async () => {
      await expect(update({ captures: { main: specYaml('2.0') } })).rejects.toThrow(
        `main is captured from one document, but loading it also needs ${MODELS_URL}`
      );
      expect(fetched).toEqual([]);
    });
    it('still judges the overlay of the OpenAPI sources it sits next to', async () => {
      // A captured MCP source can't match an overlay action, so it can't hide that one is stale.
      const manifest = await readJson('manifest.json');
      manifest.sources.main = { ...manifest.sources.main, captured: undefined, note: undefined };
      manifest.sources.tools = {
        format: 'mcp',
        url: 'https://specs.example.com/tools.json',
        endpoints: ['https://mcp.example.com/mcp'],
        captured: true,
        note: NOTE,
        fetchedAt: '2026-10-07T12:00:00.000Z',
      };
      await writeManifest(manifest);
      await fs.writeFile(
        path.join(directory, 'snapshots/tools.mcp.json'),
        JSON.stringify({ tools: [{ name: 'search', inputSchema: { type: 'object' } }] })
      );
      await fs.writeFile(
        path.join(directory, 'overlay.yaml'),
        `
overlay: 1.0.0
info: { title: Example fixes, version: '1' }
actions:
  - target: $.paths['/gone']
    remove: true
`
      );

      await update({ refresh: true });

      expect(warnings).toEqual([
        'overlay.yaml action 0 matches nothing in any source; the vendor may have fixed it',
      ]);
    });
  });

  describe('capturing a source', () => {
    beforeEach(async () => {
      await update({ sources: { main: SPEC_URL } });
      fetched = [];
    });

    it('marks it captured, with the note passed alongside', async () => {
      await update({
        captures: { main: selfContainedSpecYaml('2.0') },
        notes: { main: 'Fetched with an API token from a trial account.' },
      });

      expect(fetched).toEqual([]);
      expect((await readJson('manifest.json')).sources.main).toMatchObject({
        captured: true,
        apiVersion: '2.0',
        note: 'Fetched with an API token from a trial account.',
      });
    });

    it('needs a note saying what capturing it took', async () => {
      await expect(update({ captures: { main: selfContainedSpecYaml('2.0') } })).rejects.toThrow(
        '--capture marks main captured, which needs a note saying what capturing it took; pass --note main="..."'
      );
    });

    it('does not take the note of a source that was not captured', async () => {
      const manifest = await readJson('manifest.json');
      manifest.sources.main.note = 'Pinned to the 2026 release.';
      await fs.writeFile(
        path.join(directory, 'manifest.json'),
        serializeManifest(parseManifest(JSON.stringify(manifest)))
      );

      await expect(update({ captures: { main: selfContainedSpecYaml('2.0') } })).rejects.toThrow(
        '--capture marks main captured, which needs a note'
      );
    });

    it('does not capture a Markdown reference, which is read page by page', async () => {
      await expect(
        update({
          formats: { main: 'brave-markdown' },
          captures: { main: '# Reference' },
          notes: { main: 'Captured.' },
        })
      ).rejects.toThrow('main is a Markdown reference');
      expect(fetched).toEqual([]);
    });

    it.each(['tenable-sc-html', 'qualys-reference-html'] as const)(
      'does not capture a %s reference, which is read a page per operation',
      async (format) => {
        await expect(
          update({
            formats: { main: format },
            captures: { main: '<html></html>' },
            notes: { main: 'Captured.' },
          })
        ).rejects.toThrow('main is a Tenable.sc or Qualys reference');
        expect(fetched).toEqual([]);
      }
    );

    it('only captures a source the manifest or --source names', async () => {
      await expect(
        update({ captures: { other: specYaml('2.0') }, notes: { other: 'Captured.' } })
      ).rejects.toThrow('there is no source "other"');
    });
  });

  it('keeps the components that overlay updates reference in the snapshot', async () => {
    await update({ sources: { main: SPEC_URL } });
    await fs.writeFile(
      path.join(directory, 'overlay.yaml'),
      `
overlay: 1.0.0
info: { title: Example fixes, version: '1' }
actions:
  - target: $.paths
    update:
      /legacy:
        get:
          responses:
            '200':
              description: ok
              content:
                application/json:
                  schema: { $ref: '#/components/schemas/Legacy' }
`
    );

    expect((await update({ connector: withLegacy, refresh: true })).problems).toEqual([]);
    expect((await readJson('snapshots/main.openapi.json')).components.schemas.Legacy).toEqual({
      type: 'object',
    });
    expect(await update({ connector: withLegacy })).toMatchObject({ changed: [], problems: [] });
  });

  it('keeps the webhooks event fixtures name in the snapshot, and reports those it lacks', async () => {
    documents[SPEC_URL] = `${specYaml('1.0')}
    Event: { type: object, required: [id], properties: { id: { type: string } } }
x-webhooks:
  item-created:
    post:
      description: An item was created
      requestBody:
        content:
          application/json:
            schema: { $ref: '#/components/schemas/Event' }
      responses: { '200': { description: ok } }
  item-deleted:
    post:
      responses: { '200': { description: ok } }
`;
    await fs.writeFile(
      path.join(directory, 'events.json'),
      JSON.stringify({
        events: {
          created: { emits: [], body: {}, webhook: { source: 'main', name: 'item-created' } },
          renamed: { emits: [], body: {}, webhook: { source: 'main', name: 'item-renamed' } },
          elsewhere: { emits: [], body: {}, webhook: { source: 'other', name: 'item-created' } },
        },
      })
    );

    const { problems } = await update({ sources: { main: SPEC_URL } });
    const snapshot = await readJson('snapshots/main.openapi.json');

    expect(problems).toEqual([
      'events.json: main describes no webhook item-renamed',
      'events.json: webhook item-created names other, which is no OpenAPI source of manifest.json',
    ]);
    expect(snapshot['x-webhooks']).toEqual({
      'item-created': {
        post: {
          requestBody: {
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/Event' } },
            },
          },
          responses: { '200': {} },
        },
      },
    });
    expect(snapshot.components.schemas.Event).toMatchObject({ required: ['id'] });
    expect(snapshot.components.schemas.Legacy).toBeUndefined();
    expect((await update()).changed).toEqual([]);
  });

  it('reports what would change in check mode without writing', async () => {
    await update({ sources: { main: SPEC_URL } });
    await fs.writeFile(path.join(directory, 'snapshots/old.openapi.json'), '{}');

    const before = await fs.readFile(path.join(directory, 'manifest.json'), 'utf8');
    const result = await update({ connector: withLegacy, check: true });

    expect(result.changed).toEqual(['manifest.json', 'snapshots/old.openapi.json']);
    expect(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8')).toBe(before);
    expect(await fs.readdir(path.join(directory, 'snapshots'))).toContain('old.openapi.json');
  });

  it('converts Google Discovery documents to OpenAPI before bundling them', async () => {
    const discoveryUrl = 'https://api.example.com/$discovery/rest?version=v1';
    documents[discoveryUrl] = JSON.stringify({
      kind: 'discovery#restDescription',
      title: 'Example',
      version: 'v1',
      rootUrl: `${BASE}/`,
      servicePath: '',
      schemas: { Item: { id: 'Item', type: 'object', properties: { name: { type: 'string' } } } },
      resources: {
        items: {
          methods: {
            list: {
              id: 'example.items.list',
              path: 'items',
              httpMethod: 'GET',
              response: { $ref: 'Item' },
            },
          },
        },
      },
    });

    expect(await update({ sources: { main: discoveryUrl } })).toMatchObject({
      changed: ['snapshots/main.openapi.json', 'manifest.json'],
      problems: [],
    });
    expect(fetched).toEqual([discoveryUrl]);
    expect((await readJson('manifest.json')).sources.main).toEqual(
      expect.objectContaining({ format: 'discovery', apiVersion: 'v1' })
    );
    const snapshot = await readJson('snapshots/main.openapi.json');
    expect(snapshot.openapi).toBe('3.0.3');
    expect(snapshot.paths['/items'].get.operationId).toBe('example.items.list');
    expect((await update()).changed).toEqual([]);
  });

  describe('Markdown references', () => {
    const LLMS_URL = 'https://docs.search.example.com/llms.txt';
    const SEARCH_PAGE = 'https://docs.search.example.com/api-reference/web/search.md';
    const SEARCH_BASE = 'https://api.search.example.com/res';
    const PARAMETERS = [
      '| Name | Location | Type | Required | Constraints | Description |',
      '|------|----------|------|----------|-------------|-------------|',
    ];
    const searchPage = [
      '# Search',
      '',
      '`GET` `/v1/web/search`',
      '',
      `**Base URL:** \`${SEARCH_BASE}\``,
      '',
      '## Query Parameters',
      '',
      ...PARAMETERS,
      '| `q` | query | string | Yes |  | The search query. |',
      '',
      '## Responses',
      '',
      '### 200',
      'Successful Response',
      '',
      '| Field | Type | Description |',
      '|-------|------|-------------|',
      '| `type` | string |  |',
    ].join('\n');

    const searcher: ConnectorSpec = {
      ...connector,
      actions: {
        search: {
          scope: 'read',
          input: z.object({ q: z.string().min(1).max(400) }),
          handler: async ({ client }, { q }) =>
            (await client.get(`${SEARCH_BASE}/v1/web/search`, { params: { q } })).data,
        },
      },
    };

    beforeEach(() => {
      documents[LLMS_URL] = [
        '# Search API',
        '- [Web search](api-reference/web/search.md)',
        '- [Guide](guides/quickstart.md)',
      ].join('\n');
      documents[SEARCH_PAGE] = searchPage;
    });

    it('fetches the pages an llms.txt index links to, and keeps the format and pages in the manifest', async () => {
      const result = await update({
        connector: searcher,
        sources: { search: LLMS_URL },
        formats: { search: 'brave-markdown' },
        pages: { search: ['api-reference/'] },
      });

      expect(result).toMatchObject({
        changed: ['snapshots/search.openapi.json', 'manifest.json'],
        problems: [],
      });
      expect(fetched).toEqual([LLMS_URL, SEARCH_PAGE]);
      expect(await readJson('manifest.json')).toEqual({
        sources: {
          search: {
            format: 'brave-markdown',
            url: LLMS_URL,
            pages: ['api-reference/'],
            fetchedAt: '2026-10-07T12:00:00.000Z',
          },
        },
        operations: { search: [{ source: 'search', method: 'get', path: '/v1/web/search' }] },
      });
      const snapshot = await readJson('snapshots/search.openapi.json');
      expect(snapshot.servers).toEqual([{ url: SEARCH_BASE }]);
      expect(Object.keys(snapshot.paths)).toEqual(['/v1/web/search']);
    });

    it('re-records offline against the snapshot, and refreshes from the manifest without flags', async () => {
      await update({
        connector: searcher,
        sources: { search: LLMS_URL },
        formats: { search: 'brave-markdown' },
        pages: { search: ['api-reference/'] },
      });
      fetched = [];

      expect(await update({ connector: searcher })).toMatchObject({ changed: [], problems: [] });
      expect(fetched).toEqual([]);
      expect(await update({ connector: searcher, refresh: true })).toMatchObject({
        changed: [],
        problems: [],
      });
      expect(fetched).toEqual([LLMS_URL, SEARCH_PAGE]);
    });

    it('refuses --pages for a source that is not a Markdown reference', async () => {
      await expect(
        update({ sources: { main: SPEC_URL }, pages: { main: ['api/'] } })
      ).rejects.toThrow(
        'main: --pages only applies to Markdown, Tenable.sc and Qualys references; pass --format'
      );
    });

    it('refuses --format and --pages for a source that does not exist', async () => {
      await expect(
        update({ sources: { main: SPEC_URL }, formats: { other: 'brave-markdown' } })
      ).rejects.toThrow('there is no source "other"');
    });
  });

  it('removes snapshots of sources that are gone', async () => {
    await update({ sources: { main: SPEC_URL } });
    await fs.writeFile(path.join(directory, 'snapshots/old.openapi.json'), '{}');

    expect((await update()).changed).toEqual(['snapshots/old.openapi.json']);
    expect(await fs.readdir(path.join(directory, 'snapshots'))).toEqual(['main.openapi.json']);
  });
});
