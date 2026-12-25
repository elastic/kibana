/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../schema/types';
import { combineEmulators } from '../fetch/combine_emulators';
import { createEmulatorFetch } from '../fetch/create_emulator_fetch';
import {
  createEmulatorControlHandler,
  isControlPath,
  MAX_CONTROL_BODY_BYTES,
} from './emulator_control';
import { createEventSender } from './event_sender';

const spec: OpenApiDocument = {
  openapi: '3.0.3',
  info: { title: 'Vendor', version: '1' },
  servers: [{ url: 'https://api.vendor.example/v1' }],
  paths: {
    '/items': {
      get: {
        operationId: 'listItems',
        responses: { '200': { description: 'The items' } },
      },
    },
  },
};

const control = (path: string, method = 'GET') =>
  new Request(new URL(path, 'http://emulator.invalid'), { method });

const putJson = (path: string, body: unknown) =>
  new Request(new URL(path, 'http://emulator.invalid'), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('createEmulatorControlHandler', () => {
  let emulator: ReturnType<typeof createEmulatorFetch>;
  let handle: ReturnType<typeof createEmulatorControlHandler>;

  beforeEach(async () => {
    emulator = createEmulatorFetch({ specs: [spec] });
    handle = createEmulatorControlHandler(emulator);
    await emulator.fetch('https://api.vendor.example/v1/items');
    await emulator.fetch('https://api.vendor.example/v1/unknown');
  });

  it('answers GET /_emulator/calls with the calls and their total', async () => {
    const response = await handle(control('/_emulator/calls'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      calls: [
        expect.objectContaining({ operation: 'listItems', status: 200, requestViolations: [] }),
        expect.objectContaining({
          request: 'GET https://api.vendor.example/v1/unknown',
          status: 404,
        }),
      ],
      total: 2,
    });
  });

  it('includes the captured, redacted exchanges when the emulator captures them', async () => {
    const capturing = createEmulatorFetch({ specs: [spec], capture: true });
    await capturing.fetch('https://api.vendor.example/v1/items', {
      headers: { authorization: 'Bearer abc', 'x-api-key': 'k', accept: 'application/json' },
    });

    const { calls } = await (
      await createEmulatorControlHandler(capturing)(control('/_emulator/calls'))
    ).json();

    expect(calls[0]).toMatchObject({
      operation: 'listItems',
      status: 200,
      captured: {
        request: {
          headers: {
            authorization: 'Bearer [redacted]',
            'x-api-key': '[redacted]',
            accept: 'application/json',
          },
          query: {},
        },
        response: { headers: expect.any(Object) },
      },
    });
  });

  it('answers only the calls from index since on', async () => {
    const { calls, total } = await (await handle(control('/_emulator/calls?since=1'))).json();

    expect(calls).toEqual([expect.objectContaining({ status: 404 })]);
    expect(total).toBe(2);
  });

  it.each(['-1', '1.5', 'x'])('answers 400 to since=%s', async (since) => {
    expect((await handle(control(`/_emulator/calls?since=${since}`))).status).toBe(400);
  });

  it('empties the calls on POST /_emulator/reset', async () => {
    const response = await handle(control('/_emulator/reset', 'POST'));

    expect(response.status).toBe(204);
    expect(emulator.calls).toEqual([]);
  });

  it('lists the operations on GET /_emulator/operations', async () => {
    expect(await (await handle(control('/_emulator/operations'))).json()).toEqual({
      operations: [
        {
          protocol: 'openapi',
          id: 'listItems',
          method: 'GET',
          path: '/items',
          servers: ['https://api.vendor.example/v1'],
        },
      ],
    });
  });

  it('answers 405 with Allow to the wrong method', async () => {
    const response = await handle(control('/_emulator/reset'));

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
    expect(emulator.calls).toHaveLength(2);
  });

  it('sets, lists and drops runtime fixtures on PUT, GET and DELETE /_emulator/fixtures', async () => {
    const fixture = {
      operation: { method: 'GET', path: '/items' },
      response: { status: 429, headers: { 'retry-after': '1' } },
    };

    const put = await handle(putJson('/_emulator/fixtures', { fixtures: [fixture] }));
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ fixtures: [fixture] });
    expect((await emulator.fetch('https://api.vendor.example/v1/items')).status).toBe(429);
    expect(await (await handle(control('/_emulator/fixtures'))).json()).toEqual({
      fixtures: [fixture],
    });

    expect(
      (await handle(control('/_emulator/fixtures?operation=listItems', 'DELETE'))).status
    ).toBe(204);
    expect(emulator.runtimeFixtures.list()).toEqual([]);
  });

  it('sets a response sequence on PUT /_emulator/fixtures', async () => {
    const fixture = {
      operation: { method: 'GET', path: '/items' },
      responses: [{ status: 429 }, { status: 200 }],
    };
    const statusOfItems = async () =>
      (await emulator.fetch('https://api.vendor.example/v1/items')).status;

    expect((await handle(putJson('/_emulator/fixtures', { fixtures: [fixture] }))).status).toBe(
      200
    );
    expect([await statusOfItems(), await statusOfItems(), await statusOfItems()]).toEqual([
      429, 200, 200,
    ]);
  });

  it('answers 400 with the rejected fixtures, and sets none, when the spec rejects one', async () => {
    const response = await handle(
      putJson('/_emulator/fixtures', {
        fixtures: [{ operation: { method: 'GET', path: '/teams' }, response: { status: 200 } }],
      })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).rejected).toEqual([
      expect.objectContaining({ operation: 'GET /teams' }),
    ]);
    expect(emulator.runtimeFixtures.list()).toEqual([]);
  });

  it.each([
    ['not JSON', 'nope', 'not JSON'],
    ['no fixtures list', { fixture: {} }, '"fixtures"'],
    ['a fixture without an operation', { fixtures: [{ response: { status: 200 } }] }, 'operation'],
    [
      'a fixture without a status',
      { fixtures: [{ operation: { name: 'query boards' }, response: {} }] },
      'response',
    ],
    [
      'a fixture with both a response and responses',
      {
        fixtures: [
          {
            operation: { method: 'GET', path: '/items' },
            response: { status: 200 },
            responses: [{ status: 200 }],
          },
        ],
      },
      'either response or responses',
    ],
    [
      'an empty sequence',
      { fixtures: [{ operation: { method: 'GET', path: '/items' }, responses: [] }] },
      'responses must be a list',
    ],
    [
      'a sequence response without a status',
      { fixtures: [{ operation: { method: 'GET', path: '/items' }, responses: [{}] }] },
      'responses[0]',
    ],
  ])('answers 400 to a body with %s', async (_case, body, detail) => {
    const response = await handle(
      new Request(new URL('/_emulator/fixtures', 'http://emulator.invalid'), {
        method: 'PUT',
        body: typeof body === 'string' ? body : JSON.stringify(body),
      })
    );

    expect(response.status).toBe(400);
    expect((await response.json()).detail).toContain(detail);
  });

  it('answers 413, and sets none, to a fixtures body over the limit', async () => {
    const response = await handle(
      new Request(new URL('/_emulator/fixtures', 'http://emulator.invalid'), {
        method: 'PUT',
        body: ' '.repeat(MAX_CONTROL_BODY_BYTES + 1),
      })
    );

    expect(response.status).toBe(413);
    expect(emulator.runtimeFixtures.list()).toEqual([]);
  });

  it('describes an operation on GET /_emulator/operations/<id>', async () => {
    const response = await handle(control('/_emulator/operations/listItems'));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ id: 'listItems', method: 'GET', path: '/items' });
    expect((await handle(control('/_emulator/operations/deleteItem'))).status).toBe(404);
  });

  it('answers 404 naming the endpoints to unknown paths', async () => {
    const response = await handle(control('/_emulator/unknown'));

    expect(response.status).toBe(404);
    expect((await response.json()).detail).toContain('/_emulator/calls');
  });
});

