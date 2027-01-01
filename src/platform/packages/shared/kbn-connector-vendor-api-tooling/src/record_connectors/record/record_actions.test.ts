/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import type { ActionDefinition, ConnectorSpec } from '@kbn/connector-specs';
import { recordActions } from './record_actions';
import { NoUsableAuthTypeError } from './fixture_inputs';

const item = { type: 'object', required: ['name'], properties: { name: { type: 'string' } } };
const ok = (schema: unknown) => ({
  description: 'ok',
  content: { 'application/json': { schema } },
});

const specFor = (version: string, paths: Record<string, unknown>) => ({
  openapi: '3.0.3',
  info: { title: 'Example', version },
  servers: [{ url: `https://api.example.com/${version}` }],
  security: [{ bearer: [] }],
  paths,
  components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
});

const specs = {
  v1: specFor('v1', {
    '/items': {
      get: {
        parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 5 } }],
        responses: { '200': ok({ type: 'array', items: item }) },
      },
      post: {
        requestBody: { content: { 'application/json': { schema: item } } },
        responses: { '201': ok(item) },
      },
    },
    '/items/{id}': {
      get: {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': ok(item) },
      },
    },
  }),
  v2: specFor('v2', { '/items': { get: { responses: { '200': ok({ type: 'array' }) } } } }),
};

const V1 = 'https://api.example.com/v1';
const V2 = 'https://api.example.com/v2';

const action = <T>(
  input: z.ZodType<T>,
  handler: ActionDefinition<T>['handler'],
  scope: ActionDefinition<T>['scope'] = 'read'
): ActionDefinition<T> => ({ input, handler, scope });

const connector: ConnectorSpec = {
  metadata: {
    id: '.example',
    displayName: 'Example',
    description: 'Example',
    minimumLicense: 'enterprise',
    supportedFeatureIds: ['workflows'],
  },
  auth: { types: ['bearer'] },
  test: { enabled: false, handler: async () => ({}) },
  actions: {
    listItems: action(
      z.object({ limit: z.number().int().min(1).max(5).optional() }),
      async ({ client }, { limit }) => {
        await client.get(`${V1}/items`, { params: { limit } });
        return (await client.get(`${V2}/items`)).data;
      }
    ),
    getItem: action(
      z.object({ id: z.string() }),
      async ({ client }, { id }) => (await client.get(`${V1}/items/${id}`)).data
    ),
    createItem: action(
      z.object({ name: z.string() }),
      async ({ client }, body) => (await client.post(`${V1}/items`, body)).data,
      'write'
    ),
    tooMany: action(
      z.object({ limit: z.number().int().min(10) }),
      async ({ client }, { limit }) => (await client.get(`${V1}/items`, { params: { limit } })).data
    ),
    legacy: action(z.object({}), async ({ client }) => (await client.get(`${V1}/legacy`)).data),
    refined: action(
      z.object({ id: z.string().refine((id) => id.startsWith('ID-'), 'Needs ID-') }),
      async () => ({})
    ),
  },
};

