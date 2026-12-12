/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createEmulatorFetch } from '../../fetch/create_emulator_fetch';
import type { JsonRpcSpec } from './openrpc';

const ENDPOINT = 'https://zabbix.example.com/api_jsonrpc.php';

const spec: JsonRpcSpec = {
  format: 'openrpc',
  endpoints: [ENDPOINT],
  document: {
    openrpc: '1.3.2',
    info: { title: 'Example', version: '1.0' },
    methods: [
      {
        name: 'host.get',
        paramStructure: 'by-name',
        params: [
          { name: 'hostids', schema: { type: 'array', items: { type: 'string' } } },
          { name: 'limit', schema: { type: 'integer', minimum: 1 } },
        ],
        result: {
          name: 'result',
          schema: { type: 'array', items: { $ref: '#/components/schemas/host' } },
        },
        'x-read-only': true,
      },
      {
        name: 'host.update',
        paramStructure: 'by-name',
        params: [
          { name: 'hostid', schema: { type: 'string' }, required: true },
          { name: 'status', schema: { type: 'integer', enum: [0, 1] } },
        ],
        result: {
          name: 'result',
          schema: {
            type: 'object',
            properties: { hostids: { type: 'array', items: { type: 'string' } } },
            required: ['hostids'],
          },
        },
        'x-params-list': true,
      },
      {
        name: 'host.delete',
        params: [
          { name: 'hostids', schema: { type: 'array', items: { type: 'string' } }, required: true },
        ],
        result: { name: 'result', schema: { type: 'boolean' } },
        'x-params-value': true,
      },
      {
        name: 'math.add',
        paramStructure: 'by-position',
        params: [
          { name: 'a', schema: { type: 'number' }, required: true },
          { name: 'b', schema: { type: 'number' }, required: true },
        ],
        result: { name: 'sum', schema: { type: 'number' } },
      },
    ],
    components: {
      schemas: {
        host: {
          type: 'object',
          properties: { hostid: { type: 'string', pattern: '^[0-9]+$' }, name: { type: 'string' } },
          required: ['hostid'],
        },
      },
    },
  },
};

const post = async (
  emulatorFetch: typeof fetch,
  body: unknown,
  headers: Record<string, string> = { 'content-type': 'application/json' }
) => {
  const response = await emulatorFetch(ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: response.status === 204 ? undefined : await response.json(),
  };
};

const call = (method: string, params?: unknown, id: number | string = 1) => ({
  jsonrpc: '2.0',
  method,
  ...(params === undefined ? {} : { params }),
  id,
});