describe('createEmulatorControlHandler with combined emulators', () => {
  const vendor = (host: string): OpenApiDocument => ({
    ...spec,
    servers: [{ url: `https://${host}/v1` }],
  });
  let combined: ReturnType<typeof combineEmulators>;
  let handle: ReturnType<typeof createEmulatorControlHandler>;

  beforeEach(async () => {
    combined = combineEmulators({
      first: createEmulatorFetch({ specs: [vendor('first.example')] }),
      second: createEmulatorFetch({ specs: [vendor('second.example')] }),
    });
    handle = createEmulatorControlHandler(combined);
    await combined.fetch('https://first.example/v1/items');
    await combined.fetch('https://second.example/v1/items');
    await combined.fetch('https://second.example/v1/items');
  });

  it('answers only one connector’s calls, counted from its first, with ?connector=', async () => {
    const { calls, total } = await (
      await handle(control('/_emulator/calls?connector=second&since=1'))
    ).json();

    expect(calls).toEqual([
      expect.objectContaining({
        request: 'GET https://second.example/v1/items',
        connector: 'second',
      }),
    ]);
    expect(total).toBe(2);
  });

  it('resets and lists only that connector’s calls and operations', async () => {
    expect((await handle(control('/_emulator/reset?connector=first', 'POST'))).status).toBe(204);
    expect(combined.calls.map(({ connector }) => connector)).toEqual(['second', 'second']);

    const { operations } = await (
      await handle(control('/_emulator/operations?connector=first'))
    ).json();
    expect(operations).toEqual([expect.objectContaining({ id: 'listItems', connector: 'first' })]);
  });

  it('answers 400 naming the connectors to an unknown connector', async () => {
    const response = await handle(control('/_emulator/calls?connector=third'));

    expect(response.status).toBe(400);
    expect((await response.json()).detail).toBe(
      'connector=third: the emulator serves first, second'
    );
  });

  it('sets, lists and drops one connector’s runtime fixtures with ?connector=', async () => {
    const fixture = { operation: { method: 'GET', path: '/items' }, response: { status: 429 } };

    const ambiguous = await handle(putJson('/_emulator/fixtures', { fixtures: [fixture] }));
    expect(ambiguous.status).toBe(400);
    expect((await ambiguous.json()).rejected[0].violations[0].code).toBe('connector');

    const put = await handle(
      putJson('/_emulator/fixtures?connector=second', { fixtures: [fixture] })
    );
    expect(await put.json()).toEqual({ fixtures: [{ ...fixture, connector: 'second' }] });
    expect((await combined.fetch('https://second.example/v1/items')).status).toBe(429);
    expect((await combined.fetch('https://first.example/v1/items')).status).toBe(200);
    expect(await (await handle(control('/_emulator/fixtures?connector=first'))).json()).toEqual({
      fixtures: [],
    });

    await handle(control('/_emulator/fixtures?connector=second', 'DELETE'));
    expect(combined.runtimeFixtures.list()).toEqual([]);
  });

  it('describes one connector’s operation with ?connector=', async () => {
    const response = await handle(control('/_emulator/operations/listItems?connector=second'));

    expect(await response.json()).toMatchObject({ id: 'listItems', connector: 'second' });
  });

  it('serves MCP tools that take the connector', async () => {
    const callTool = async (name: string, args: Record<string, unknown>) => {
      const response = await handle(
        new Request(new URL('/_emulator/mcp', 'http://emulator.invalid'), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        })
      );
      return (await response.json()).result;
    };
    const fixtures = [{ operation: { method: 'GET', path: '/items' }, response: { status: 503 } }];

    expect((await callTool('set_fixtures', { fixtures })).isError).toBe(true);
    expect((await callTool('set_fixtures', { fixtures, connector: 'first' })).isError).toBeFalsy();
    expect((await combined.fetch('https://first.example/v1/items')).status).toBe(503);
    expect(
      JSON.parse((await callTool('list_calls', { connector: 'first' })).content[0].text)
    ).toEqual({
      calls: [expect.anything(), expect.objectContaining({ status: 503 })],
      total: 2,
    });
    expect((await callTool('reset', { connector: 'third' })).isError).toBe(true);
  });

  it('answers 400 to ?connector= when the emulator serves one connector', async () => {
    const single = createEmulatorControlHandler(createEmulatorFetch({ specs: [spec] }));

    expect((await single(control('/_emulator/calls?connector=first'))).status).toBe(400);
  });
});

