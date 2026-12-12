/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenRpcDocument } from '../../emulator/protocols/jsonrpc/openrpc';
import { diffProtocolSnapshots } from '../../drift_checking/spec_diff/protocol_diff';
import { loadProtocolSpec, parseProtocolSnapshot, projectProtocolSpec } from './protocol_sources';

const ENDPOINT = 'https://rpc.example.com/api';
const SPEC_URL = 'https://specs.example.com/openrpc.json';

const document: OpenRpcDocument = {
  openrpc: '1.3.2',
  info: { title: 'Example', version: '2.1' },
  methods: [
    {
      name: 'item.get',
      description: 'Lists items.',
      paramStructure: 'by-name',
      params: [
        {
          name: 'ids',
          description: 'Item IDs.',
          schema: { type: 'array', items: { type: 'string' } },
        },
        { name: 'limit', schema: { type: 'integer', title: 'Limit' } },
      ],
      result: {
        name: 'items',
        schema: { type: 'array', items: { $ref: '#/components/schemas/item' } },
      },
      'x-read-only': true,
    },
    {
      name: 'item.delete',
      params: [
        { name: 'ids', schema: { type: 'array', items: { type: 'string' } }, required: true },
      ],
      result: { name: 'result', schema: { type: 'boolean' } },
      'x-params-value': true,
    },
    { name: 'unused', params: [] },
  ],
  components: {
    schemas: {
      item: {
        type: 'object',
        description: 'An item.',
        properties: { id: { type: 'string' }, parent: { $ref: '#/components/schemas/node' } },
      },
      node: {
        type: 'object',
        properties: { children: { type: 'array', items: { $ref: '#/components/schemas/node' } } },
      },
    },
  },
};

const spec = { format: 'openrpc' as const, document, endpoints: [ENDPOINT] };