describe('JSON-RPC specs', () => {
  it('answers a call with a sample of its result, resolving refs into the document', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: { zabbix: spec } });

    const answer = await post(emulatorFetch, call('host.get', { hostids: ['10084'], limit: 1 }));

    expect(answer).toEqual({
      status: 200,
      body: {
        jsonrpc: '2.0',
        id: 1,
        result: [{ hostid: expect.stringMatching(/^[0-9]+$/), name: 'string' }],
      },
    });
    expect(calls).toEqual([
      expect.objectContaining({
        request: `POST ${ENDPOINT}`,
        operation: 'host.get',
        matched: { name: 'host.get', source: 'zabbix' },
        readOnly: true,
        requestViolations: [],
        responseViolations: [],
      }),
    ]);
  });

  it('answers unknown methods with "method not found"', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: { zabbix: spec } });

    const answer = await post(emulatorFetch, call('host.create', {}));

    expect(answer.body).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32601, message: 'The API has no method named host.create' },
    });
    expect(calls).toEqual([
      expect.objectContaining({
        requestViolations: [expect.objectContaining({ path: ['body', 'method'], code: 'method' })],
      }),
    ]);
  });

  it('answers params that break the method with "invalid params"', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: { zabbix: spec } });

    const answer = await post(emulatorFetch, call('host.get', { limit: 0, hostid: '1' }));

    expect(answer.body).toEqual({
      jsonrpc: '2.0',
      id: 1,
      error: { code: -32602, message: expect.stringContaining('declares no param named hostid') },
    });
    expect(calls[0].requestViolations).toEqual([
      expect.objectContaining({ path: ['body', 'params', 'limit'] }),
      expect.objectContaining({ path: ['body', 'params', 'hostid'], code: 'undeclared' }),
    ]);
    expect(calls[0]).toEqual(expect.objectContaining({ operation: 'host.get' }));
  });

  it('checks each object of a list of named params', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: { zabbix: spec } });

    const valid = await post(emulatorFetch, call('host.update', [{ hostid: '1', status: 1 }]));
    await post(emulatorFetch, call('host.update', [{ hostid: '1' }, { status: 2 }]));

    expect(valid.body).toEqual({ jsonrpc: '2.0', id: 1, result: { hostids: ['string'] } });
    expect(calls[1].requestViolations).toEqual([
      expect.objectContaining({ path: ['body', 'params', '1'], code: 'required' }),
      expect.objectContaining({ path: ['body', 'params', '1', 'status'] }),
    ]);
  });

  it('checks a param that is the whole params value, and params by position', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: { zabbix: spec } });

    await post(emulatorFetch, call('host.delete', ['1', '2']));
    await post(emulatorFetch, call('host.delete', { hostids: ['1'] }));
    await post(emulatorFetch, call('math.add', [1, 2]));
    await post(emulatorFetch, call('math.add', [1, 'two', 3]));
    await post(emulatorFetch, call('math.add', { a: 1, b: 2 }));

    expect(calls.map(({ requestViolations }) => requestViolations.map(({ path }) => path))).toEqual(
      [
        [],
        [['body', 'params']],
        [],
        [
          ['body', 'params', '1'],
          ['body', 'params', '2'],
        ],
        [['body', 'params']],
      ]
    );
  });

  it('answers a batch with a batch, and notifications with nothing', async () => {
    const { fetch: emulatorFetch } = createEmulatorFetch({ specs: { zabbix: spec } });

    const batch = await post(emulatorFetch, [
      call('math.add', [1, 2], 'a'),
      { jsonrpc: '2.0', method: 'math.add', params: [1, 2] },
      call('nope', [], 'b'),
    ]);
    const notification = await post(emulatorFetch, {
      jsonrpc: '2.0',
      method: 'math.add',
      params: [1, 2],
    });

    expect(batch).toEqual({
      status: 200,
      body: [
        { jsonrpc: '2.0', id: 'a', result: 0 },
        expect.objectContaining({ id: 'b', error: expect.objectContaining({ code: -32601 }) }),
      ],
    });
    expect(notification).toEqual({ status: 204, body: undefined });
  });

  it('refuses requests that are not JSON-RPC posts', async () => {
    const { fetch: emulatorFetch, calls } = createEmulatorFetch({ specs: { zabbix: spec } });

    const get = await emulatorFetch(ENDPOINT);
    const text = await post(emulatorFetch, call('math.add', [1, 2]), {
      'content-type': 'text/plain',
    });
    const invalid = await post(emulatorFetch, { method: 'math.add' });

    expect(get.status).toBe(405);
    expect(text.status).toBe(415);
    expect(invalid.body).toEqual(
      expect.objectContaining({ id: null, error: expect.objectContaining({ code: -32600 }) })
    );
    expect(calls.map(({ requestViolations }) => requestViolations[0]?.code)).toEqual([
      'transport',
      'transport',
      'request',
    ]);
  });

  describe('stored responses', () => {
    const stored = (name: string, body: unknown) => ({
      operation: { name },
      response: { status: 200, body },
    });

    it('answers with the first recording that conforms to the result, and rejects the others', async () => {
      const emulator = createEmulatorFetch({
        specs: { zabbix: spec },
        recordings: [
          {
            exchanges: [
              stored('host.get', [{ name: 'no id' }]),
              stored('host.get', [{ hostid: '10084', name: 'Zabbix server' }]),
            ],
          },
        ],
      });

      const answer = await post(emulator.fetch, call('host.get', {}));

      expect(answer.body).toEqual({
        jsonrpc: '2.0',
        id: 1,
        result: [{ hostid: '10084', name: 'Zabbix server' }],
      });
      expect(emulator.rejectedResponses).toEqual([
        {
          source: 'recording',
          operation: 'host.get',
          spec: 'zabbix',
          violations: [expect.objectContaining({ path: ['body', 'result', '0'] })],
        },
      ]);
    });

    it('serves fixtures that break the result, and reports them', async () => {
      const emulator = createEmulatorFetch({
        specs: { zabbix: spec },
        fixtures: [stored('math.add', 'three')],
      });

      const answer = await post(emulator.fetch, call('math.add', [1, 2]));

      expect(answer.body).toEqual({ jsonrpc: '2.0', id: 1, result: 'three' });
      expect(emulator.calls[0].responseViolations).toEqual([
        expect.objectContaining({ path: ['body', 'result'] }),
      ]);
    });
  });
});
