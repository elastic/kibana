/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonSchema } from '../../../../emulator/schema/types';
import { convertForescoutReference, errorRowsOf } from './convert_forescout_reference';

const URL_BASE = 'https://docs.example.com/eyeextend-web-api-plugin/';

const TOKEN = 'u7jV0PcoXLh5KKAJ.geOP9LCLtbUCVK6w.d3KJFWYWhuAwU0br';

// The pages of the guide, cut down: MadCap Flare wraps the topic in #mc-main-content, writes URI
// templates as code and cite spans, and gives raw HTTP messages without an empty line before the body.
const page = (body: string) =>
  `<html><body><nav><p>https://{EM.IP}/api/nav</p></nav><div role="main" id="mc-main-content">${body}</div></body></html>`;

const LOGIN_PAGE = page(`
<h1>RESTful Web Service Interaction</h1>
<div class="section"><h2>Request Messages</h2>
<p>The following example shows a typical request message:</p><pre>GET https://{EM.IP}/api/hosts
Host: {EM.IP}
Authorization: ${TOKEN}
Accept: application/hal+json</pre>
<p>The following example shows a typical response message:</p><pre>HTTP/1.1 200 OK
Content-Type: application/hal+json
[
    { "name": "in-group" }
]
</pre></div>
<div class="section"><h2>JSON Web Token (JWT) Authentication</h2>
<ul><li>The target URI is <code>https://{EM.IP}/api/login</code></li></ul>
<pre>POST https://{EM.IP}/api/login
Host: {EM.IP}
Content-Type: application/x-www-form-urlencoded
username={user}&amp;password={pwd}</pre>
<pre>HTTP/1.1 200 OK
Date: Wed, 15 Nov 2013 04:58:08 GMT
Content-Type: text/plain;charset=ISO-8859-1
${TOKEN}
</pre></div>`);

const ENDPOINTS_PAGE = page(`
<h1>Retrieve a
    List of Active Endpoints</h1>
<p>This transaction returns a list of endpoints.</p>
<div class="section"><h2>Basic Request</h2><p><code>https://{EM.IP}/api/hosts</code></p></div>
<div class="section"><h3>Example</h3><pre>GET https://{EM.IP}/api/hosts?va_netfunc=Windows HTTP/1.1
Host: {EM.IP}
Accept: application/hal+json</pre></div>
<div class="section"><h2>List Endpoints Selected by Policies</h2>
<p><code>https://{EM.IP}/api/hosts?matchRuleId=</code><span class="cite">{rule_ID},…,{rule_ID_n}</span></p></div>
<div class="section"><h2>Select Endpoints by Host Property Values</h2>
<p><code>https://{EM.IP}/api/hosts?</code><span class="cite">{prop}={val}</span></p>
<p><code>https://{EM.IP}/api/hosts?va_netfunc=Windows</code></p></div>
<div class="section"><h2>Applicable Response</h2><pre>HTTP/1.1 200 OK
Content-Type: application/hal+json
ETag: "0cb3980dc881b0b4e47165546"
{
  "hosts": [
    { "hostId": 170525084, "ip": "10.42.1.156", "mac": "0050568b007f" },
    { "hostId": 170524982, "ip": "10.42.1.54", "mac": null }
  ]
}</pre></div>`);