describe('recordActions', () => {
  it('records the operations each action calls, by source', async () => {
    const { operations } = await recordActions({ connector, specs });

    expect(operations).toEqual({
      createItem: [{ source: 'v1', method: 'post', path: '/items' }],
      getItem: [{ source: 'v1', method: 'get', path: '/items/{id}' }],
      legacy: [],
      listItems: [
        { source: 'v1', method: 'get', path: '/items' },
        { source: 'v2', method: 'get', path: '/items' },
      ],
      refined: [],
      tooMany: [{ source: 'v1', method: 'get', path: '/items' }],
    });
  });

  it('counts the operations of one run, not those of alternative runs', async () => {
    const { operations, operationsPerRun } = await recordActions({
      connector: {
        ...connector,
        actions: {
          listOrGet: action(z.object({ id: z.string().optional() }), async ({ client }, { id }) => {
            await client.get(id === undefined ? `${V1}/items` : `${V1}/items/${id}`);
          }),
          listThenGet: action(z.object({}), async ({ client }) => {
            await client.get(`${V1}/items`);
            await client.get(`${V1}/items/1`);
          }),
        },
      },
      specs,
    });

    expect(operations.listOrGet).toHaveLength(2);
    expect(operationsPerRun).toEqual({ listOrGet: 1, listThenGet: 2 });
  });

  it('records the properties requests expand, by source', async () => {
    const { expanded } = await recordActions({
      connector: {
        ...connector,
        actions: {
          getItem: action(
            z.object({ id: z.string() }),
            async ({ client }, { id }) =>
              (
                await client.get(`${V1}/items/${id}`, {
                  params: { $expand: 'owner($select=id;$expand=manager),tags/label' },
                })
              ).data
          ),
        },
      },
      specs,
    });

    expect(expanded).toEqual({ v1: ['label', 'manager', 'owner', 'tags'] });
  });

  it('records an enabled test as the _test action, with what it calls', async () => {
    const tested: ConnectorSpec = {
      ...connector,
      test: {
        enabled: true,
        handler: async ({ client }) => {
          await client.get(`${V1}/items/me`);
          await client.get(`${V1}/whoami`);
          return {};
        },
      },
      actions: { getItem: connector.actions.getItem },
    };

    const { operations, unmatched } = await recordActions({ connector: tested, specs });

    expect(operations._test).toEqual([{ source: 'v1', method: 'get', path: '/items/{id}' }]);
    expect(unmatched).toEqual({ _test: [{ method: 'get', path: '/v1/whoami' }] });
  });

  it('reports a test that throws though each request it sent is in the spec', async () => {
    const testThat = (handler: ConnectorSpec['test']['handler']): ConnectorSpec => ({
      ...connector,
      test: { enabled: true, handler },
      actions: { getItem: connector.actions.getItem },
    });
    const testErrors = async (tested: ConnectorSpec) =>
      (await recordActions({ connector: tested, specs })).findings.filter(
        ({ kind }) => kind === 'test-error'
      );

    expect(
      await testErrors(
        testThat(async ({ client }) => {
          await client.get(`${V1}/items/me`);
          throw new Error('Unexpected response');
        })
      )
    ).toEqual([{ kind: 'test-error', action: '_test', message: 'Unexpected response' }]);
    // The emulator's 404 for a request the specs don't cover says nothing about the handler.
    expect(
      await testErrors(
        testThat(async ({ client }) => {
          await client.get(`${V1}/whoami`);
          return {};
        })
      )
    ).toEqual([]);
  });

  it('leaves a disabled test out', async () => {
    const { operations } = await recordActions({
      connector: { ...connector, actions: { getItem: connector.actions.getItem } },
      specs,
    });

    expect(Object.keys(operations)).toEqual(['getItem']);
  });

  it('records requests that match no operation, and the handler errors they cause', async () => {
    const { unmatched, findings } = await recordActions({ connector, specs });

    expect(unmatched).toEqual({ legacy: [{ method: 'get', path: '/v1/legacy' }] });
    expect(findings).toContainEqual({
      kind: 'handler-error',
      action: 'legacy',
      message: 'Request failed with status code 404',
    });
  });

  it('reports requests the spec rejects and actions without an accepted input', async () => {
    const { findings } = await recordActions({ connector, specs });

    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'request-violation',
        action: 'tooMany',
        // The operation the emulator matched, which the drift issue ties auth changes to
        operation: { source: 'v1', method: 'get', path: '/items' },
        violations: [expect.objectContaining({ code: 'maximum' })],
      })
    );
    expect(findings).toContainEqual(
      expect.objectContaining({ kind: 'no-input', action: 'refined' })
    );
  });

  it('merges fixture inputs', async () => {
    const { findings } = await recordActions({
      connector,
      specs,
      fixtures: { refined: { input: { id: 'ID-1' } } },
    });

    expect(findings).not.toContainEqual(
      expect.objectContaining({ kind: 'no-input', action: 'refined' })
    );
  });

  it('generates the inputs once per fixture input of a list', async () => {
    const exclusive: ConnectorSpec = {
      ...connector,
      actions: {
        repair: action(
          z
            .object({ ids: z.array(z.string()).optional(), all: z.boolean().optional() })
            .refine(
              ({ ids, all }) =>
                (ids !== undefined && all !== true) || (ids === undefined && all === true)
            ),
          async ({ client }, { ids }) =>
            (await client.get(ids ? `${V1}/items/${ids[0]}` : `${V1}/items`)).data
        ),
      },
    };
    const record = (input: Record<string, unknown> | Array<Record<string, unknown>>) =>
      recordActions({ connector: exclusive, specs, fixtures: { repair: { input } } });

    expect((await record({ all: true })).operations.repair).toEqual([
      { source: 'v1', method: 'get', path: '/items' },
    ]);
    expect((await record([{ all: true }, { all: false }])).operations.repair).toEqual([
      { source: 'v1', method: 'get', path: '/items' },
      { source: 'v1', method: 'get', path: '/items/{id}' },
    ]);
  });

  it("allows 'read' scoped actions only safe methods and the queries their fixtures list", async () => {
    const searching: ConnectorSpec = {
      ...connector,
      actions: {
        ...connector.actions,
        searchItems: action(
          z.object({ name: z.string() }),
          async ({ client }, body) => (await client.post(`${V1}/items`, body)).data
        ),
      },
    };
    const readScope = (fixtures = {}) =>
      recordActions({ connector: searching, specs, fixtures }).then(({ findings }) =>
        findings.filter(({ kind }) => kind === 'read-scope' || kind === 'unused-query')
      );

    expect(await readScope()).toEqual([
      { kind: 'read-scope', action: 'searchItems', request: `POST ${V1}/items` },
    ]);
    expect(
      await readScope({ searchItems: { queries: [{ method: 'POST', path: '/items' }] } })
    ).toEqual([]);
    expect(
      await readScope({
        getItem: { queries: [{ method: 'POST', path: '/items' }] },
        searchItems: { queries: [{ source: 'v2', method: 'POST', path: '/items' }] },
      })
    ).toEqual([
      { kind: 'unused-query', action: 'getItem', operation: 'POST /items' },
      { kind: 'read-scope', action: 'searchItems', request: `POST ${V1}/items` },
      { kind: 'unused-query', action: 'searchItems', operation: 'POST /items' },
    ]);
  });

  it('matches queries against the path of requests that match no operation', async () => {
    const mcp: ConnectorSpec = {
      ...connector,
      actions: {
        callTool: action(z.object({}), async ({ client }) =>
          client.post(`${V1}/mcp/tools`, {}).catch(() => undefined)
        ),
      },
    };
    const readScope = (fixtures = {}) =>
      recordActions({ connector: mcp, specs, fixtures }).then(({ findings }) =>
        findings.filter(({ kind }) => kind === 'read-scope' || kind === 'unused-query')
      );

    expect(await readScope()).toEqual([
      { kind: 'read-scope', action: 'callTool', request: `POST ${V1}/mcp/tools` },
    ]);
    expect(
      await readScope({ callTool: { queries: [{ method: 'POST', path: '/v1/mcp/{name}' }] } })
    ).toEqual([]);
  });

  it('runs actions with a config sampled from the connector schema, unless one is given', async () => {
    const configured: ConnectorSpec = {
      ...connector,
      schema: z.object({
        region: z.enum(['us', 'eu']),
        debug: z.boolean().optional(),
        apiUrl: z.string().default(V1),
      }),
      actions: {
        getItem: action(z.object({}), async ({ client, config }) => {
          if (config?.region === undefined || 'debug' in config) {
            throw new Error(`Unexpected config ${JSON.stringify(config)}`);
          }
          return (await client.get(`${config.apiUrl}/items/${config.region}`)).data;
        }),
      },
    };

    expect((await recordActions({ connector: configured, specs })).findings).toEqual([]);
    expect(
      (await recordActions({ connector: configured, specs, config: { region: 'eu', debug: true } }))
        .findings
    ).toEqual([expect.objectContaining({ kind: 'no-auth-type', action: 'getItem' })]);
    await expect(
      recordActions({ connector: configured, specs, config: { debug: true } })
    ).rejects.toThrow(/^The connector config is invalid: .*region/s);
  });

  it('merges fixture config into the config of the action', async () => {
    const configured: ConnectorSpec = {
      ...connector,
      schema: z.object({ serverUrl: z.url().optional() }),
      actions: {
        getItem: action(z.object({}), async ({ client, config }) => {
          if (config?.serverUrl === undefined) {
            throw new Error('The server URL is required');
          }
          return (await client.get(`${config.serverUrl}/v1/items/1`)).data;
        }),
      },
    };

    expect((await recordActions({ connector: configured, specs })).operations.getItem).toEqual([]);
    const { operations, findings } = await recordActions({
      connector: configured,
      specs,
      fixtures: { getItem: { config: { serverUrl: 'https://api.example.com' } } },
    });
    expect(findings).toEqual([]);
    expect(operations.getItem).toHaveLength(1);
    await expect(
      recordActions({
        connector: configured,
        specs,
        fixtures: { getItem: { config: { serverUrl: 'not a url' } } },
      })
    ).rejects.toThrow(/^The config of getItem is invalid: /);
  });

  it('serves response overrides and reports those the spec contradicts', async () => {
    const { findings } = await recordActions({
      connector,
      specs,
      fixtures: {
        getItem: {
          responses: [{ method: 'GET', path: '/items/{id}', status: 200, body: { id: 1 } }],
        },
        listItems: {
          responses: [{ source: 'v3', method: 'GET', path: '/items', status: 200, body: [] }],
        },
      },
    });

    expect(findings).toContainEqual(
      expect.objectContaining({
        kind: 'rejected-response',
        action: 'getItem',
        operation: 'GET /items/{id}',
        violations: [expect.objectContaining({ code: 'required' })],
      })
    );
    expect(findings).toContainEqual(
      expect.objectContaining({ kind: 'rejected-response', action: 'listItems' })
    );
  });

  describe('with several auth types', () => {
    const needsBasic = 'Only available with basic authentication';
    const v1 = specs.v1;
    const multiAuthSpecs = {
      v1: {
        ...v1,
        security: [{ bearer: [] }, { basic: [] }],
        components: {
          securitySchemes: {
            ...v1.components.securitySchemes,
            basic: { type: 'http', scheme: 'basic' },
          },
        },
      },
    };
    const multiAuth: ConnectorSpec = {
      ...connector,
      auth: { types: ['bearer', 'basic'] },
      actions: {
        basicOnly: action(z.object({}), async ({ client, secrets }) => {
          if (secrets?.authType !== 'basic') {
            throw new Error(needsBasic);
          }
          return (await client.get(`${V1}/items`)).data;
        }),
        never: action(z.object({}), async () => {
          throw new Error('Never available');
        }),
      },
    };

    it('records the union of the operations each auth type reaches', async () => {
      const { operations, findings } = await recordActions({
        connector: multiAuth,
        specs: multiAuthSpecs,
      });

      expect(operations.basicOnly).toEqual([{ source: 'v1', method: 'get', path: '/items' }]);
      expect(findings).not.toContainEqual(expect.objectContaining({ action: 'basicOnly' }));
    });

    it('skips the auth types an action does not support', async () => {
      const { operations } = await recordActions({
        connector: {
          ...multiAuth,
          actions: {
            basicOnly: {
              ...action(z.object({}), async ({ client, secrets }) => {
                await client.get(`${V1}/${secrets?.authType === 'basic' ? 'items' : 'unknown'}`);
              }),
              supportedAuthTypes: ['basic'],
            },
          },
        },
        specs: multiAuthSpecs,
      });

      expect(operations.basicOnly).toEqual([{ source: 'v1', method: 'get', path: '/items' }]);
    });

    it('reports an action that sends no request under any auth type', async () => {
      const { findings } = await recordActions({ connector: multiAuth, specs: multiAuthSpecs });

      expect(findings).toContainEqual({
        kind: 'no-auth-type',
        action: 'never',
        errors: { bearer: 'Never available', basic: 'Never available' },
      });
    });

    it('records only the given auth type when one is passed', async () => {
      const { operations, findings } = await recordActions({
        connector: multiAuth,
        specs: multiAuthSpecs,
        authType: 'bearer',
      });

      expect(operations.basicOnly).toEqual([]);
      expect(findings).toContainEqual({
        kind: 'no-auth-type',
        action: 'basicOnly',
        errors: { bearer: needsBasic },
      });
    });

    it('reports auth types the contract context rejects, and fails when none is left', async () => {
      const { findings } = await recordActions({
        connector: multiAuth,
        specs: multiAuthSpecs,
        secrets: { username: '' },
      });

      expect(findings).toContainEqual(
        expect.objectContaining({ kind: 'auth-type-error', authType: 'basic' })
      );
      await expect(
        recordActions({
          connector: multiAuth,
          specs: multiAuthSpecs,
          authType: 'basic',
          secrets: { username: '' },
        })
      ).rejects.toThrow(/Auth type basic/);
    });

    it("names the auth types it could not use, so a caller needn't read its message", async () => {
      const error = await recordActions({
        connector: multiAuth,
        specs: multiAuthSpecs,
        authType: 'basic',
        secrets: { username: '' },
      }).catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(NoUsableAuthTypeError);
      expect((error as NoUsableAuthTypeError).authTypes).toEqual([
        expect.objectContaining({ authType: 'basic' }),
      ]);
    });
  });

  describe('with OAuth scopes', () => {
    const scopedSpecs = {
      v1: {
        ...specFor('v1', {
          '/items': {
            post: {
              security: [{ oauth: ['items:write'] }],
              requestBody: { content: { 'application/json': { schema: item } } },
              responses: { '201': ok(item) },
            },
          },
          '/items/{id}': {
            get: {
              parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
              responses: { '200': ok(item) },
            },
          },
        }),
        security: [{ oauth: ['items:read'] }],
        components: {
          securitySchemes: {
            oauth: {
              type: 'oauth2',
              flows: {
                clientCredentials: { tokenUrl: 'https://api.example.com/token', scopes: {} },
              },
            },
          },
        },
      },
    };
    const scopedConnector = (scope: string): ConnectorSpec => ({
      ...connector,
      auth: {
        types: [
          {
            type: 'oauth_client_credentials',
            defaults: { tokenUrl: 'https://api.example.com/token', scope },
          },
        ],
      },
      actions: {
        createItem: action(
          z.object({}),
          async ({ client }) => {
            await client.post(`${V1}/items`, { name: 'created' });
            return (await client.get(`${V1}/items/created`)).data;
          },
          'write'
        ),
      },
    });

    it('reports operations the requested scopes miss, and still records what follows', async () => {
      const { operations, findings } = await recordActions({
        connector: scopedConnector('items:read'),
        specs: scopedSpecs,
      });

      expect(operations.createItem).toEqual([
        { source: 'v1', method: 'post', path: '/items' },
        { source: 'v1', method: 'get', path: '/items/{id}' },
      ]);
      expect(findings).toEqual([
        {
          kind: 'insufficient-scope',
          action: 'createItem',
          authType: 'oauth_client_credentials',
          operation: 'POST /items',
          violations: [
            {
              path: ['security'],
              code: 'insufficient_scope',
              message: 'Token was granted items:read, but the operation needs one of items:write',
            },
          ],
        },
      ]);
    });

    it('reports nothing when the requested scopes cover every operation', async () => {
      const { findings } = await recordActions({
        connector: scopedConnector('items:read items:write'),
        specs: scopedSpecs,
      });

      expect(findings).toEqual([]);
    });
  });
});

