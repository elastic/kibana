/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { convertDuoReference, isDuoReferenceFormat } from './convert_duo_reference';

interface ConvertedOperation {
  readonly operationId?: string;
  readonly summary?: string;
  readonly parameters: ReadonlyArray<{
    readonly name: string;
    readonly in: string;
    readonly required: boolean;
    readonly schema: unknown;
  }>;
  readonly requestBody?: {
    readonly content: Record<string, { readonly schema: Record<string, unknown> }>;
  };
  readonly responses: Readonly<
    Record<string, { readonly content: Record<string, { schema: unknown; example?: unknown }> }>
  >;
}

const endpoint = (method: string, path: string) =>
  `<pre><code class="endpoint"><span class="http-method">${method}</span> ${path}</code></pre>`;

const header = (text: string) => `<p class="section-header">${text}</p>`;

const example = (text: string) => `<pre><code class="language-javascript">${text}</code></pre>`;

const table = (headers: string[], ...rows: string[][]) =>
  `<table><tbody><tr>${headers.map((text) => `<th>${text}</th>`).join('')}</tr>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;

const param = (name: string) => `<code class="param">${name}</code>`;

const codes = (...statuses: string[]) =>
  table(['Response', 'Code', 'Meaning'], ...statuses.map((status) => [status, '—', 'Meaning']));

const page = `<!DOCTYPE html><html><body>
<h2>API Details</h2>
${example('{ "stat": "FAIL", "code": 40002, "message": "Invalid request parameters" }')}
${table(['Response', 'Meaning'], ['200', 'Success.'], ['401', 'Unauthorized.'], ['429', 'Slow down.'])}
<h3>Retrieve Users</h3>
${endpoint('GET', '/admin/v1/users')}
${header('Parameters')}
${table(
  ['Parameter', 'Required?', 'Description'],
  [param('username'), 'Optional', 'The username.'],
  [param('email'), 'Required if username is not specified', 'The email.'],
  [param('custom_attributes.(attribute name)'), 'Optional', 'A custom attribute.']
)}
${table(
  ['Paging Parameter', 'Required?', 'Allow Multiple?', 'Description'],
  [param('limit'), 'Optional', 'No', 'At most this many.'],
  [param('user_ids'), 'Optional', 'Yes', 'The users.']
)}
${header('Response Codes')}
${codes('200', '400')}
${header('Example Request')}
${endpoint('GET', '/admin/v1/users?username=jsmith')}
${header('Example Response')}
${example(`200 OK
{
  "stat": "OK",
  "response": [{ "user_id": "DU3RP9I2WOC59VZX672N", "notes": "A note that wraps
    over two lines" }],
  "metadata": { "total_objects": 1 }
}`)}
<h3>Retrieve User by ID</h3>
${endpoint('GET', '/admin/v1/users/[user_id]')}
${header('Parameters')}
<p>This API endpoint has no parameters.</p>
${header('Response Codes')}
${codes('200', '404')}
${header('Example Response')}
${example('{ "stat": "OK", "response": { "user_id": "DU3RP9I2WOC59VZX672N" } }')}
<h3>Modify User</h3>
${endpoint('POST', '/admin/v1/users/[user_id]')}
${header('Parameters')}
${table(
  ['Parameter', 'Required?', 'Description'],
  [param('alias1...4'), 'Optional', 'Up to four aliases.'],
  [
    param('status'),
    'Required',
    `The status. ${table(['Value', 'Meaning'], [param('"active"'), 'Active.'])}`,
  ]
)}
${header('Example Response')}
<p>Same as <a href="#retrieve-user-by-id">Retrieve User by ID</a>.</p>
<h3>Authentication Logs</h3>
${endpoint('GET', '/admin/v2/logs/authentication')}
${header('Parameters')}
${table(
  ['Query Parameter', 'Required?', 'Allow Multiple?', 'Description'],
  [param('mintime'), 'Required', 'No', 'From.']
)}
<h4>Access Device</h4>
<p>The fields of the access device.</p>
${header('Example Response')}
${example('{ "stat": "OK", "response": { "authlogs": [] } }')}
<h3>/auth</h3>
${endpoint('POST', '/auth/v2/auth')}
${header('Parameters')}
${table(['Parameter', 'Required?', 'Description'], [param('factor'), 'Required', 'The factor.'])}
<p><b>Duo Push</b> or <b>Verified Duo Push</b></p>
${table(['Parameter', 'Required?', 'Description'], [param('device'), 'Required', 'The device.'])}
<h3>Groups</h3>
<h4>Retrieve Groups</h4>
${endpoint('GET', '/admin/v1/groups')}
${header('Parameters')}
${table(['Param', 'Required?', 'Description'], [param('group_ids'), 'Optional', 'The groups.'])}
<h4>Retrieve Group by ID</h4>
${endpoint('GET', '/admin/v1/groups/[group_id]')}
</body></html>`;

describe('convertDuoReference', () => {
  const document = convertDuoReference({ format: 'duo-html', html: page });
  const paths = document.paths as Record<string, Record<string, ConvertedOperation>>;
  const operation = (method: string, path: string): ConvertedOperation => paths[path][method];
  const parameterNames = ({ parameters }: ConvertedOperation) =>
    parameters.map(({ name, in: location, required }) =>
      [name, location, required ? 'required' : 'optional'].join(' ')
    );
  const bodySchemaOf = ({ requestBody }: ConvertedOperation) =>
    requestBody?.content['application/x-www-form-urlencoded'].schema;
  const successOf = ({ responses }: ConvertedOperation) =>
    responses['200'].content['application/json'];

  it('is a format of its own', () => {
    expect(isDuoReferenceFormat('duo-html')).toBe(true);
    expect(isDuoReferenceFormat('abuseipdb-html')).toBe(false);
  });

  it('converts the endpoints, without the example requests', () => {
    expect(
      Object.entries(paths).flatMap(([path, item]) =>
        Object.keys(item).map((method) => `${method} ${path}`)
      )
    ).toEqual([
      'get /admin/v1/users',
      'get /admin/v1/users/{user_id}',
      'post /admin/v1/users/{user_id}',
      'get /admin/v2/logs/authentication',
      'post /auth/v2/auth',
      'get /admin/v1/groups',
      'get /admin/v1/groups/{group_id}',
    ]);
    expect(document.servers).toEqual([
      {
        url: 'https://{hostname}',
        variables: { hostname: { default: 'api-xxxxxxxx.duosecurity.com' } },
      },
    ]);
    expect(document.security).toEqual([{ DuoHmac: [] }]);
  });

  it('names each operation after its heading', () => {
    const { operationId, summary } = operation('get', '/admin/v1/users/{user_id}');
    expect({ operationId, summary }).toEqual({
      operationId: 'retrieve-user-by-id',
      summary: 'Retrieve User by ID',
    });
  });

  it('reads the query parameters of every table, required only when the table says so outright', () => {
    expect(parameterNames(operation('get', '/admin/v1/users'))).toEqual([
      'username query optional',
      'email query optional',
      'limit query optional',
      'user_ids query optional',
    ]);
    expect(
      operation('get', '/admin/v1/users').parameters.find(({ name }) => name === 'user_ids')?.schema
    ).toEqual({ type: 'array', items: { type: 'string' } });
  });

  it('sends the parameters of other methods in a form body, without the values tables nest', () => {
    const modify = operation('post', '/admin/v1/users/{user_id}');
    expect(parameterNames(modify)).toEqual(['user_id path required']);
    expect(bodySchemaOf(modify)).toEqual({
      type: 'object',
      properties: {
        alias1: { type: 'string', description: 'Up to four aliases.' },
        alias2: { type: 'string', description: 'Up to four aliases.' },
        alias3: { type: 'string', description: 'Up to four aliases.' },
        alias4: { type: 'string', description: 'Up to four aliases.' },
        status: expect.objectContaining({ type: 'string' }),
      },
      required: ['status'],
    });
  });

  it('leaves the parameters that only some values of another need optional', () => {
    expect(bodySchemaOf(operation('post', '/auth/v2/auth'))?.required).toEqual(['factor']);
  });

  it('infers the success from the examples, in the envelope the page describes', () => {
    const { schema, example: shown } = successOf(operation('get', '/admin/v1/users'));
    expect(schema).toEqual({
      type: 'object',
      required: ['stat', 'response'],
      properties: {
        stat: { type: 'string', enum: ['OK'] },
        response: {
          type: 'array',
          items: {
            type: 'object',
            properties: { user_id: { type: 'string' }, notes: { type: 'string' } },
          },
        },
        metadata: { type: 'object', properties: { total_objects: { type: 'integer' } } },
      },
    });
    expect(shown).toEqual(
      expect.objectContaining({
        response: [{ user_id: 'DU3RP9I2WOC59VZX672N', notes: 'A note that wrapsover two lines' }],
      })
    );
  });

  it('takes the examples of the endpoint an example links to', () => {
    expect(successOf(operation('post', '/admin/v1/users/{user_id}')).example).toEqual({
      stat: 'OK',
      response: { user_id: 'DU3RP9I2WOC59VZX672N' },
    });
  });

  it('keeps the subsections of an endpoint, and stops at the next endpoint under them', () => {
    expect(successOf(operation('get', '/admin/v2/logs/authentication')).example).toEqual({
      stat: 'OK',
      response: { authlogs: [] },
    });
    expect(parameterNames(operation('get', '/admin/v1/groups'))).toEqual([
      'group_ids query optional',
    ]);
    expect(parameterNames(operation('get', '/admin/v1/groups/{group_id}'))).toEqual([
      'group_id path required',
    ]);
  });

  it('answers the statuses of the endpoint and of every signed request with the failure envelope', () => {
    const { responses } = operation('get', '/admin/v1/users/{user_id}');
    expect(Object.keys(responses)).toEqual(['200', '401', '404', '429']);
    expect(responses['404'].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/Failure',
    });
    expect(document).toMatchObject({
      components: {
        schemas: {
          Failure: {
            type: 'object',
            required: ['stat', 'code', 'message'],
            properties: {
              stat: { type: 'string', enum: ['FAIL'] },
              code: { type: 'integer' },
              message: { type: 'string' },
              message_detail: { type: 'string' },
            },
          },
        },
      },
    });
  });

  it('fails on a page with no endpoints', () => {
    expect(() =>
      convertDuoReference({
        format: 'duo-html',
        html: '<html><body><h3>Welcome</h3></body></html>',
      })
    ).toThrow('No operations found in the Duo API reference');
  });
});