// The example's elision (`{. . .`) and missing closing brace, and a composite value with missing
// commas and a `{` where its last record should close, as the real page has them.
const RETRIEVE_PAGE = page(`
<h1>Retrieve Specified Host Property Values</h1>
<p>By default, this transaction returns all known property values for a specified endpoint.</p>
<ul>
<li>Based on endpoint IP address: <p><code>https://{EM.IP}/api/hosts/ip/</code><span class="cite">{ipv4}</span></p><p><code>https://{EM.IP}/api/hosts/ip/</code><span class="cite">{ipv4}</span><code>?fields=</code><span class="cite">{prop},..,{prop_n}</span></p></li>
<li>Based on endpoint MAC address: <p><code>https://{EM.IP}/api/hosts/mac/</code><span class="cite">{mac}</span></p></li>
<li>Based on the object ID: <p><code>https://{EM.IP}/api/hosts/</code><span class="cite">{obj_ID}</span></p></li>
</ul>
<pre>GET https://{EM.IP}/api/hosts/ip/180.10.10.24/?fields=va_funct HTTP/1.1
Host: {EM.IP}
Accept: application/hal+json</pre>
<pre>HTTP/1.1 200 OK
Content-Type: application/hal+json
{
    "host": {
        "ip": "10.42.1.143",
        "mac": "0050568b0091",
        "fields": {. . .
                  },
    "links": {
            "rel": "self",
            "href": "https://10.42.1.45/api/hosts/170525071"
        }
}</pre>
<pre>"online": {
          "timestamp": 1407233459,
          "value": "true"
          },</pre>
<pre>"comp_application": [
{
	"timestamp": 1407199458,
	"value": {
		"app_name": "Symantec Endpoint Protection"
		"app_user": "All Users"
 	  }
}
{
	"timestamp": 1407199458
	"value": {
		"app_name": "Microsoft Visual C++"
		"app_user": "All Users"
 	   }
{
],</pre>`);

const ERROR_PAGE = page(`
<h1>Web Service Error Responses</h1>
<table><col /><col /><col /><col />
<thead><tr><th>URL</th><th>Use Case</th><th>Message</th><th>HTTP Code</th></tr></thead>
<tbody>
<tr><td><p>/api/login/</p></td><td><p>User is not authenticated</p></td><td><p>Authentication failed for user {}.</p></td><td><p>401</p></td></tr>
<tr><td><p>/api/login/</p></td><td><p>Login to managed Appliance</p></td><td><p>Service not available from this server.</p></td><td><p>503</p></td></tr>
<tr><td><p>/api/hosts/</p></td><td><p>Error occurred while fetching hosts</p></td><td><p>Unable to retrieve endpoint information.</p></td><td><p>500</p></td></tr>
<tr><td><p>/api/hosts?matchRuleId=32132</p></td><td><p>Invalid policy or rule ID</p></td><td><p>Policy ID {} invalid or not found.</p></td><td><p>500</p></td></tr>
<tr><td><p>/api/hosts/ip/</p></td><td><p>Invalid IP</p></td><td><p>Invalid IP address {}.</p></td><td><p>400</p></td></tr>
<tr><td><p>/api/hosts/ip/</p></td><td><p>Host not found</p></td><td><p>Unable to find endpoint with IP address {}.</p></td><td><p>404</p></td></tr>
<tr><td><p>/api/hosts/ipv6/&lt;ipv6&gt;</p></td><td>Invalid IP</td><td>Unable to find enpoint with IP address [].</td><td>404</td></tr>
<tr><td><p>/api/hosts/mac/</p></td><td><p>Host not found</p></td><td><p>Unable to find endpoint with MAC address {}.</p></td><td><p>404</p></td></tr>
<tr><td><p>/api/hosts/id/</p></td><td><p>Invalid Host Id</p></td><td><p>Invalid Object ID {}.</p></td><td><p>400</p></td></tr>
<tr><td><p>/api/hosts/id/</p></td><td><p>Host not found</p></td><td><p>Unable to find endpoint with Object ID {}.</p></td><td><p>404</p></td></tr>
</tbody></table>`);

const PAGES: Record<string, string> = {
  'restful-web-service-interaction.htm': LOGIN_PAGE,
  'endpoints.htm': ENDPOINTS_PAGE,
  'web-service-retrieve.htm': RETRIEVE_PAGE,
  'error-responses.htm': ERROR_PAGE,
};

const convert = (pages: Record<string, string>) =>
  convertForescoutReference({
    pages: Object.entries(pages).map(([name, html]) => ({ url: `${URL_BASE}${name}`, html })),
  });

interface Parameter {
  readonly name: string;
  readonly in: string;
  readonly required: boolean;
  readonly style?: string;
  readonly explode?: boolean;
  readonly schema: JsonSchema;
}

