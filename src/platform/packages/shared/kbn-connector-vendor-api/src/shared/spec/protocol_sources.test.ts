/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildSchema, introspectionFromSchema } from 'graphql';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { z } from '@kbn/zod/v4';
import type { ConnectorSpec } from '@kbn/connector-specs';
import { callToolJson } from '@kbn/connector-specs/server';
import { detectDrift } from '../../drift_checking/detect_drift';
import { parseManifest } from '../common/manifest';
import {
  GRAPHQL_ENDPOINT,
  GRAPHQL_SPEC_URL,
  graphQLSpec,
  MCP_ENDPOINT,
  MCP_SPEC_URL,
  mcpSpec,
  project,
  sdl,
  tools,
} from './__fixtures__/protocol_fixtures';
import { loadProtocolSpec, parseProtocolSnapshot, projectProtocolSpec } from './protocol_sources';
import { updateVendorApi } from '../../record_connectors/record/update_vendor_api';

describe('protocol sources', () => {
  describe('loadProtocolSpec', () => {
    it('reads GraphQL from SDL or an introspection result', async () => {
      const introspection = JSON.stringify({
        data: introspectionFromSchema(buildSchema('type Query { hello: String }')),
      });
      const load = (text: string) =>
        loadProtocolSpec({
          url: GRAPHQL_SPEC_URL,
          fetchText: async () => text,
          format: 'graphql',
          endpoints: [GRAPHQL_ENDPOINT],
        });

      expect(await load('type Query { hello: String }')).toEqual({
        format: 'graphql',
        sdl: 'type Query {\n  hello: String\n}',
        endpoints: [GRAPHQL_ENDPOINT],
      });
      expect((await load(introspection)).format).toBe('graphql');
      await expect(load('{ "error": "unauthorized" }')).rejects.toThrow(/not an introspection/);
    });

    it('reads MCP from a tools/list result, wrapped in JSON-RPC or not', async () => {
      const load = (value: unknown) =>
        loadProtocolSpec({
          url: MCP_SPEC_URL,
          fetchText: async () => JSON.stringify(value),
          format: 'mcp',
          endpoints: [MCP_ENDPOINT],
        });

      expect(await load({ tools })).toEqual(mcpSpec);
      expect(await load({ jsonrpc: '2.0', id: 1, result: { tools } })).toEqual(mcpSpec);
      await expect(load({ tools: [{ name: 'no schema' }] })).rejects.toThrow(/tools\/list/);
    });

    it('assembles MCP tools from a document per tool, for a server that lists none', async () => {
      const documents: Record<string, unknown> = Object.fromEntries(
        tools.map((tool) => [new URL(`${tool.name}.json`, MCP_SPEC_URL).href, tool])
      );
      const load = (names: readonly string[]) =>
        loadProtocolSpec({
          url: MCP_SPEC_URL,
          fetchText: async (url: string) => {
            const document = documents[url];
            if (document === undefined) {
              throw new Error(`404 Not Found: ${url}`);
            }
            return JSON.stringify(document);
          },
          format: 'mcp',
          endpoints: [MCP_ENDPOINT],
          tools: names,
        });

      expect(await load(tools.map((tool) => `${tool.name}.json`))).toEqual(mcpSpec);
      // A tool the vendor stopped publishing fails the source instead of shrinking the snapshot.
      await expect(load(['gone.json'])).rejects.toThrow(/404 Not Found/);
    });
  });

  describe('projectProtocolSpec', () => {
    it('keeps the GraphQL root fields used and what they reach, without documentation', () => {
      const projected = projectProtocolSpec(graphQLSpec, ['query board']);

      expect(projected).toContain('board(filter: BoardFilter, id: ID!): Board');
      expect(projected).toContain('union Owner = Person | Team');
      expect(projected).toContain('type Person');
      expect(projected).toContain('input BoardFilter');
      expect(projected).toContain('enum State');
      for (const left of [
        'unused',
        'Unused',
        'Mutation',
        'Subscription',
        'The queries',
        '@internal',
      ]) {
        expect(projected).not.toContain(left);
      }
    });

    it('keeps the types that implement an interface a field returns', () => {
      const projected = project(
        'type Query { node: Node, other: Other } interface Node { id: ID! } type Card implements Node { id: ID! } type Other { id: ID! }',
        ['query node']
      );

      expect(projected).toContain('type Card implements Node');
      expect(projected).not.toContain('Other');
    });

    it('keeps a query field when only mutations are used, so the schema stays valid', () => {
      const projected = projectProtocolSpec(graphQLSpec, ['mutation createBoard']);

      expect(() => buildSchema(projected)).not.toThrow();
      expect(projected).toContain('createBoard(name: String!): Board');
      expect(projected).toContain('board(filter: BoardFilter, id: ID!): Board');
    });

    it('keeps a root type whole when a result field reaches it', () => {
      const projected = project(
        'type Query { board: Board, other: String } type Board { parent: Query } type Mutation { create: String }',
        ['query board']
      );

      expect(projected).toContain('other: String');
      expect(projected).not.toContain('Mutation');
    });

    it('expands an interface only when a field returns it, not when a type implements it', () => {
      const relay = `
        type Query { board: Board, node: Node }
        interface Node { id: ID! }
        type Board implements Node { id: ID! }
        type Card implements Node { id: ID! }
      `;

      const viaImplements = project(relay, ['query board']);
      expect(viaImplements).toContain('interface Node');
      expect(viaImplements).not.toContain('type Card');
      expect(() => buildSchema(viaImplements)).not.toThrow();
      expect(project(relay, ['query node'])).toContain('type Card');
    });

    it('expands an interface a kept type implements when a later field returns it', () => {
      const projected = project(
        `
        type Query { board: Board }
        interface Node { id: ID! }
        type Board implements Node { id: ID!, parent: Node }
        type Card implements Node { id: ID! }
      `,
        ['query board']
      );

      expect(projected).toContain('type Card');
    });

    it('keeps directives operations can use, with their argument types, and drops the others', () => {
      const projected = project(
        `
        directive @cost(weight: Weight) on FIELD
        directive @internal on FIELD_DEFINITION
        type Query { board: String, other: Other }
        input Weight { value: Int }
        type Other { id: ID }
      `,
        ['query board']
      );

      expect(projected).toContain('directive @cost(weight: Weight) on FIELD');
      expect(projected).toContain('input Weight');
      expect(projected).not.toContain('@internal');
      expect(projected).not.toContain('Other');
      expect(() => buildSchema(projected)).not.toThrow();
    });

    it('keeps names in JSON Schema maps that look like documentation', () => {
      const inputSchema = {
        type: 'object',
        dependentRequired: { description: ['title'], title: ['description'] },
        dependencies: { $comment: ['title'], examples: { required: ['title'] } },
      };

      const { tools: projected } = JSON.parse(
        projectProtocolSpec({ ...mcpSpec, tools: [{ name: 'search', inputSchema }] }, ['search'])
      );

      expect(projected[0].inputSchema).toEqual(inputSchema);
    });

    it('is stable when projected again', () => {
      const projected = projectProtocolSpec(graphQLSpec, ['query board']);

      expect(project(projected, ['query board'])).toBe(projected);
    });

    it('keeps the MCP tools used, with documentation stripped but properties intact', () => {
      const { tools: projected } = JSON.parse(projectProtocolSpec(mcpSpec, ['tools/call search']));

      expect(projected).toEqual([
        {
          name: 'search',
          inputSchema: {
            type: 'object',
            required: ['query'],
            properties: {
              query: { type: 'string' },
              description: { type: 'string' },
              mode: { type: 'string', enum: ['fast', 'full'], default: 'fast' },
            },
          },
          outputSchema: {
            type: 'object',
            required: ['total'],
            properties: {
              total: { type: 'integer' },
              kind: { type: 'string', enum: ['file'] },
            },
          },
          annotations: { readOnlyHint: true },
        },
      ]);
    });

    it('leaves out a readOnlyHint that is not true', () => {
      const { tools: projected } = JSON.parse(
        projectProtocolSpec(
          {
            ...mcpSpec,
            tools: [
              {
                name: 'search',
                inputSchema: { type: 'object' },
                annotations: { readOnlyHint: false },
              },
            ],
          },
          ['tools/call search']
        )
      );

      expect(projected).toEqual([{ name: 'search', inputSchema: { type: 'object' } }]);
    });

    it('reads its own MCP snapshots back', () => {
      const snapshot = projectProtocolSpec(mcpSpec, ['tools/call search']);

      expect(
        projectProtocolSpec(parseProtocolSnapshot('mcp', snapshot, [MCP_ENDPOINT]), ['search'])
      ).toBe(snapshot);
    });
  });

  describe('recording and drift', () => {
    const graphQLConnector: ConnectorSpec = {
      metadata: {
        id: '.graphql_example',
        displayName: 'Example',
        description: 'Example',
        minimumLicense: 'enterprise',
        supportedFeatureIds: ['workflows'],
      },
      auth: { types: ['none'] },
      test: { enabled: false, handler: async () => ({}) },
      actions: {
        getBoard: {
          scope: 'read',
          input: z.object({}),
          handler: async ({ client }) =>
            (
              await client.post(GRAPHQL_ENDPOINT, {
                query: 'query { board(id: "1") { id state } }',
              })
            ).data,
        },
        createBoard: {
          scope: 'write',
          input: z.object({}),
          handler: async ({ client }) =>
            (
              await client.post(GRAPHQL_ENDPOINT, {
                query: 'mutation { createBoard(name: "x") { id } }',
              })
            ).data,
        },
      },
    };

    const mcpConnector: ConnectorSpec = {
      ...graphQLConnector,
      metadata: { ...graphQLConnector.metadata, id: '.mcp_example' },
      schema: z.object({ serverUrl: z.string().default(MCP_ENDPOINT) }),
      actions: {
        search: {
          scope: 'read',
          input: z.object({}),
          handler: async (ctx) => callToolJson(ctx, 'search', { query: 'x' }),
        },
      },
    };

    let directory: string;
    let documents: Record<string, string>;
    const log = { info: () => {}, warning: () => {} };
    const now = () => new Date('2026-11-04T00:00:00.000Z');
    const fetchText = async (url: string) => documents[url];
    const noDiff = async () => {
      throw new Error('oasdiff classifies OpenAPI specs only');
    };

    const recordGraphQL = (flags: { refresh?: boolean } = {}) =>
      updateVendorApi({
        connector: graphQLConnector,
        directory,
        sources: flags.refresh ? {} : { main: GRAPHQL_SPEC_URL },
        formats: flags.refresh ? {} : { main: 'graphql' },
        endpoints: flags.refresh ? {} : { main: [GRAPHQL_ENDPOINT] },
        refresh: flags.refresh,
        fetchText,
        now,
        log,
      });

    const recordMcp = () =>
      updateVendorApi({
        connector: mcpConnector,
        directory,
        sources: { main: MCP_SPEC_URL },
        formats: { main: 'mcp' },
        endpoints: { main: [MCP_ENDPOINT] },
        fetchText,
        now,
        log,
      });

    // Only what a re-record would write and complain about; the rest of the result is the run's.
    const offlineCheck = async (connector: ConnectorSpec) => {
      const { changed, problems } = await updateVendorApi({
        connector,
        directory,
        check: true,
        fetchText: async (url) => {
          throw new Error(`Tried to fetch ${url}`);
        },
        now,
        log,
      });
      return { changed, problems };
    };

    beforeEach(async () => {
      directory = await fs.mkdtemp(path.join(os.tmpdir(), 'protocol-sources-'));
      documents = { [GRAPHQL_SPEC_URL]: sdl, [MCP_SPEC_URL]: JSON.stringify({ tools }) };
    });

    afterEach(async () => {
      await fs.rm(directory, { recursive: true, force: true });
    });

    const manifestOf = async () =>
      parseManifest(await fs.readFile(path.join(directory, 'manifest.json'), 'utf8'));

    it('records a GraphQL connector, and re-records it offline without changes', async () => {
      const { changed, problems } = await recordGraphQL();
      const manifest = await manifestOf();

      expect(problems).toEqual([]);
      expect([...changed].sort()).toEqual([
        'manifest.json',
        path.join('snapshots', 'main.graphql'),
      ]);
      expect(manifest.sources.main).toMatchObject({
        format: 'graphql',
        url: GRAPHQL_SPEC_URL,
        endpoints: [GRAPHQL_ENDPOINT],
      });
      expect(manifest.operations).toEqual({
        createBoard: [{ source: 'main', name: 'mutation createBoard' }],
        getBoard: [{ source: 'main', name: 'query board' }],
      });
      expect(await offlineCheck(graphQLConnector)).toEqual({ changed: [], problems: [] });
    });

    it('records an MCP connector, and re-records it offline without changes', async () => {
      const { changed, problems } = await recordMcp();
      const manifest = await manifestOf();

      expect(problems).toEqual([]);
      expect([...changed].sort()).toEqual([
        'manifest.json',
        path.join('snapshots', 'main.mcp.json'),
      ]);
      expect(manifest.operations).toEqual({
        search: [{ source: 'main', name: 'tools/call search' }],
      });
      expect(await offlineCheck(mcpConnector)).toEqual({ changed: [], problems: [] });
    });

    it('captures an MCP connector from a tools/list document, without a manifest or a fetch', async () => {
      const neverFetch = async (url: string): Promise<string> => {
        throw new Error(`Tried to fetch ${url}`);
      };

      const { changed, problems } = await updateVendorApi({
        connector: mcpConnector,
        directory,
        sources: { main: MCP_SPEC_URL },
        formats: { main: 'mcp' },
        endpoints: { main: [MCP_ENDPOINT] },
        captures: { main: JSON.stringify({ tools }) },
        notes: { main: 'tools/list called with a developer token.' },
        fetchText: neverFetch,
        now,
        log,
      });

      expect(problems).toEqual([]);
      expect([...changed].sort()).toEqual([
        'manifest.json',
        path.join('snapshots', 'main.mcp.json'),
      ]);
      expect((await manifestOf()).sources.main).toMatchObject({
        format: 'mcp',
        url: MCP_SPEC_URL,
        endpoints: [MCP_ENDPOINT],
        captured: true,
        note: 'tools/list called with a developer token.',
      });
      expect((await manifestOf()).operations).toEqual({
        search: [{ source: 'main', name: 'tools/call search' }],
      });
      // The snapshot is usable on its own: offline and on a refresh, nothing is fetched.
      expect(await offlineCheck(mcpConnector)).toEqual({ changed: [], problems: [] });
      await expect(
        updateVendorApi({
          connector: mcpConnector,
          directory,
          refresh: true,
          fetchText: neverFetch,
          now,
          log,
        })
      ).resolves.toMatchObject({ changed: [], problems: [] });
    });

    it('keeps the tool documents of an MCP source in the manifest, and reads them again on a refresh', async () => {
      const TOOLS_URL = 'https://specs.example.com/tools/';
      documents = Object.fromEntries(
        tools.map((tool) => [new URL(`${tool.name}.json`, TOOLS_URL).href, JSON.stringify(tool)])
      );
      const toolDocuments = tools.map((tool) => `${tool.name}.json`);

      const { problems } = await updateVendorApi({
        connector: mcpConnector,
        directory,
        sources: { main: TOOLS_URL },
        formats: { main: 'mcp' },
        endpoints: { main: [MCP_ENDPOINT] },
        tools: { main: toolDocuments },
        fetchText,
        now,
        log,
      });

      expect(problems).toEqual([]);
      expect((await manifestOf()).sources.main).toMatchObject({
        url: TOOLS_URL,
        tools: toolDocuments,
      });

      // Without flags, a refresh reads the documents the manifest lists, not the source's own URL.
      const refreshed: string[] = [];
      const { changed } = await updateVendorApi({
        connector: mcpConnector,
        directory,
        refresh: true,
        fetchText: async (url) => {
          refreshed.push(url);
          return documents[url];
        },
        now,
        log,
      });
      expect(changed).toEqual([]);
      expect(refreshed.sort()).toEqual(
        toolDocuments.map((document) => new URL(document, TOOLS_URL).href).sort()
      );
      expect(refreshed).not.toContain(TOOLS_URL);
      expect((await manifestOf()).sources.main.tools).toEqual(toolDocuments);
    });

    it('refuses --tool for a source that is not MCP', async () => {
      await expect(
        updateVendorApi({
          connector: graphQLConnector,
          directory,
          sources: { main: GRAPHQL_SPEC_URL },
          formats: { main: 'graphql' },
          endpoints: { main: [GRAPHQL_ENDPOINT] },
          tools: { main: ['a.json'] },
          fetchText,
          now,
          log,
        })
      ).rejects.toThrow('--tool only applies to MCP sources');
    });

    it('needs endpoints for a GraphQL or MCP source, and only for those', async () => {
      const record = (formats: Record<string, 'graphql'>, endpoints: Record<string, string[]>) =>
        updateVendorApi({
          connector: graphQLConnector,
          directory,
          sources: { main: GRAPHQL_SPEC_URL },
          formats,
          endpoints,
          fetchText,
          now,
          log,
        });

      await expect(record({ main: 'graphql' }, {})).rejects.toThrow(/needs --endpoint/);
      await expect(record({}, { main: [GRAPHQL_ENDPOINT] })).rejects.toThrow(
        /--endpoint only applies/
      );
    });

    it('flags a read action that calls a GraphQL mutation or an unmarked MCP tool', async () => {
      const readWrites: ConnectorSpec = {
        ...graphQLConnector,
        actions: {
          createBoard: { ...graphQLConnector.actions.createBoard, scope: 'read' },
        },
      };
      const { problems } = await updateVendorApi({
        connector: readWrites,
        directory,
        sources: { main: GRAPHQL_SPEC_URL },
        formats: { main: 'graphql' },
        endpoints: { main: [GRAPHQL_ENDPOINT] },
        fetchText,
        now,
        log,
      });

      expect(problems).toEqual([expect.stringContaining("has scope 'read' but sent POST")]);
    });

    it('accepts a listed query for a read action that calls a mutation', async () => {
      const readWrites: ConnectorSpec = {
        ...graphQLConnector,
        actions: {
          createBoard: { ...graphQLConnector.actions.createBoard, scope: 'read' },
        },
      };
      await fs.writeFile(
        path.join(directory, 'fixtures.json'),
        JSON.stringify({ createBoard: { queries: [{ name: 'mutation createBoard' }] } })
      );
      const { problems } = await updateVendorApi({
        connector: readWrites,
        directory,
        sources: { main: GRAPHQL_SPEC_URL },
        formats: { main: 'graphql' },
        endpoints: { main: [GRAPHQL_ENDPOINT] },
        fetchText,
        now,
        log,
      });

      expect(problems).toEqual([]);
    });

    it('reports nothing when the GraphQL source only changes outside what is used', async () => {
      await recordGraphQL();
      documents[GRAPHQL_SPEC_URL] = sdl.replace('type Unused {', 'type Unused {\n  more: Int');

      const drift = await detectDrift({
        connector: graphQLConnector,
        directory,
        fetchText,
        now,
        log,
        diff: noDiff,
      });

      expect(drift).toMatchObject({
        sources: { main: { status: 'unchanged' } },
        verdict: 'healthy',
        outcome: 'none',
      });
    });

    it('wants a refresh for a new GraphQL field, without touching the committed files', async () => {
      await recordGraphQL();
      const before = await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8');
      documents[GRAPHQL_SPEC_URL] = sdl.replace(
        'owner: Owner\n  state: State\n}',
        'owner: Owner\n  state: State\n  name: String\n}'
      );

      const drift = await detectDrift({
        connector: graphQLConnector,
        directory,
        fetchText,
        now,
        log,
        diff: noDiff,
      });

      expect(drift.outcome).toBe('refresh');
      expect(drift.verdict).toBe('healthy');
      // A change is reported per root field that reaches it, in oasdiff's terms and by coordinate.
      expect(drift.sources.main.changes).toEqual([
        expect.objectContaining({
          kind: 'non-breaking',
          id: 'response-optional-property-added',
          operation: 'MUTATION createBoard',
          coordinate: 'Board.name',
        }),
        expect.objectContaining({
          kind: 'non-breaking',
          id: 'response-optional-property-added',
          operation: 'QUERY board',
          coordinate: 'Board.name',
        }),
      ]);
      expect(await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8')).toBe(
        before
      );
    });

    it('files an issue when a field the connector selects is removed from GraphQL', async () => {
      await recordGraphQL();
      documents[GRAPHQL_SPEC_URL] = sdl.replace('  state: State\n}\n\nunion', '}\n\nunion');

      const drift = await detectDrift({
        connector: graphQLConnector,
        directory,
        fetchText,
        now,
        log,
        diff: noDiff,
      });

      expect(drift.verdict).toBe('vendor-drift');
      expect(drift.outcome).toBe('issue');
      expect(drift.sources.main.changes).toContainEqual(
        expect.objectContaining({
          kind: 'breaking',
          id: 'response-property-removed',
          operation: 'QUERY board',
          coordinate: 'Board.state',
        })
      );
    });

    it('files an issue when an MCP tool gains a required input the connector omits', async () => {
      await recordMcp();
      const [search, ...others] = tools;
      documents[MCP_SPEC_URL] = JSON.stringify({
        tools: [
          {
            ...search,
            inputSchema: {
              ...search.inputSchema,
              required: ['query', 'mode'],
            },
          },
          ...others,
        ],
      });

      const drift = await detectDrift({
        connector: mcpConnector,
        directory,
        fetchText,
        now,
        log,
        diff: noDiff,
      });

      expect(drift.verdict).toBe('vendor-drift');
      expect(drift.outcome).toBe('issue');
      expect(drift.sources.main.changes).toContainEqual(
        expect.objectContaining({ kind: 'breaking', id: 'mcp-input-required-changed' })
      );
    });

    const recordQuery = async (schema: string, query: string) => {
      documents[GRAPHQL_SPEC_URL] = schema;
      const connector: ConnectorSpec = {
        ...graphQLConnector,
        actions: {
          run: {
            scope: 'read',
            input: z.object({}),
            handler: async ({ client }) => (await client.post(GRAPHQL_ENDPOINT, { query })).data,
          },
        },
      };
      const recorded = await updateVendorApi({
        connector,
        directory,
        sources: { main: GRAPHQL_SPEC_URL },
        formats: { main: 'graphql' },
        endpoints: { main: [GRAPHQL_ENDPOINT] },
        fetchText,
        now,
        log,
      });
      return { recorded, offline: await offlineCheck(connector) };
    };

    it('re-records offline a query that reaches a root type through a field', async () => {
      const { recorded, offline } = await recordQuery(
        'type Query { board: Board, other: String } type Board { parent: Query }',
        'query { board { parent { other } } }'
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
    });

    it('re-records offline a query that uses a custom directive', async () => {
      const { recorded, offline } = await recordQuery(
        'directive @cost(weight: Int) on FIELD type Query { board: String }',
        'query { board @cost(weight: 1) }'
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
    });

    it('re-records offline a fragment that names a type the root field does not reach', async () => {
      const { recorded, offline } = await recordQuery(
        `
        type Query { board: Board }
        interface Node { id: ID! }
        type Board implements Node { id: ID! }
        type Card implements Node { id: ID!, title: String }
        type Unused implements Node { id: ID! }
      `,
        'query { board { ...NodeFields } } fragment NodeFields on Node { id ... on Card { title } }'
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
      const snapshot = await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8');
      expect(snapshot).toContain('type Card');
      expect(snapshot).not.toContain('Unused');
    });

    it('re-records offline a fragment spread between interfaces that share an object', async () => {
      const { recorded, offline } = await recordQuery(
        `
        type Query { holder: Holder }
        interface Named { id: ID! }
        interface Titled { id: ID! }
        type Holder implements Named { id: ID! }
        type Both implements Named & Titled { id: ID! }
        type OnlyTitled implements Titled { id: ID! }
      `,
        'query { holder { ...N } } fragment N on Named { id ... on Titled { id } }'
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
      const snapshot = await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8');
      expect(snapshot).toContain('type Both');
      expect(snapshot).not.toContain('OnlyTitled');
    });

    const overlapSchema = (extra = '') => `
      type Query { holder: Holder }
      type Mutation implements Named & Titled { id: ID!, unused: String }
      interface Named { id: ID! }
      interface Titled { id: ID! }
      type Holder implements Named { id: ID! }
      ${extra}
    `;
    const overlapQuery =
      'query { holder { ...N } } fragment N on Named { id ... on Titled { id } }';

    it('keeps an object rather than a root type for an overlap of interfaces', async () => {
      const { recorded, offline } = await recordQuery(
        overlapSchema('type Both implements Named & Titled { id: ID! }'),
        overlapQuery
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
      const snapshot = await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8');
      expect(snapshot).toContain('type Both');
      expect(snapshot).not.toContain('Mutation');
    });

    it('keeps only the interface fields of a root type that is the only overlap', async () => {
      const { recorded, offline } = await recordQuery(overlapSchema(), overlapQuery);

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
      const snapshot = await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8');
      expect(snapshot).toContain('type Mutation implements Named & Titled');
      expect(snapshot).not.toContain('unused');
    });

    it('re-records offline a read query whose every root field is skipped', async () => {
      const { recorded, offline } = await recordQuery(
        'type Query { a: String, b: String }',
        'query { b @skip(if: true) }'
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
      const snapshot = await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8');
      expect(snapshot).toContain('b: String');
      expect((await manifestOf()).operations.run).toEqual([]);
    });

    it('re-records offline a root type that implements an interface with unused fields', async () => {
      const { recorded, offline } = await recordQuery(
        'interface Root { a: String, b: Other } type Query implements Root { a: String, b: Other } type Other { id: ID }',
        'query { a }'
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
    });

    it('keeps only the root fields used when a fragment names the root type', async () => {
      const { recorded, offline } = await recordQuery(
        'type Query { used: String, unused: Unused } type Unused { id: ID }',
        'query { ...Roots } fragment Roots on Query { used }'
      );

      expect(recorded.problems).toEqual([]);
      expect(offline).toEqual({ changed: [], problems: [] });
      const snapshot = await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8');
      expect(snapshot).toContain('used: String');
      expect(snapshot).not.toContain('nused');
    });

    it.each([
      [
        'another operation of the document',
        'query { ...Roots } fragment Roots on Query { unused }\nquery Selected { used }',
      ],
      ['a root field @skip drops', 'query { used unused @skip(if: true) }'],
      ['an operation of another type', 'mutation Other { create } query Selected { used }'],
    ])('keeps the root fields the document needs to validate: %s', async (_, query) => {
      const schema =
        'type Query { used: String, unused: String, neverNamed: Other } type Other { id: ID } type Mutation { create: String, neverNamed: Other }';
      documents[GRAPHQL_SPEC_URL] = schema;
      const named = query.includes('Selected')
        ? {
            query: query.replace('query { ...Roots }', 'query Other { ...Roots }'),
            operationName: 'Selected',
          }
        : { query };
      const connector: ConnectorSpec = {
        ...graphQLConnector,
        actions: {
          run: {
            scope: 'write',
            input: z.object({}),
            handler: async ({ client }) => (await client.post(GRAPHQL_ENDPOINT, named)).data,
          },
        },
      };

      const recorded = await updateVendorApi({
        connector,
        directory,
        sources: { main: GRAPHQL_SPEC_URL },
        formats: { main: 'graphql' },
        endpoints: { main: [GRAPHQL_ENDPOINT] },
        fetchText,
        now,
        log,
      });

      expect(recorded.problems).toEqual([]);
      expect(await offlineCheck(connector)).toEqual({ changed: [], problems: [] });
      expect((await manifestOf()).operations.run).toEqual([{ source: 'main', name: 'query used' }]);
      expect(
        await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8')
      ).not.toContain('neverNamed');
    });

    it('reports a source that serves something else as unreachable', async () => {
      await recordGraphQL();
      documents[GRAPHQL_SPEC_URL] = '{ "error": "unauthorized" }';

      const drift = await detectDrift({
        connector: graphQLConnector,
        directory,
        fetchText,
        now,
        log,
        diff: noDiff,
      });

      expect(drift.sources.main.status).toBe('unreachable');
      expect(drift.verdict).toBe('unknown');
    });

    it('refreshes a GraphQL source from its URL', async () => {
      await recordGraphQL();
      documents[GRAPHQL_SPEC_URL] = sdl.replace(
        'owner: Owner\n  state: State\n}',
        'owner: Owner\n  state: State\n  name: String\n}'
      );

      const { changed } = await recordGraphQL({ refresh: true });

      expect(changed).toContain(path.join('snapshots', 'main.graphql'));
      expect(
        await fs.readFile(path.join(directory, 'snapshots', 'main.graphql'), 'utf8')
      ).toContain('name: String');
    });
  });
});
