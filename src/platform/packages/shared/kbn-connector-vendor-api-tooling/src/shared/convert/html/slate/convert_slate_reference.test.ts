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

  describe('card layout', () => {
    const row = (...cells: string[]) =>
      `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
    const cardTable = (headers: string[], ...rows: string[]) =>
      `<div class="table-responsive"><table><thead><tr>${headers
        .map((header) => `<th>${header}</th>`)
        .join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
    const card = `<html><body>
<section id="check-endpoint"><h3>Check an IP address</h3>
<p><span class="badge">GET</span> <code>https://api.abuseipdb.com/api/v2/check</code></p>
<h4 id="check-parameters">Parameters</h4>
${cardTable(
  ['Field', 'In', 'Type', 'Required', 'Default', 'Constraints', 'Description'],
  row('<code>ipAddress</code>', 'query', 'string', 'yes', '', '', '<p>An address.</p>'),
  row('<code>maxAgeInDays</code>', 'query', 'integer', 'no', '30', '<div>1–365</div>', '')
)}
<h4>Responses</h4>
<h4>Example request</h4>
<pre><code class="language-bash">curl -G https://api.abuseipdb.com/api/v2/check</code></pre>
<h4>Example response <code>200</code></h4>
<pre><code class="language-json">{"data": {"ipAddress": "1.2.3.4"}}</code></pre>
</section>
<section id="report-endpoint"><h3>Report an IP address</h3>
<p><span class="badge">POST</span> <code>https://api.abuseipdb.com/api/v2/report</code></p>
<h4 id="report-parameters">Parameters</h4><p>None.</p>
<h4>Request body</h4>
<p>Content type: <code>application/x-www-form-urlencoded, application/json</code></p>
${cardTable(
  ['Field', 'Type', 'Required', 'Default', 'Constraints', 'Description'],
  row('<code>ip</code>', 'string', 'yes', '', '', ''),
  row('<code>comment</code>', 'string, nullable', 'no', '', '<div>max length 1024</div>', '')
)}
<h4>Example response <code>200</code></h4>
<pre><code class="language-json">{"data": {"abuseConfidenceScore": 52}}</code></pre>
</section></body></html>`;

    it('reads the method, URL, parameters, body and example of each section', () => {
      const { paths: cardDocumentPaths, servers } = convertSlateReference({
        format: 'abuseipdb-html',
        html: card,
      });
      const cardPaths = cardDocumentPaths as Record<string, Record<string, ConvertedOperation>>;
      expect(servers).toEqual([{ url: 'https://api.abuseipdb.com/api/v2' }]);
      expect(Object.keys(cardPaths)).toEqual(['/check', '/report']);
      expect(cardPaths['/check'].get).toMatchObject({
        operationId: 'check-endpoint',
        summary: 'Check an IP address',
        parameters: [
          {
            name: 'ipAddress',
            in: 'query',
            required: true,
            description: 'An address.',
            schema: { type: 'string' },
          },
          {
            name: 'maxAgeInDays',
            in: 'query',
            required: false,
            schema: { type: 'integer', default: 30, minimum: 1, maximum: 365 },
          },
        ],
        responses: { '200': { content: { 'application/json': { example: { data: {} } } } } },
      });
      expect(cardPaths['/report'].post).toMatchObject({
        parameters: [],
        requestBody: {
          content: {
            'application/x-www-form-urlencoded': {
              schema: {
                required: ['ip'],
                properties: { ip: { type: 'string' }, comment: { maxLength: 1024 } },
              },
            },
          },
        },
      });
    });
  });

  it('takes the version it is given', () => {
    expect(
      convertSlateReference({ format: 'abuseipdb-html', html: page, version: '2' })
    ).toMatchObject({ info: { version: '2' } });
  });

  it('throws on a page without endpoints', () => {
    expect(() =>
      convertSlateReference({ format: 'abuseipdb-html', html: '<html><body></body></html>' })
    ).toThrow(/No operations found/);
  });

  it('recognizes its formats', () => {
    expect(isSlateReferenceFormat('abuseipdb-html')).toBe(true);
    expect(isSlateReferenceFormat('otx-html')).toBe(false);
  });
});