interface Operation {
  readonly operationId: string;
  readonly summary?: string;
  readonly security?: unknown[];
  readonly parameters: Parameter[];
  readonly requestBody?: { content: Record<string, { schema: JsonSchema }> };
  readonly responses: Record<
    string,
    { description: string; content?: Record<string, { schema: JsonSchema }> }
  >;
}

const operationOf = (document: ReturnType<typeof convert>, path: string, method: string) =>
  (document.paths as Record<string, Record<string, Operation>>)[path][method];

const answerOf = (operation: Operation, mediaType = 'application/hal+json'): JsonSchema => {
  const content = operation.responses['200'].content;
  if (!content) throw new Error('no content');
  return content[mediaType].schema;
};

describe('convertForescoutReference', () => {
  const document = convert(PAGES);

  it('serves from any appliance, with the login token in the Authorization header', () => {
    expect(document.servers).toEqual([
      { url: 'https://{host}', variables: { host: { default: expect.any(String) } } },
    ]);
    expect(document.components).toEqual({
      securitySchemes: {
        Token: expect.objectContaining({ type: 'apiKey', in: 'header', name: 'Authorization' }),
      },
    });
    expect(document.security).toEqual([{ Token: [] }]);
  });

  it('converts the operations the catalog lists for the pages given, and no others', () => {
    expect(Object.keys(document.paths ?? {}).sort()).toEqual([
      '/api/hosts',
      '/api/hosts/id/{obj_ID}',
      '/api/hosts/ip/{ipv4}',
      '/api/hosts/mac/{mac}',
      '/api/login',
    ]);
    expect(operationOf(document, '/api/hosts', 'get')).toMatchObject({
      operationId: 'listHosts',
      summary: 'Retrieve a List of Active Endpoints',
      description: 'This transaction returns a list of endpoints.',
    });
  });

  it('describes the login: a form body with the username and password, answered with a JWT', () => {
    const login = operationOf(document, '/api/login', 'post');

    expect(login.security).toEqual([]);
    expect(login.requestBody?.content).toEqual({
      'application/x-www-form-urlencoded': {
        schema: {
          type: 'object',
          properties: { username: { type: 'string' }, password: { type: 'string' } },
          required: ['username', 'password'],
        },
      },
    });
    const token = answerOf(login, 'text/plain');
    expect(token).toEqual({ type: 'string', pattern: expect.any(String) });
    expect(new RegExp(token.pattern as string).test(TOKEN)).toBe(true);
    expect(new RegExp(token.pattern as string).test('<html>Login</html>')).toBe(false);
  });

  it('takes the named query parameters and any host property filter', () => {
    const { parameters } = operationOf(document, '/api/hosts', 'get');

    expect(parameters).toEqual([
      expect.objectContaining({ name: 'matchRuleId', in: 'query', schema: { type: 'string' } }),
      expect.objectContaining({
        name: 'hostProperties',
        in: 'query',
        style: 'form',
        explode: true,
        schema: { type: 'object', additionalProperties: { type: 'string' } },
      }),
    ]);
  });

  it('infers the answer from the example', () => {
    expect(answerOf(operationOf(document, '/api/hosts', 'get'))).toEqual({
      type: 'object',
      properties: {
        hosts: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              hostId: { type: 'integer' },
              ip: { type: 'string' },
              mac: { type: 'string', nullable: true },
            },
          },
        },
      },
    });
  });

  it('repairs a hand-typed example, with host property values as the fragments show them', () => {
    const host = answerOf(operationOf(document, '/api/hosts/ip/{ipv4}', 'get'))
      .properties as Record<string, JsonSchema>;
    const { properties } = host.host;

    expect(Object.keys(properties as object)).toEqual(['ip', 'mac', 'fields', 'links']);
    const { fields } = properties as Record<string, JsonSchema>;
    const { anyOf } = fields.additionalProperties as { anyOf: JsonSchema[] };
    expect(anyOf).toEqual([
      {
        type: 'object',
        properties: { timestamp: { type: 'integer' }, value: { type: 'string' } },
      },
      {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            timestamp: { type: 'integer' },
            value: {
              type: 'object',
              properties: { app_name: { type: 'string' }, app_user: { type: 'string' } },
            },
          },
        },
      },
    ]);
  });

  it('gives each host route its path parameter, and the fields of its templates', () => {
    expect(operationOf(document, '/api/hosts/ip/{ipv4}', 'get').parameters).toEqual([
      { name: 'ipv4', in: 'path', required: true, schema: { type: 'string', format: 'ipv4' } },
      expect.objectContaining({ name: 'fields', in: 'query', required: false }),
    ]);
    expect(operationOf(document, '/api/hosts/mac/{mac}', 'get').parameters).toEqual([
      { name: 'mac', in: 'path', required: true, schema: { type: 'string' } },
    ]);
  });

  it('serves the object-ID lookup at the route of the error table, with the page answer', () => {
    const byId = operationOf(document, '/api/hosts/id/{obj_ID}', 'get');

    expect(byId.operationId).toBe('getHostByObjectId');
    expect(byId.parameters).toEqual([
      { name: 'obj_ID', in: 'path', required: true, schema: { type: 'string' } },
    ]);
    expect(answerOf(byId)).toEqual(answerOf(operationOf(document, '/api/hosts/mac/{mac}', 'get')));
    expect(Object.keys(byId.responses)).toEqual(['200', '400', '404']);
  });

  it('takes the error statuses of each route from the error table', () => {
    expect(operationOf(document, '/api/login', 'post').responses).toMatchObject({
      '401': { description: 'User is not authenticated: Authentication failed for user {}.' },
      '503': { description: 'Login to managed Appliance: Service not available from this server.' },
    });
    // The rows of /api/hosts/ and of its queries are the list's; /api/hosts/ip/ has its own.
    expect(operationOf(document, '/api/hosts', 'get').responses['500']).toEqual({
      description:
        'Error occurred while fetching hosts: Unable to retrieve endpoint information. / Invalid policy or rule ID: Policy ID {} invalid or not found.',
    });
    expect(Object.keys(operationOf(document, '/api/hosts/ip/{ipv4}', 'get').responses)).toEqual([
      '200',
      '400',
      '404',
    ]);
  });

  it('reads the routes of the error table without their query, placeholder or trailing slash', () => {
    expect(errorRowsOf(ERROR_PAGE).map(({ route }) => route)).toEqual([
      '/api/login',
      '/api/login',
      '/api/hosts',
      '/api/hosts',
      '/api/hosts/ip',
      '/api/hosts/ip',
      '/api/hosts/ipv6',
      '/api/hosts/mac',
      '/api/hosts/id',
      '/api/hosts/id',
    ]);
  });

  it('needs the error page', () => {
    expect(() => convert({ 'endpoints.htm': ENDPOINTS_PAGE })).toThrow(
      'The Forescout Web API reference needs its error-responses.htm page'
    );
  });

  it('fails for a page without the template or example of one of its operations', () => {
    expect(() =>
      convert({
        'web-service-retrieve.htm': RETRIEVE_PAGE.replace(/\/api\/hosts\/mac\//g, '/api/devices/'),
        'error-responses.htm': ERROR_PAGE,
      })
    ).toThrow('has no URI template or example of GET /api/hosts/mac/{mac}');
    expect(() =>
      convert({
        'endpoints.htm': ENDPOINTS_PAGE.replace(/HTTP\/1\.1 200 OK/, ''),
        'error-responses.htm': ERROR_PAGE,
      })
    ).toThrow('has no URI template or example of GET /api/hosts');
  });

  it('fails for an operation the error table lists no errors for', () => {
    expect(() =>
      convert({
        'endpoints.htm': ENDPOINTS_PAGE,
        'error-responses.htm': ERROR_PAGE.replace(/\/api\/hosts(\/|\?)/g, '/api/devices$1'),
      })
    ).toThrow('error-responses.htm lists no errors for /api/hosts');
  });

  it('fails when no page documents an operation of the catalog', () => {
    expect(() =>
      convert({ 'about.htm': page('<h1>About</h1>'), 'error-responses.htm': ERROR_PAGE })
    ).toThrow('No operations found in the Forescout Web API reference');
  });
});