describe('JSON-RPC sources', () => {
  describe('loadProtocolSpec', () => {
    it('reads an OpenRPC document, and refuses other documents', async () => {
      const load = (value: unknown) =>
        loadProtocolSpec({
          url: SPEC_URL,
          fetchText: async () => JSON.stringify(value),
          format: 'openrpc',
          endpoints: [ENDPOINT],
        });

      expect(await load(document)).toEqual(spec);
      await expect(load({ tools: [] })).rejects.toThrow('not an OpenRPC document');
      await expect(
        load({ ...document, methods: [document.methods[0], document.methods[0]] })
      ).rejects.toThrow('describes the method item.get more than once');
    });

    it("converts a Zabbix reference from its method pages and their APIs' object pages", async () => {
      const fetched: string[] = [];
      const base = 'https://www.zabbix.com/documentation/8.0/en/manual/api/reference/';
      const load = (pages?: readonly string[]) =>
        loadProtocolSpec({
          url: base,
          fetchText: async (url) => {
            fetched.push(url);
            throw new Error(`${url} is not served`);
          },
          format: 'zabbix-html',
          endpoints: [ENDPOINT],
          pages,
        });

      await expect(load()).rejects.toThrow('needs the pages of the methods');
      await expect(load(['host/get'])).rejects.toThrow('is not served');
      expect(fetched).toEqual([`${base}host/get`]);
    });

    it('converts a Bitdefender reference at the version its endpoints name', async () => {
      const reference =
        'https://www.bitdefender.com/business/support/en/77209-125277-public-api.html';
      const html = `<article><section><div class="title">getPoliciesList</div>
        <section><div class="title">Example</div>
        <pre>{"id": "1", "jsonrpc": "2.0", "result": {"total": 0}}</pre></section></section></article>`;
      const load = (endpoints: readonly string[]) =>
        loadProtocolSpec({
          url: reference,
          fetchText: async (url) => {
            expect(url).toBe(
              'https://www.bitdefender.com/business/support/en/77209-135303-getpolicieslist.html'
            );
            return html;
          },
          format: 'bitdefender-html',
          endpoints,
          pages: ['77209-135303-getpolicieslist.html'],
        });
      const api = 'https://cloudap.gravityzone.bitdefender.com/api';

      const loaded = await load([`${api}/v1.0/jsonrpc/policies`]);
      expect(loaded).toMatchObject({
        format: 'openrpc',
        document: { info: { version: '1.0' }, methods: [{ name: 'getPoliciesList' }] },
      });
      await expect(load([`${api}/jsonrpc/policies`])).rejects.toThrow('need one API version');
    });
  });

  describe('projectProtocolSpec', () => {
    it('keeps the methods used, with refs inlined and documentation stripped', () => {
      const projected = JSON.parse(projectProtocolSpec(spec, ['item.get', 'item.delete']));

      expect(projected).toEqual({
        openrpc: '1.3.2',
        info: { title: 'Example', version: '2.1' },
        methods: [
          {
            name: 'item.delete',
            params: [
              { name: 'ids', schema: { type: 'array', items: { type: 'string' } }, required: true },
            ],
            result: { name: 'result', schema: { type: 'boolean' } },
            'x-params-value': true,
          },
          {
            name: 'item.get',
            paramStructure: 'by-name',
            params: [
              { name: 'ids', schema: { type: 'array', items: { type: 'string' } } },
              { name: 'limit', schema: { type: 'integer' } },
            ],
            result: {
              name: 'items',
              schema: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    parent: { $ref: '#/components/schemas/node' },
                  },
                },
              },
            },
            'x-read-only': true,
          },
        ],
        // A recursive schema can't be inlined, so it stays with the refs to it.
        components: { schemas: { node: document.components?.schemas?.node } },
      });
    });

    it('reads its own snapshots back, for a converted reference too', () => {
      const snapshot = projectProtocolSpec(spec, ['item.get']);

      expect(
        projectProtocolSpec(parseProtocolSnapshot('zabbix-html', snapshot, [ENDPOINT]), [
          'item.get',
        ])
      ).toBe(snapshot);
    });
  });

  describe('diffProtocolSnapshots', () => {
    const snapshot = (methods: OpenRpcDocument['methods']) =>
      JSON.stringify({ ...document, methods, components: undefined });
    const [get, remove] = document.methods;
    const base = snapshot([get, remove]);
    const diff = (methods: OpenRpcDocument['methods']) =>
      diffProtocolSnapshots('openrpc', base, snapshot(methods)).map(({ kind, id, text }) => [
        kind,
        id,
        text,
      ]);

    it('reports a removed method, and a change in how a method takes its params', () => {
      expect(diff([{ ...get, 'x-params-list': true }])).toEqual([
        [
          'breaking',
          'jsonrpc-param-structure-changed',
          'item.get: how it takes its params changed',
        ],
        ['breaking', 'jsonrpc-method-removed', 'item.delete: the method was removed'],
      ]);
    });

    it('reports params that become required or go, and params that are added', () => {
      expect(
        diff([
          {
            ...get,
            params: [
              { name: 'ids', schema: { type: 'array', items: { type: 'string' } }, required: true },
              { name: 'offset', schema: { type: 'integer' } },
            ],
          },
          remove,
        ])
      ).toEqual([
        ['breaking', 'jsonrpc-input-required-changed', 'item.get: params.ids is now required'],
        ['breaking', 'jsonrpc-input-property-removed', 'item.get: params.limit was removed'],
        ['non-breaking', 'jsonrpc-input-property-added', 'item.get: params.offset was added'],
      ]);
    });

    it('reports a result that changes type, and a method that no longer only reads', () => {
      const { 'x-read-only': readOnly, ...writing } = get;
      expect(
        diff([
          { ...writing, result: { name: 'items', schema: { type: 'object' } } },
          { ...remove, result: { name: 'result', schema: { type: ['boolean', 'string'] } } },
        ])
      ).toEqual([
        [
          'breaking',
          'jsonrpc-output-type-changed',
          'item.get: result can now return type "object"',
        ],
        ['breaking', 'jsonrpc-output-schema-changed', 'item.get: result[] changed'],
        ['breaking', 'jsonrpc-read-only-changed', 'item.get: whether it only reads changed'],
        [
          'breaking',
          'jsonrpc-output-type-changed',
          'item.delete: result can now return type "string"',
        ],
      ]);
      expect(readOnly).toBe(true);
    });
  });
});
