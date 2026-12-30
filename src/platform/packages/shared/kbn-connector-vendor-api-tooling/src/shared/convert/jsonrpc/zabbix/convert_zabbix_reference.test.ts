/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { convertZabbixReference } from './convert_zabbix_reference';

const BASE = 'https://www.zabbix.com/documentation/8.0/en/manual/api/reference';

// The markup of Zabbix's reference pages, cut down to what the converter reads.
const page = (title: string, body: string) =>
  `<html><body><div class="header"><h1 class="title">Docs</h1></div>
   <h1 id="${title.replace('.', '-')}">${title}</h1>${body}</body></html>`;

const table = (header: string, rows: ReadonlyArray<readonly string[]>) =>
  `<div class="table-wrapper"><table><thead><tr>${header
    .split('|')
    .map((cell) => `<th>${cell}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;

const hostObject = page(
  'Host object',
  `<h3 id="host">Host</h3><p>The host object has the following properties.</p>
   ${table('Property|Type|Description', [
     [
       'hostid',
       'ID',
       'ID of the host.<br /><br />Property behavior:<br />- read-only<br />- required for update operations',
     ],
     [
       'host',
       'string',
       'Technical name of the host.<br /><br />Property behavior:<br />- required for create operations',
     ],
     [
       'status',
       'integer',
       'Status of the host.<br /><br />Possible values:<br />0 - monitored;<br />1 - unmonitored.',
     ],
     ['flags', 'integer', 'Origin of the host.<br /><br />Property behavior:<br />- read-only'],
   ])}
   <h3 id="host-tag">Host tag</h3>
   ${table('Property|Type|Description', [
     ['tag', 'string', 'Host tag name.<br /><br />Property behavior:<br />- required.'],
     ['value', 'string', 'Host tag value.'],
   ])}`
);

const hostGet = page(
  'host.get',
  `<h3 id="description">Description</h3><p><code>integer/array host.get(object parameters)</code></p>
   <h3 id="parameters">Parameters</h3><p><code>(object)</code> Parameters defining the desired output.</p>
   ${table('Parameter|Type|Description', [
     ['hostids', 'ID/array', 'Return only hosts with the given host IDs.'],
     ['selectTags', 'query', 'Return a <code>tags</code> property with host tags.'],
     ['countOutput', 'boolean', 'These parameters are described in the reference commentary.'],
     ['output', 'query'],
   ])}
   <h3 id="return-values">Return values</h3><p><code>(integer/array)</code> Returns either:</p>
   <ul><li>an array of objects;</li><li>the count of retrieved objects.</li></ul>
   <h3 id="examples">Examples</h3>`
);

const hostUpdate = page(
  'host.update',
  `<h3 id="description">Description</h3><p><code>object host.update(object/array hosts)</code></p>
   <h3 id="parameters">Parameters</h3><p><code>(object/array)</code> Host properties to be updated.</p>
   <p>The <code>hostid</code> property must be defined for each host, all other properties are optional.</p>
   ${table('Parameter|Type|Description', [
     [
       'tags',
       'object/array',
       'Host <a href="/documentation/8.0/en/manual/api/reference/host/object#host-tag">tags</a> to replace the current host tags.',
     ],
     [
       'groups',
       'object/array',
       'Host groups to replace the current host groups.<br />The host groups must have only the <code>groupid</code> property defined.',
     ],
   ])}
   <h3 id="return-values">Return values</h3>
   <p><code>(object)</code> Returns an object containing the IDs of the updated hosts under the <code>hostids</code> property.</p>`
);

const hostDelete = page(
  'host.delete',
  `<h3 id="description">Description</h3><p><code>object host.delete(array hostIds)</code></p>
   <h3 id="parameters">Parameters</h3><p><code>(array)</code> IDs of hosts to delete.</p>
   <h3 id="return-values">Return values</h3>
   <p><code>(object)</code> Returns an object containing the IDs of the deleted hosts under the <code>hostids</code> property.</p>`
);