describe('createEmulatorControlHandler event endpoints', () => {
  const postJson = (path: string, body: unknown) =>
    new Request(new URL(path, 'http://emulator.invalid'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const setup = () => {
    const emulator = createEmulatorFetch({ specs: [spec] });
    const received: string[] = [];
    // Kibana's ingest route: echoes the handshake's challenge, accepts everything else.
    const fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
      received.push(String(url));
      const body = JSON.parse(String(init?.body));
      return typeof body.challenge === 'string'
        ? Response.json({ challenge: body.challenge })
        : Response.json({ ok: true }, { status: 202 });
    }) as unknown as typeof globalThis.fetch;
    const events = createEventSender({
      connectors: {
        hooks: {
          connectorTypeId: '.inboundWebhook',
          handshake: {
            body: { challenge: 'abc' },
            expect: { status: 200, body: { challenge: 'abc' } },
          },
          events: {
            order: {
              emits: ['received'],
              body: { orderId: '1' },
              responses: [
                {
                  operation: { method: 'GET', path: '/items' },
                  response: { status: 200, body: [] },
                },
              ],
            },
          },
        },
      },
      setFixtures: (fixtures) => emulator.runtimeFixtures.set(fixtures),
      fetch,
    });
    return { emulator, received, handle: createEmulatorControlHandler(emulator, { events }) };
  };

  it('registers a Kibana connector after the handshake, sends an event, and lists the deliveries', async () => {
    const { emulator, received, handle } = setup();

    const subscribed = await handle(
      postJson('/_emulator/subscriptions', {
        connectorId: 'abc-123',
        token: 'id.secret',
        kibanaUrl: 'http://localhost:5601',
      })
    );
    const sent = await handle(postJson('/_emulator/events', { event: 'order' }));
    const deliveries = await (await handle(control('/_emulator/deliveries?since=1'))).json();

    expect(subscribed.status).toBe(201);
    expect(await subscribed.json()).toEqual({
      subscriptions: [
        { connector: 'hooks', connectorId: 'abc-123', kibanaUrl: 'http://localhost:5601' },
      ],
      handshake: expect.objectContaining({ status: 200, body: { challenge: 'abc' } }),
    });
    expect(await sent.json()).toEqual({
      connector: 'hooks',
      event: 'order',
      url: 'http://localhost:5601/api/actions/events/.inboundWebhook/abc-123',
      status: 202,
      body: { ok: true },
    });
    expect(received).toHaveLength(2);
    expect(deliveries).toEqual({
      deliveries: [expect.objectContaining({ event: 'order' })],
      total: 2,
    });
    expect(emulator.runtimeFixtures.list()).toEqual([
      expect.objectContaining({ operation: { method: 'GET', path: '/items' } }),
    ]);
    expect((await (await handle(control('/_emulator/events'))).json()).events).toEqual([
      { connector: 'hooks', event: 'order', emits: ['received'] },
    ]);
  });

  it('answers 409 to an event before a Kibana connector is registered, and 400 to an invalid body', async () => {
    const { handle } = setup();

    const early = await handle(postJson('/_emulator/events', { event: 'order' }));
    const invalid = await handle(postJson('/_emulator/subscriptions', { connectorId: 'abc' }));

    expect(early.status).toBe(409);
    expect((await early.json()).detail).toContain('hooks has no Kibana connector to send to');
    expect(invalid.status).toBe(400);
  });

  it('empties the deliveries on POST /_emulator/reset', async () => {
    const { handle } = setup();
    await handle(
      postJson('/_emulator/subscriptions', {
        connectorId: 'abc-123',
        token: 'id.secret',
        kibanaUrl: 'http://localhost:5601',
      })
    );

    await handle(control('/_emulator/reset', 'POST'));

    expect(await (await handle(control('/_emulator/deliveries'))).json()).toEqual({
      deliveries: [],
      total: 0,
    });
  });

  it('answers 404 to the event endpoints when no connector has event fixtures', async () => {
    const handle = createEmulatorControlHandler(createEmulatorFetch({ specs: [spec] }));

    expect((await handle(control('/_emulator/events'))).status).toBe(404);
  });
});

describe('isControlPath', () => {
  it.each([
    ['/_emulator', true],
    ['/_emulator/calls', true],
    ['/_emulator?x=1', true],
    ['/_emulators', false],
    ['/items', false],
    ['http://vendor.example/_emulator/calls', false],
  ])('%s: %s', (path, expected) => {
    expect(isControlPath(path)).toBe(expected);
  });
});
