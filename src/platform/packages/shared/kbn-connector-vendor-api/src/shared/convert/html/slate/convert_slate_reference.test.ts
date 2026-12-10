/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { convertSlateReference, isSlateReferenceFormat } from './convert_slate_reference';

interface ConvertedOperation {
  readonly parameters: readonly unknown[];
  readonly requestBody?: unknown;
  readonly responses: Readonly<Record<string, unknown>>;
}

const shell = (command: string) =>
  `<div class="highlight"><pre class="highlight shell tab-shell"><code>${command}</code></pre></div>`;

const json = (example: string) =>
  `<div class="highlight"><pre class="highlight json tab-json"><code>${example}</code></pre></div>`;

const table = (headers: string[], ...rows: string[][]) =>
  `<table><thead><tr>${headers.map((header) => `<th>${header}</th>`).join('')}</tr></thead>` +
  `<tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;

const page = `<!DOCTYPE html><html><body>
<h1 id="introduction">Introduction</h1>
${shell('curl https://api.abuseipdb.com/api/v2/introduction')}
<h1 id="check-endpoint">CHECK Endpoint</h1>
${shell(`# The IP to check.
curl -G https://api.abuseipdb.com/api/v2/check \\
  --data-urlencode "ipAddress=118.25.6.39" \\
  -d maxAgeInDays=90 \\
  -H "Key: YOUR_OWN_API_KEY"`)}
${json(`{
  "data": {
    "ipAddress": "118.25.6.39",
    "abuseConfidenceScore": 100,
    "reports": [
      { "reportedAt": "2018-12-20T20:55:14+00:00", "categories": [18, 22] },
      ...
    ]
  }
}`)}
${json('{ "errors": [ { "detail": "The max age in days must be between 1 and 365.", "status": 422 } ] }')}
${table(
  ['field', 'required', 'default', 'min', 'max'],
  ['ipAddress', 'yes', '', '', ''],
  ['maxAgeInDays', 'no', '30', '1', '365'],
  ['verbose', 'no', '', '', '']
)}
<h1 id="report-endpoint">REPORT Endpoint</h1>
${shell(`curl https://api.abuseipdb.com/api/v2/report \\
  --data-urlencode "ip=127.0.0.1" \\
  -d categories=18,22 \\
  -H "Key: YOUR_OWN_API_KEY"`)}
${json('{ "data": { "ipAddress": "127.0.0.1", "abuseConfidenceScore": 52 } }')}
${table(
  ['field', 'default', 'description'],
  ['ip', 'required', 'The IP to report.'],
  ['categories', 'required', 'Comma separated categories.'],
  ['comment', '', 'Related information.']
)}
<h1 id="bulk-report-endpoint">BULK-REPORT Endpoint</h1>
${shell(`curl https://api.abuseipdb.com/api/v2/bulk-report \\
  -F csv=@report.csv \\
  -H "Key: YOUR_OWN_API_KEY"`)}
${table(['field', 'required'], ['csv', 'yes'])}
<h1 id="clear-address-endpoint">CLEAR-ADDRESS Endpoint</h1>
${shell(`curl -X DELETE https://api.abuseipdb.com/api/v2/clear-address \\
  --data-urlencode "ipAddress=127.0.0.1" \\
  -H "Key: YOUR_OWN_API_KEY"`)}
${table(['field', 'required'], ['ipAddress', 'yes'])}
<h1 id="other-endpoint">OTHER Endpoint</h1>
${shell('curl https://elsewhere.example/api')}
</body></html>`;

describe('convertSlateReference', () => {
  const document = convertSlateReference({ format: 'abuseipdb-html', html: page });
  const paths = document.paths as Record<string, Record<string, ConvertedOperation>>;

  it('describes the server and security of the format', () => {
    expect(document).toMatchObject({
      openapi: '3.0.3',
      info: { title: 'AbuseIPDB API', version: '1' },
      servers: [{ url: 'https://api.abuseipdb.com/api/v2' }],
      components: {
        securitySchemes: { AbuseIpdbKey: { type: 'apiKey', in: 'header', name: 'Key' } },
      },
      security: [{ AbuseIpdbKey: [] }],
    });
  });

  it('reads the endpoint sections whose curl example calls the server', () => {
    expect(paths).toEqual({
      '/check': { get: expect.objectContaining({ operationId: 'check-endpoint' }) },
      '/report': { post: expect.anything() },
      '/bulk-report': { post: expect.anything() },
      '/clear-address': { delete: expect.anything() },
    });
  });

  it('reads the parameters of a GET with their requirement, type and bounds', () => {
    expect(paths['/check'].get.parameters).toEqual([
      { name: 'ipAddress', in: 'query', required: true, schema: { type: 'string' } },
      {
        name: 'maxAgeInDays',
        in: 'query',
        required: false,
        schema: { type: 'integer', minimum: 1, maximum: 365, default: 30 },
      },
      { name: 'verbose', in: 'query', required: false, schema: { type: 'string' } },
    ]);
  });

  it('infers the response from the success example, eliding its repeated items', () => {
    expect(paths['/check'].get.responses['200']).toMatchObject({
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              data: {
                type: 'object',
                properties: {
                  abuseConfidenceScore: { type: 'integer' },
                  reports: { type: 'array', items: { type: 'object' } },
                },
              },
            },
          },
          example: { data: expect.objectContaining({ ipAddress: '118.25.6.39' }) },
        },
      },
    });
  });

  it('sends the parameters of other methods in a form body', () => {
    expect(paths['/report'].post.requestBody).toEqual({
      required: true,
      content: {
        'application/x-www-form-urlencoded': {
          schema: {
            type: 'object',
            properties: {
              ip: { type: 'string', description: 'The IP to report.' },
              categories: { type: 'string', description: 'Comma separated categories.' },
              comment: { type: 'string', description: 'Related information.' },
            },
            required: ['ip', 'categories'],
          },
        },
      },
    });
    expect(paths['/bulk-report'].post.requestBody).toMatchObject({
      content: { 'multipart/form-data': { schema: { required: ['csv'] } } },
    });
    expect(paths['/clear-address'].delete.parameters).toEqual([
      { name: 'ipAddress', in: 'query', required: true, schema: { type: 'string' } },
    ]);
  });

  it('takes the version it is given', () => {
    expect(
      convertSlateReference({ format: 'abuseipdb-html', html: page, version: '2' })
    ).toMatchObject({ info: { version: '2' } });
  });

  it('throws on a page without endpoints', () => {
    expect(() =>
      convertSlateReference({ format: 'abuseipdb-html', html: '<html><body></body></html>' })
    ).toThrow(/No endpoints found/);
  });

  it('recognizes its formats', () => {
    expect(isSlateReferenceFormat('abuseipdb-html')).toBe(true);
    expect(isSlateReferenceFormat('otx-html')).toBe(false);
  });
});