const convert = () =>
  convertZabbixReference({
    methods: [
      { url: `${BASE}/host/get`, html: hostGet },
      { url: `${BASE}/host/update`, html: hostUpdate },
      { url: `${BASE}/host/delete`, html: hostDelete },
    ],
    objects: [{ url: `${BASE}/host/object`, html: hostObject }],
  });

describe('convertZabbixReference', () => {
  it('names the API and its version after the reference', () => {
    expect(convert()).toEqual(
      expect.objectContaining({ openrpc: '1.3.2', info: { title: 'Zabbix API', version: '8.0' } })
    );
  });

  it('converts a get method: its parameter table, and the objects it returns or their count', () => {
    const [get] = convert().methods;

    expect(get).toEqual({
      name: 'host.get',
      paramStructure: 'by-name',
      'x-read-only': true,
      params: [
        {
          name: 'hostids',
          schema: { type: ['string', 'integer', 'array'], items: { type: ['string', 'integer'] } },
        },
        { name: 'selectTags', schema: { type: ['string', 'array'], items: { type: 'string' } } },
        { name: 'countOutput', schema: { type: 'boolean' } },
        { name: 'output', schema: { type: ['string', 'array'], items: { type: 'string' } } },
      ],
      result: {
        name: 'result',
        schema: {
          type: ['array', 'string'],
          items: {
            type: 'object',
            properties: {
              hostid: { type: 'string', pattern: '^[0-9]+$' },
              host: { type: 'string' },
              status: { type: 'string', pattern: '^-?[0-9]+$' },
              flags: { type: 'string', pattern: '^-?[0-9]+$' },
              // Added by selectTags.
              tags: {},
            },
          },
        },
      },
    });
  });

  it('converts an update method: the object properties it may change, and its own parameters', () => {
    const [, update] = convert().methods;

    expect(update).toEqual({
      name: 'host.update',
      paramStructure: 'by-name',
      'x-params-list': true,
      params: [
        // Read-only, but how the host to update is named.
        { name: 'hostid', schema: { type: ['string', 'integer'] }, required: true },
        { name: 'host', schema: { type: 'string' } },
        { name: 'status', schema: { type: ['integer', 'string'] } },
        {
          name: 'tags',
          schema: {
            type: ['object', 'array'],
            properties: { tag: { type: 'string' }, value: { type: 'string' } },
            required: ['tag'],
            items: {
              type: 'object',
              properties: { tag: { type: 'string' }, value: { type: 'string' } },
              required: ['tag'],
            },
          },
        },
        {
          name: 'groups',
          schema: expect.objectContaining({
            items: {
              type: 'object',
              properties: { groupid: { type: ['string', 'integer'] } },
              required: ['groupid'],
              additionalProperties: false,
            },
          }),
        },
      ],
      result: {
        name: 'result',
        schema: {
          type: 'object',
          properties: {
            hostids: { type: 'array', items: { type: 'string', pattern: '^[0-9]+$' } },
          },
          required: ['hostids'],
        },
      },
    });
  });

  it('converts a method that takes an array of IDs as its whole params', () => {
    const [, , remove] = convert().methods;

    expect(remove).toEqual(
      expect.objectContaining({
        params: [
          {
            name: 'hostIds',
            schema: { type: 'array', items: { type: ['string', 'integer'] } },
            required: true,
          },
        ],
        'x-params-value': true,
      })
    );
  });

  it('needs the object page of each method and a signature on each method page', () => {
    expect(() =>
      convertZabbixReference({ methods: [{ url: `${BASE}/host/get`, html: hostGet }], objects: [] })
    ).toThrow('host.get needs host/object');
    expect(() =>
      convertZabbixReference({
        methods: [{ url: `${BASE}/host/get`, html: page('host.get', '<p>Gone</p>') }],
        objects: [{ url: `${BASE}/host/object`, html: hostObject }],
      })
    ).toThrow('has no signature');
  });
});
