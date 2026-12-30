/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Responder } from '../contract/types';
import { createEmulatorFetch } from './create_emulator_fetch';
import { item, spec, BASE_URL, json, listResponder, postJson } from './__fixtures__/items_spec';

describe('createEmulatorFetch', () => {
  it('answers valid requests with the responder and records the call', async () => {
    const respond = jest.fn(listResponder);
    const { fetch, calls } = createEmulatorFetch({ specs: [spec], respond });

    const response = await fetch(`${BASE_URL}/items?limit=10`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([{ name: 'a' }]);
    expect(respond.mock.calls[0][1].query).toEqual({ limit: '10' });
    expect(calls).toEqual([
      {
        request: 'GET https://api.example.com/v1/items',
        operation: 'listItems',
        matched: { method: 'get', path: '/items' },
        responseSource: 'responder',
        status: 200,
        requestViolations: [],
        responseViolations: [],
      },
    ]);
  });

  it('records whether a fixture, a recording or the responder answered each call', async () => {
    const { fetch, calls } = createEmulatorFetch({
      specs: [spec],
      fixtures: [
        { operation: { method: 'GET', path: '/items' }, response: { status: 200, body: [] } },
      ],
      recordings: [
        {
          exchanges: [
            {
              operation: { method: 'POST', path: '/items' },
              response: { status: 201, body: { name: 'recorded' } },
            },
          ],
        },
      ],
    });

    await fetch(`${BASE_URL}/items`);
    await fetch(`${BASE_URL}/items`, postJson({ name: 'a' }));
    await fetch(`${BASE_URL}/items?limit=500`);

    expect(calls.map(({ operation, responseSource }) => ({ operation, responseSource }))).toEqual([
      { operation: 'listItems', responseSource: 'fixture' },
      { operation: 'createItem', responseSource: 'recording' },
      // Rejected requests get no response from any source.
      { operation: 'listItems', responseSource: undefined },
    ]);
  });

  it('records a fixture with `when` as the source only of the requests it matches', async () => {
    const { fetch, calls } = createEmulatorFetch({
      specs: [spec],
      fixtures: [
        {
          operation: { method: 'GET', path: '/items' },
          when: { query: { limit: '1' } },
          response: { status: 200, body: [{ name: 'one' }] },
        },
      ],
    });

    await fetch(`${BASE_URL}/items?limit=1`);
    await fetch(`${BASE_URL}/items?limit=2`);

    expect(calls.map(({ responseSource }) => responseSource)).toEqual(['fixture', 'generated']);
  });

  it('reports each call to onCall as it is recorded', async () => {
    const onCall = jest.fn();
    const { fetch, calls } = createEmulatorFetch({ specs: [spec], respond: listResponder, onCall });

    await fetch(`${BASE_URL}/items`);
    await fetch(`${BASE_URL}/unknown`);

    expect(onCall.mock.calls.map(([call]) => call)).toEqual(calls);
    expect(calls).toHaveLength(2);
  });

  it('empties calls on reset, keeping the array that tests hold', async () => {
    const emulator = createEmulatorFetch({ specs: [spec], respond: listResponder });
    const { calls } = emulator;

    await emulator.fetch(`${BASE_URL}/items`);
    emulator.reset();
    await emulator.fetch(`${BASE_URL}/unknown`);

    expect(emulator.calls).toBe(calls);
    expect(calls).toEqual([expect.objectContaining({ status: 404 })]);
  });

  it('lists the operations it answers, for OpenAPI and protocol specs', () => {
    const graphql = {
      format: 'graphql' as const,
      sdl: 'type Query { boards: [String] } type Mutation { createBoard(name: String): String }',
      endpoints: ['https://api.example.com/graphql'],
    };

    const { operations } = createEmulatorFetch({ specs: { rest: spec, graphql } });

    expect(operations).toEqual([
      {
        protocol: 'openapi',
        id: 'listItems',
        method: 'GET',
        path: '/items',
        servers: [BASE_URL],
        source: 'rest',
      },
      {
        protocol: 'openapi',
        id: 'createItem',
        method: 'POST',
        path: '/items',
        servers: [BASE_URL],
        source: 'rest',
      },
      {
        protocol: 'graphql',
        name: 'query boards',
        readOnly: true,
        endpoints: ['https://api.example.com/graphql'],
        source: 'graphql',
      },
      {
        protocol: 'graphql',
        name: 'mutation createBoard',
        readOnly: false,
        endpoints: ['https://api.example.com/graphql'],
        source: 'graphql',
      },
    ]);
  });

  it('sends no body with 204 responses, even when the responder gives one', async () => {
    const { fetch } = createEmulatorFetch({
      specs: [spec],
      respond: () => ({ statusCode: 204, headers: json, body: { name: 'a' } }),
    });

    const response = await fetch(`${BASE_URL}/items`);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  it('answers unmatched requests with 404 naming the request', async () => {
    const { fetch } = createEmulatorFetch({ specs: [spec], respond: listResponder });

    const response = await fetch(`${BASE_URL}/unknown`);

    expect(response.status).toBe(404);
    expect((await response.json()).detail).toContain('GET https://api.example.com/v1/unknown');
  });

  it('answers 404 naming a left-out broken operation, rather than one its request also fits', async () => {
    const ok = { '200': { description: 'ok' } };
    const { fetch, calls, invalidOperations } = createEmulatorFetch({
      specs: [
        {
          openapi: '3.0.3',
          info: { title: 'Test', version: '1' },
          servers: [{ url: 'https://api.example.com/v1' }],
          paths: {
            '/items/{id}': {
              get: {
                parameters: [
                  { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
                ],
                responses: ok,
              },
            },
            '/items/latest': {
              get: {
                responses: {
                  '200': {
                    description: 'ok',
                    content: {
                      'application/json': { schema: { $ref: '#/components/schemas/Missing' } },
                    },
                  },
                },
              },
            },
          },
        },
      ],
      invalidSchemas: 'skip',
    });

    const latest = await fetch(`${BASE_URL}/items/latest`);
    const byId = await fetch(`${BASE_URL}/items/a`);

    expect(invalidOperations).toEqual([
      expect.objectContaining({ operation: 'GET /items/latest' }),
    ]);
    expect(latest.status).toBe(404);
    expect((await latest.json()).detail).toContain(
      'GET /items/latest is left out, as its schema in the spec is invalid'
    );
    // Recorded like an unmatched request, which a recorder reports with the broken schema.
    const [{ status, operation, matched }] = calls;
    expect({ status, operation, matched }).toEqual({
      status: 404,
      operation: undefined,
      matched: undefined,
    });
    expect(byId.status).toBe(200);
  });

  it.each([
    ['out of bounds', 'limit=500', ['query', 'limit'], 'maximum'],
    ['undeclared', 'offset=1', ['query', 'offset'], 'undeclared'],
    ['repeated explode: false', 'ids=a&ids=b', ['query', 'ids'], 'explode'],
  ])('answers %s query parameters with 422', async (_, search, path, code) => {
    const { fetch, calls } = createEmulatorFetch({ specs: [spec], respond: listResponder });

    const response = await fetch(`${BASE_URL}/items?${search}`);
    const { operation, violations } = await response.json();

    expect(response.status).toBe(422);
    expect(operation).toBe('listItems');
    expect(violations).toEqual([expect.objectContaining({ path, code })]);
    expect(calls[0].status).toBe(422);
  });

  it('accepts comma-separated values for explode: false parameters', async () => {
    const { fetch } = createEmulatorFetch({ specs: [spec], respond: listResponder });

    expect((await fetch(`${BASE_URL}/items?ids=a,b`)).status).toBe(200);
  });

  it('validates JSON request bodies', async () => {
    const respond: Responder = () => ({ statusCode: 201, headers: json, body: { name: 'a' } });
    const { fetch } = createEmulatorFetch({ specs: [spec], respond });

    const invalid = await fetch(`${BASE_URL}/items`, postJson({ title: 'a' }));
    const valid = await fetch(`${BASE_URL}/items`, postJson({ name: 'a' }));

    expect(invalid.status).toBe(422);
    expect((await invalid.json()).violations).toEqual([
      expect.objectContaining({ code: 'required' }),
    ]);
    expect(valid.status).toBe(201);
  });

  describe('with JSON bodies that are strings', () => {
    const notes = {
      ...spec,
      paths: {
        '/notes': {
          get: {
            responses: {
              '200': {
                description: 'ok',
                content: { 'application/json': { schema: { type: ['string', 'null'] } } },
              },
            },
          },
          post: {
            requestBody: { content: { 'application/json': { schema: { type: 'string' } } } },
            responses: { '204': { description: 'created' } },
          },
        },
      },
    };

    it('reports request bodies that are not JSON, though the raw text fits the schema', async () => {
      const { fetch, calls } = createEmulatorFetch({ specs: [notes] });
      const post = (body: string) =>
        fetch(`${BASE_URL}/notes`, { method: 'POST', headers: json, body });

      const malformed = await post('hello');
      const valid = await post('"hello"');

      expect(malformed.status).toBe(422);
      expect(calls[0].requestViolations).toEqual([
        expect.objectContaining({ path: ['body'], code: 'syntax' }),
      ]);
      expect(valid.status).toBe(204);
    });

    it.each([
      ['hello', '"hello"'],
      [null, 'null'],
    ])('serializes the JSON response body %j', async (body, text) => {
      const { fetch } = createEmulatorFetch({
        specs: [notes],
        respond: () => ({ statusCode: 200, headers: json, body }),
      });

      const response = await fetch(`${BASE_URL}/notes`);

      expect(await response.text()).toBe(text);
    });

    it('keeps NDJSON request bodies as text instead of reporting a JSON syntax error', async () => {
      const { fetch, calls } = createEmulatorFetch({
        specs: [
          {
            ...notes,
            paths: {
              '/bulk': {
                post: {
                  requestBody: {
                    content: { 'application/x-ndjson': { schema: { type: 'string' } } },
                  },
                  responses: { '204': { description: 'indexed' } },
                },
              },
            },
          },
        ],
      });

      const response = await fetch(`${BASE_URL}/bulk`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-ndjson' },
        body: '{"a":1}\n{"b":2}\n',
      });

      expect(response.status).toBe(204);
      expect(calls[0].requestViolations).toEqual([]);
    });

    it('sends a JSON text sequence response body as it is', async () => {
      const sequence = '\u001e{"a":1}\n\u001e{"b":2}\n';
      const { fetch } = createEmulatorFetch({
        specs: [notes],
        respond: () => ({
          statusCode: 200,
          headers: { 'content-type': 'application/json-seq' },
          body: sequence,
        }),
      });

      const response = await fetch(`${BASE_URL}/notes`);

      expect(await response.text()).toBe(sequence);
    });
  });

  it('records responses that break the spec', async () => {
    const respond: Responder = () => ({ statusCode: 200, headers: json, body: [{ id: 1 }] });
    const { fetch, calls } = createEmulatorFetch({ specs: [spec], respond });

    await fetch(`${BASE_URL}/items`);

    expect(calls[0].responseViolations).toEqual([expect.objectContaining({ code: 'required' })]);
  });

  describe('with named specs', () => {
    const v2 = { ...spec, servers: [{ url: 'https://api.example.com/v2' }] };
    const fixture = (source?: string) => ({
      operation: { method: 'GET', path: '/items', ...(source ? { source } : {}) },
      response: { status: 200, body: [{ name: source ?? 'any' }] },
    });

    it('records which spec each call matched', async () => {
      const { fetch, calls } = createEmulatorFetch({ specs: { v1: spec, v2 } });

      await fetch('https://api.example.com/v2/items');

      expect(calls[0].matched).toEqual({ source: 'v2', method: 'get', path: '/items' });
    });

    it('applies fixtures to the spec they name, or to every spec', async () => {
      const named = createEmulatorFetch({ specs: { v1: spec, v2 }, fixtures: [fixture('v2')] });
      const unnamed = createEmulatorFetch({ specs: { v1: spec, v2 }, fixtures: [fixture()] });
      const bodyOf = async (emulatorFetch: typeof fetch, version: string) =>
        (await emulatorFetch(`https://api.example.com/${version}/items`)).json();

      expect(await bodyOf(named.fetch, 'v2')).toEqual([{ name: 'v2' }]);
      expect(await bodyOf(named.fetch, 'v1')).toEqual([{ name: 'string' }]);
      expect(await bodyOf(unnamed.fetch, 'v1')).toEqual([{ name: 'any' }]);
      expect(await bodyOf(unnamed.fetch, 'v2')).toEqual([{ name: 'any' }]);
    });

    it('rejects fixtures naming a spec without the operation', () => {
      const { rejectedResponses } = createEmulatorFetch({
        specs: { v1: spec },
        fixtures: [fixture('v2')],
      });

      expect(rejectedResponses).toEqual([
        expect.objectContaining({ source: 'fixture', operation: 'GET /items', spec: 'v2' }),
      ]);
    });

    it('names the spec a recording contradicts', () => {
      const listOf = (schema: object) => ({
        description: 'ok',
        content: { 'application/json': { schema: { type: 'array', items: schema } } },
      });
      const strict = {
        ...spec,
        paths: {
          '/items': {
            get: { responses: { '200': listOf({ ...item, required: ['name', 'id'] }) } },
          },
        },
      };
      const { rejectedResponses } = createEmulatorFetch({
        specs: { v1: spec, v2: strict },
        recordings: [{ exchanges: [fixture()] }],
      });

      expect(rejectedResponses).toEqual([
        expect.objectContaining({ source: 'recording', operation: 'GET /items', spec: 'v2' }),
      ]);
    });
  });
});
