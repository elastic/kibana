/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../../fetch/create_emulator_fetch';
import type { GraphQLSpec } from './graphql_protocol';

const SDL = `
  type Query {
    board(id: ID!): Board
    boards(limit: Int): [Board!]!
    node(id: ID!): Node
  }
  type Mutation {
    archiveItem(itemId: ID!): Item
  }
  interface Node {
    id: ID!
  }
  enum State {
    active
    archived
  }
  scalar ISO8601DateTime
  type Board implements Node {
    id: ID!
    name: String!
    state: State!
    updated_at: ISO8601DateTime
    items_page: ItemsPage!
  }
  type ItemsPage {
    cursor: String
    has_more: Boolean!
    items: [Item!]!
  }
  type Item implements Node {
    id: ID!
    name: String
  }
`;

const ENDPOINT = 'https://api.example.com/v2';

const spec: GraphQLSpec = { format: 'graphql', sdl: SDL, endpoints: [ENDPOINT] };

const post = (emulatorFetch: typeof fetch, body: unknown, url = ENDPOINT) =>
  emulatorFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('GraphQL specs', () => {
  it('answers a query with sampled values for exactly the selected fields', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: { monday: spec } });

    const response = await post(emulatorFetch, {
      query: `query Boards($limit: Int, $id: ID!) {
        boards(limit: $limit) { id state updated_at items_page { cursor has_more items { name } } }
        board(id: $id) { name }
      }`,
      variables: { limit: 5, id: '1' },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        boards: [
          {
            id: 'string',
            state: 'active',
            updated_at: '2026-01-01T00:00:00Z',
            items_page: { cursor: 'string', has_more: false, items: [{ name: 'string' }] },
          },
        ],
        board: { name: 'string' },
      },
    });
    expect(calls).toEqual([
      expect.objectContaining({
        request: `POST ${ENDPOINT}`,
        operation: 'query boards',
        matched: { name: 'query boards', source: 'monday' },
        readOnly: true,
        status: 200,
        requestViolations: [],
      }),
      expect.objectContaining({
        operation: 'query board',
        matched: { name: 'query board', source: 'monday' },
      }),
    ]);
  });

  it('serves a vendor schema that breaks the GraphQL spec away from what is called', async () => {
    // New Relic's NerdGraph deprecates fields of a type whose interface doesn't deprecate its own,
    // which `validate` would otherwise refuse before it even looks at the document.
    const invalid: GraphQLSpec = {
      format: 'graphql',
      sdl: `
        type Query {
          board(id: ID!): Board
        }
        interface Node {
          id: ID!
        }
        type Board implements Node {
          id: ID! @deprecated(reason: "Use key")
          name: String!
        }
      `,
      endpoints: [ENDPOINT],
    };
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: { vendor: invalid } });

    const response = await post(emulatorFetch, { query: `query { board(id: "1") { name } }` });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { board: { name: 'string' } } });
  });

  it('still rejects a document the schema does not allow, on such a schema', async () => {
    const invalid: GraphQLSpec = {
      format: 'graphql',
      sdl: `
        type Query {
          board(id: ID!): Board
        }
        interface Node {
          id: ID!
        }
        type Board implements Node {
          id: ID! @deprecated(reason: "Use key")
          name: String!
        }
      `,
      endpoints: [ENDPOINT],
    };
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: { vendor: invalid } });

    const response = await post(emulatorFetch, { query: `query { board(id: "1") { missing } }` });

    expect(response.status).toBe(400);
  });

  it('marks mutations as not read-only', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, {
      query: 'mutation Archive($id: ID!) { archiveItem(itemId: $id) { id } }',
      variables: { id: '42' },
    });

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      expect.objectContaining({ matched: { name: 'mutation archiveItem' }, readOnly: false }),
    ]);
  });

  it('counts root fields selected through fragments, and resolves abstract types', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, {
      query: `query {
        __typename
        ...Roots
        ... on Query { node(id: "1") { __typename ... on Board { name } } }
      }
      fragment Roots on Query { boards { id } }`,
    });

    expect(await response.json()).toEqual({
      data: {
        __typename: 'Query',
        boards: [{ id: 'string' }],
        node: { __typename: 'Board', name: 'string' },
      },
    });
    expect(calls.map(({ operation }) => operation)).toEqual(['query boards', 'query node']);
  });

  it('reports the types a request names, without the built-in scalars', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    await post(emulatorFetch, {
      query: `query Named($id: ID!) { node(id: $id) { ... on Board { name } } }`,
      variables: { id: '1' },
    });
    await post(emulatorFetch, { query: 'query { boards { id } }' });

    expect(calls.map(({ namedTypes }) => namedTypes)).toEqual([['Board'], undefined]);
  });

  it('reports the root fields a document mentions, called or not', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    await post(emulatorFetch, {
      query: `query Other { node(id: "1") { id } } query Selected { boards { id } }`,
      operationName: 'Selected',
    });
    await post(emulatorFetch, { query: 'query { boards { id } }' });

    expect(calls.map(({ operation, namedRootFields }) => [operation, namedRootFields])).toEqual([
      ['query boards', ['query boards', 'query node']],
      ['query boards', ['query boards']],
    ]);
  });

  it('leaves out root fields that @skip or @include drop', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, {
      query: `query Roots($skipBoards: Boolean!, $withNode: Boolean!) {
        boards @skip(if: $skipBoards) { id }
        ...Node @include(if: $withNode)
        board(id: "1") { id }
      }
      fragment Node on Query { node(id: "1") { id } }`,
      variables: { skipBoards: true, withNode: false },
    });

    expect(await response.json()).toEqual({ data: { board: { id: 'string' } } });
    expect(calls.map(({ operation }) => operation)).toEqual(['query board']);
  });

  it('records what a request depends on when every root field is skipped', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, {
      query: 'query { boards @skip(if: true) { id } }',
    });

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      {
        request: 'POST https://api.example.com/v2',
        status: 200,
        readOnly: true,
        namedRootFields: ['query boards'],
        requestViolations: [],
        responseViolations: [],
      },
    ]);
  });

  it('rejects documents that break the schema, and still records the operations', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, { query: '{ boards { id title } }' });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      errors: [{ message: expect.stringContaining('Cannot query field "title" on type "Board"') }],
    });
    expect(calls).toEqual([
      expect.objectContaining({
        operation: 'query boards',
        status: 400,
        requestViolations: [
          {
            path: ['body', 'query'],
            code: 'validation',
            message: expect.stringContaining('"title"'),
          },
        ],
      }),
    ]);
  });

  it('rejects variables that do not coerce to their declared types', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, {
      query: 'query ($limit: Int) { boards(limit: $limit) { id } }',
      variables: { limit: 'ten' },
    });

    expect(response.status).toBe(400);
    expect(calls[0].requestViolations).toEqual([
      { path: ['body', 'variables'], code: 'coercion', message: expect.stringContaining('$limit') },
    ]);
  });

  it.each([
    ['a body without a query', { variables: {} }, ['body', 'query'], 'required'],
    ['a query that does not parse', { query: '{ boards { id }' }, ['body', 'query'], 'syntax'],
    [
      'an unknown operation name',
      { query: 'query A { boards { id } }', operationName: 'B' },
      ['body', 'operationName'],
      'operation',
    ],
  ])('rejects %s without recording an operation', async (_, body, path, code) => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, body);

    expect(response.status).toBe(400);
    expect(calls).toEqual([
      expect.objectContaining({
        status: 400,
        requestViolations: [expect.objectContaining({ path, code })],
      }),
    ]);
    expect(calls[0].matched).toBeUndefined();
  });

  it('answers queries sent with GET, but not mutations', async () => {
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: [spec] });
    const get = (query: string) =>
      emulatorFetch(`${ENDPOINT}/?${new URLSearchParams({ query })}`, { method: 'GET' });

    expect((await get('{ boards { id } }')).status).toBe(200);
    expect((await get('mutation { archiveItem(itemId: "1") { id } }')).status).toBe(400);
  });

  it('executes against schemas that declare @defer and @stream, and does not stream them', async () => {
    const directives = `
      directive @defer(label: String, if: Boolean! = true) on FRAGMENT_SPREAD | INLINE_FRAGMENT
      directive @stream(label: String, if: Boolean! = true, initialCount: Int = 0) on FIELD
    `;
    const { fetch: emulatorFetch } = createEmulatorFetch({
      specs: [{ ...spec, sdl: `${directives}${SDL}` }],
    });

    expect((await post(emulatorFetch, { query: '{ boards { id } }' })).status).toBe(200);
    const deferred = await post(emulatorFetch, { query: '{ ... @defer { boards { id } } }' });
    expect(deferred.status).toBe(501);
  });

  it('leaves other URLs to the OpenAPI specs', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: [spec] });

    const response = await post(emulatorFetch, { query: '{ boards { id } }' }, `${ENDPOINT}/other`);

    expect(response.status).toBe(404);
    expect(calls[0].matched).toBeUndefined();
  });

  describe('stored responses', () => {
    const stored = (name: string, body: unknown, status = 200) => ({
      operation: { name },
      response: { status, body },
    });

    it('answers root fields from fixtures, sampling the selected fields they lack', async () => {
      const { fetch: emulatorFetch, calls } = createEmulatorFetch({
        specs: { monday: spec },
        fixtures: [
          stored('query boards', {
            data: {
              boards: [
                {
                  id: '7',
                  name: 'Roadmap',
                  state: 'archived',
                  items_page: { has_more: false, items: [{ id: '1', name: 'Ship' }] },
                },
              ],
            },
          }),
        ],
      });

      const response = await post(emulatorFetch, {
        query: `{
          all: boards { id state updated_at items_page { has_more items { title: name } } }
          board(id: "1") { name }
        }`,
      });

      expect(await response.json()).toEqual({
        data: {
          all: [
            {
              id: '7',
              state: 'archived',
              updated_at: '2026-01-01T00:00:00Z',
              items_page: { has_more: false, items: [{ title: 'Ship' }] },
            },
          ],
          board: { name: 'string' },
        },
      });
      expect(calls).toEqual([
        expect.objectContaining({ operation: 'query boards', responseViolations: [] }),
        expect.objectContaining({ operation: 'query board' }),
      ]);
    });

    it('serves the first conforming recording, and rejects the others', async () => {
      const { fetch: emulatorFetch, rejectedResponses } = createEmulatorFetch({
        specs: { monday: spec },
        recordings: [
          {
            exchanges: [
              stored('query board', { data: { board: { name: 'Old', title: 'Renamed' } } }),
              stored('query board', { data: { board: { name: 'Old', state: 'deleted' } } }),
              stored('query board', { data: {} }),
              stored('query board', { errors: [{ message: 'Not found' }] }, 404),
              // GraphQL errors usually come with HTTP 200; they are skipped like HTTP errors.
              stored('query board', { data: { board: null }, errors: [{ message: 'Not found' }] }),
              stored('query board', { data: { board: { name: 'Roadmap' } } }),
              stored('query sprints', { data: { sprints: [] } }),
              {
                ...stored('query board', { data: { board: null } }),
                operation: { name: 'query board', source: 'jira' },
              },
            ],
          },
        ],
      });

      const response = await post(emulatorFetch, { query: '{ board(id: "1") { name } }' });

      expect(await response.json()).toEqual({ data: { board: { name: 'Roadmap' } } });
      const rejected = (operation: string, path: string[], code: string, specName?: string) => ({
        source: 'recording',
        operation,
        ...(specName === undefined ? {} : { spec: specName }),
        violations: [expect.objectContaining({ path, code })],
      });
      expect(rejectedResponses).toEqual([
        rejected('query board', ['body', 'data', 'board', 'title'], 'undeclared', 'monday'),
        rejected('query board', ['body', 'data', 'board', 'state'], 'type', 'monday'),
        rejected('query board', ['body', 'data', 'board'], 'required', 'monday'),
        rejected('query sprints', [], 'operation'),
        rejected('query board', [], 'operation', 'jira'),
      ]);
    });

    it('resolves stored values of abstract types by their __typename', async () => {
      const { fetch: emulatorFetch } = createEmulatorFetch({
        specs: [spec],
        fixtures: [
          stored('query node', { data: { node: { __typename: 'Item', id: '9', name: 'Task' } } }),
        ],
      });

      const response = await post(emulatorFetch, {
        query: '{ node(id: "9") { __typename ... on Item { name } ... on Board { state } } }',
      });

      expect(await response.json()).toEqual({
        data: { node: { __typename: 'Item', name: 'Task' } },
      });
    });

    it('answers fixtures that break the schema with errors, and reports them', async () => {
      const {
        fetch: emulatorFetch,
        calls,
        rejectedResponses,
      } = createEmulatorFetch({
        specs: [spec],
        fixtures: [stored('query boards', { data: { boards: [{ state: 'deleted' }] } })],
      });

      const response = await post(emulatorFetch, { query: '{ boards { state } }' });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        data: null,
        errors: [{ message: expect.stringContaining('deleted'), path: ['boards', 0, 'state'] }],
      });
      expect(calls[0]).toEqual(
        expect.objectContaining({
          requestViolations: [],
          responseViolations: [
            expect.objectContaining({ path: ['body', 'data', 'boards', '0', 'state'] }),
          ],
        })
      );
      expect(rejectedResponses).toEqual([]);
    });
  });
});