describe('recordActions with a GraphQL spec', () => {
  const GRAPHQL = 'https://api.example.com/graphql';
  const sdl = `
    type Query { boards(ids: [ID!], limit: Int): [Board!]! }
    type Mutation { archiveItem(itemId: ID!, options: ArchiveOptions): Item }
    input ArchiveOptions { reason: String, notify: Boolean }
    type Board { id: ID!, name: String!, items: [Item!]! }
    type Item { id: ID!, name: String! }
  `;
  const graphqlConnector: ConnectorSpec = {
    ...connector,
    auth: { types: ['none'] },
    actions: {
      listBoards: action(z.object({}), async ({ client }) => {
        const { data } = await client.post(GRAPHQL, {
          query: 'query Boards($ids: [ID!]) { all: boards(ids: $ids) { name items { id } } }',
          variables: { ids: ['1'] },
        });
        return data.data.all.map(({ name }: { name: string }) => name);
      }),
      archiveItem: action(
        z.object({}),
        async ({ client }) =>
          (
            await client.post(GRAPHQL, {
              query:
                'mutation { archiveItem(itemId: "1", options: { reason: "done" }) { id name } }',
            })
          ).data.data.archiveItem,
        'write'
      ),
    },
  };

  it('records the root fields the actions select, with their field use', async () => {
    const recording = await recordActions({
      connector: graphqlConnector,
      specs: { api: { format: 'graphql', sdl, endpoints: [GRAPHQL] } },
      trackFields: true,
    });

    expect(recording.operations).toEqual({
      archiveItem: [{ source: 'api', name: 'mutation archiveItem' }],
      listBoards: [{ source: 'api', name: 'query boards' }],
    });
    // A query is read-only, though it is sent with POST
    expect(recording.findings).toEqual([]);
    expect(recording.fieldUse?.listBoards['api QUERY boards']).toEqual({
      read: ['items', 'items/name'],
      copied: [],
      returned: [],
      sent: ['ids', 'ids/items'],
      selected: ['items', 'items/id', 'name'],
      values: ['ids/items=1'],
      occurrences: ['(ids)', 'items()', 'items/id()', 'name()'],
      // No fragments, so no field is under a type condition
      conditions: ['items/id=', 'items=', 'name='],
    });
    expect(recording.fieldUse?.archiveItem['api MUTATION archiveItem']).toEqual({
      read: [],
      copied: [],
      returned: [''],
      sent: ['itemId', 'options', 'options/reason'],
      selected: ['id', 'name'],
      occurrences: ['(itemId,options)', 'id()', 'name()'],
      conditions: ['id=', 'name='],
    });
  });
});

