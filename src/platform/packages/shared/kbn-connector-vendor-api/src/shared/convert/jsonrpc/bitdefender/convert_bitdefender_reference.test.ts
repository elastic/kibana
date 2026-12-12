/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { convertBitdefenderReference } from './convert_bitdefender_reference';

const BASE = 'https://www.bitdefender.com/business/support/en';

// The markup of Bitdefender's reference pages, cut down to what the converter reads: nested
// sections, each titled.
const section = (title: string, body: string) =>
  `<section class="section"><div class="titlepage"><div><div class="title"><h2 class="title">${title}</h2></div></div></div>${body}</section>`;

const table = (header: string, rows: ReadonlyArray<readonly string[]>) =>
  `<div class="informaltable"><table><thead><tr>${header
    .split('|')
    .map((cell) => `<th>${cell}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;

const page = (name: string, body: string) => ({
  url: `${BASE}/77209-1-${name.toLowerCase()}.html`,
  html: `<html><body><article>${section(name, body)}</article></body></html>`,
});

const general = section(
  'General parameters',
  table('Parameter|Description|Included in request|Type|Value requirements', [
    ['id', 'The request ID.', 'Mandatory', 'String', 'Any string.'],
  ])
);

const example = (response: string) =>
  section(
    'Example',
    `<p>Request:</p><pre>{"method": "x"}</pre><p>Response:</p><pre>${response}</pre>`
  );

const addToBlocklist = page(
  'addToBlocklist',
  section(
    'Parameters',
    `${table('Parameter|Type|Optional|Description', [
      ['hashType', 'Integer', 'No', 'The type of hash.'],
      ['hashList', 'Array of strings', 'No', 'The hashes.'],
      ['sourceInfo', 'String', 'Yes', 'Why they are blocked.'],
      ['rules', 'Array of objects', 'Yes', 'Connection rules.'],
    ])}${section(
      'Objects',
      section(
        'rules',
        table('Parameter|Type|Optional|Description', [
          ['ruleName', 'String', 'No', 'The rule name.'],
          ['port', 'Integer', 'Yes', 'The port.'],
        ])
      )
    )}${general}`
  ) + example('{"id": "1", "jsonrpc": "2.0", "result": true}')
);

const getBlocklistItems = page(
  'getBlocklistItems',
  section(
    'Parameters',
    table('Parameter|Type|Optional|Description', [
      ['page', 'Number', 'Yes', 'The page.'],
      ['scanSettings', 'Array', 'No', 'Object with the scan settings, set only when type is 4.'],
    ])
  ) +
    // Hand-written: a non-breaking space, an unquoted key, a missing comma and a placeholder.
    example(`{
  "id": "1",
  "jsonrpc": "2.0",
  "result": {
    page: 1
    "items": [
      {"id": "a1", "hashType": 1, "removed": True},
      "...": "..."
    ]
  }
}`)
);

const isolate = page(
  'createIsolateEndpointTask',
  `<p>Important: This method has been updated to version 1.2.</p>` +
    section(
      'Parameters',
      table('Parameter|Type|Optional|Description', [
        ['endpointIds', 'Array of strings', 'No, it is mandatory', 'The endpoints.'],
      ])
    ) +
    example('{"id": "1", "jsonrpc": "2.0", "result": ["t1", "t2"]}') +
    section(
      'Version 1.1',
      section(
        'Parameters',
        table('Parameter|Type|Optional|Description', [
          ['endpointId', 'String', 'No', 'The endpoint.'],
        ])
      ) +
        // Two examples in one block, the second cut short.
        section(
          'Example',
          `<pre>For one endpoint:
{"id": "1", "jsonrpc": "2.0", "result": ["t1"]}
For another:
{"id": "2", "jsonrpc": "2.0", "result": ["t2"]</pre>`
        )
    )
);

describe('convertBitdefenderReference', () => {
  it('reads params, their nested objects and a result inferred from the example', () => {
    const {
      info,
      methods: [method],
    } = convertBitdefenderReference({ pages: [addToBlocklist], version: '1.0' });

    expect(info).toEqual({ title: 'Bitdefender GravityZone API', version: '1.0' });
    expect(method).toEqual({
      name: 'addToBlocklist',
      paramStructure: 'by-name',
      params: [
        { name: 'hashType', schema: { type: 'integer' }, required: true },
        { name: 'hashList', schema: { type: 'array', items: { type: 'string' } }, required: true },
        { name: 'sourceInfo', schema: { type: 'string' } },
        {
          name: 'rules',
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: { ruleName: { type: 'string' }, port: { type: 'integer' } },
            },
          },
        },
      ],
      result: { name: 'result', schema: { type: 'boolean' } },
    });
  });

  it('reads hand-written examples, marks get methods read-only, and takes a plain Array as PHP does', () => {
    const {
      methods: [method],
    } = convertBitdefenderReference({ pages: [getBlocklistItems], version: '1.0' });

    expect(method['x-read-only']).toBe(true);
    expect(method.params).toEqual([
      { name: 'page', schema: { type: 'number' } },
      // Required, but set only in some cases.
      { name: 'scanSettings', schema: { type: ['array', 'object'] } },
    ]);
    expect(method.result?.schema).toEqual({
      type: 'object',
      properties: {
        page: { type: 'integer' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              hashType: { type: 'integer' },
              removed: { type: 'boolean' },
            },
          },
        },
      },
    });
  });

  it('reads the version asked for: the page top for the latest, or an earlier version’s section', () => {
    const latest = convertBitdefenderReference({ pages: [isolate], version: '1.2' }).methods[0];
    const earlier = convertBitdefenderReference({ pages: [isolate], version: '1.1' }).methods[0];

    expect(latest.params.map(({ name }) => name)).toEqual(['endpointIds']);
    expect(earlier.params.map(({ name }) => name)).toEqual(['endpointId']);
    expect(earlier.result?.schema).toEqual({ type: 'array', items: { type: 'string' } });
    expect(() => convertBitdefenderReference({ pages: [isolate], version: '1.0' })).toThrow(
      'documents createIsolateEndpointTask at version 1.2 and earlier, not 1.0'
    );
  });

  it('refuses a page with no example response', () => {
    expect(() =>
      convertBitdefenderReference({
        pages: [page('getPoliciesList', section('Parameters', ''))],
        version: '1.0',
      })
    ).toThrow('shows no response with a result for version 1.0');
  });
});