describe('recordActions with GraphQL aliases, fragments, nested arguments and GET requests', () => {
  const GRAPHQL = 'https://api.example.com/graphql';
  const sdl = `
    type Query { items(limit: Int): [Item!]! }
    type Item { id: ID!, name: String!, updates(limit: Int = 5, source: Source): [String!] }
    enum Source { X, Y }
  `;
  const post = (query: string, variables?: Record<string, unknown>) =>
    action(z.object({}), async ({ client }) => {
      const { data } = await client.post(GRAPHQL, { query, variables });
      return data.data;
    });
  const graphqlConnector: ConnectorSpec = {
    ...connector,
    auth: { types: ['none'] },
    actions: {
      // Reads the response by the alias the query gave, and sends an argument below the root
      aliased: action(z.object({}), async ({ client }) => {
        const { data } = await client.post(GRAPHQL, {
          query: 'query { items { label: name updates(limit: 2, source: X) } }',
        });
        return data.data.items.map(({ label }: { label: string }) => label);
      }),
      // The root field is selected under fragments, inline and named
      rootFragment: post(
        'query { ... on Query { ...Root } } fragment Root on Query { items { id } }'
      ),
      // The variables of a nested argument
      variables: post('query Q($limit: Int) { items { updates(limit: $limit) } }', { limit: 3 }),
      // A query in the URL of a GET
      viaGet: action(z.object({}), async ({ client }) => {
        const { data } = await client.get(GRAPHQL, {
          params: {
            query: 'query($limit: Int) { items(limit: $limit) { name } }',
            variables: JSON.stringify({ limit: 1 }),
          },
        });
        return data.data.items.map(({ name }: { name: string }) => name);
      }),
    },
  };

  it('records aliases, selections under root fragments, nested arguments and GET queries', async () => {
    const recording = await recordActions({
      connector: graphqlConnector,
      specs: { api: { format: 'graphql', sdl, endpoints: [GRAPHQL] } },
      trackFields: true,
    });

    expect(recording.findings).toEqual([]);
    const use = (name: string) => recording.fieldUse?.[name]['api QUERY items'];
    expect(use('aliased')).toMatchObject({
      read: ['items', 'items/label'],
      selected: ['name', 'updates'],
      // The key a handler reads, and the field it stands for
      aliased: ['label=name'],
      sent: ['updates(limit:)', 'updates(source:)'],
    });
    // The enum value sent, and what each selection of a field sent, so a default that applies
    // when an argument is left out can be told from one that doesn't
    expect(use('aliased')).toMatchObject({
      values: ['updates(source:)=X'],
      occurrences: ['()', 'name()', 'updates(limit,source)'],
    });
    expect(use('rootFragment')).toMatchObject({ selected: ['id'] });
    expect(use('variables')).toMatchObject({ sent: ['updates(limit:)'] });
    expect(use('viaGet')).toMatchObject({
      read: ['items', 'items/name'],
      selected: ['name'],
      sent: ['limit'],
    });
  });
});
