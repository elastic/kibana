/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { convertTenableScReference } from './convert_tenable_sc_reference';

const URL_BASE = 'https://docs.example.com/security-center/api/';

// The layouts of the reference, written small: a method in a panel, in a table and as a bare
// heading, a path listed under `{id}` and `{uuid}`, and examples with the mistakes the real ones have.
const SCAN_PAGE = `<div id="main-content">
<h3><style>.x{color:red}</style>/scan</h3><h5>Methods</h5>
<div class="panel"><div class="panelHeader"><b>GET</b></div><div class="panelContent">
  <p>Gets the list of Scans.</p>
  <h5>Fields Parameter</h5><div><p>The fields parameter takes the syntax</p><pre>?fields=&lt;field&gt;,...</pre></div>
  <h5>Filter Parameters</h5><p>usable - Only usable Scans.<br />manageable - Only manageable Scans.</p>
  <h5>Example Response</h5><pre>{
    "type" : "regular",
    "response" : {
      "usable" : [
        { "id" : "2", "name" : "test" }
        { "id" : "3", "name" : "test2" },
        ...
      ]
    },
    "error_code" : 0
  }</pre>
</div></div>
<h3>/scan/{id}/launch</h3><h3>/scan/{uuid}/launch</h3><h5>Methods</h5>
<div class="panel"><div class="panelHeader">
  <b> POST </b></div><div class="panelContent">
  <p>Launches the Scan.</p>
  <h5>Request Parameters</h5><pre>{
    "diagnosticTarget" : &lt;string&gt;
  }</pre>
</div></div>
<h3>/scan/{id}/copy</h3>
</div>`;

const RULE_PAGE = `<div id="main-content">
<h3>/acceptRiskRule</h3><h5>Methods</h5>
<div class="panel"><div class="panelHeader"><b>GET</b></div><div class="panelContent">
  <p>Gets the list of Accept Risk Rules.</p>
  <h5>Filters</h5><pre>repositoryIDs=&lt;number&gt;,... DEFAULT 0
pluginID=&lt;number&gt; | &lt;string&gt; "all" DEFAULT "all"</pre>
  <p>To obtain paginated results, add ?paginated=true</p>
</div></div>
<div class="panel"><div class="panelHeader"><b>POST</b></div><div class="panelContent">
  <p>Adds an Accept Risk Rule.</p>
  <h5>Request Parameters</h5><pre>{
    "name" : &lt;string&gt;,
    "type" : &lt;string&gt; "policy" | "plugin",
    "repository" : { "id" : &lt;number&gt; },
    "maxScanTime" : &lt;number&gt; DEFAULT 3600,
    "port" : &lt;number&gt; | &lt;string&gt; "any" DEFAULT "any"
  }</pre>
</div></div>
<h3>/acceptRiskRule/{id}</h3>
<div class="panel"><div class="panelHeader"><b>DELETE</b></div><div class="panelContent"><p>Deletes the rule.</p></div></div>
<h3>/acceptRiskRule/apply</h3>
<div class="panel"><div class="panelHeader"><b>POST</b></div><div class="panelContent"><p>Applies the rules.</p></div></div>
</div>`;

const SCANNER_PAGE = `<div id="main-content">
<h3>/scanner</h3><h5>Methods</h5>
<table><tbody><tr><th><h3>GET</h3></th></tr><tr><td><p>Gets the list of Scanners.</p>
  <h5>Request Query Parameters</h5><p>None</p>
  <h5>Example Response</h5><pre>{ "type" : "regular", "response" : [ { "id" : "12" } ], "error_code" : 0 }</pre>
</td></tr></tbody></table>
<table><tbody><tr><th><h3>POST</h3></th></tr><tr><td><p>Adds a Scanner.</p>
  <h5>Request Parameters</h5><pre>{
    "name" : &lt;string&gt;
  }</pre>
</td></tr></tbody></table>
</div>`;

const convert = (pages: Record<string, string>) =>
  convertTenableScReference({
    pages: Object.entries(pages).map(([name, html]) => ({ url: `${URL_BASE}${name}`, html })),
  });

interface Operation {
  parameters: Array<{ name: string; in: string; required: boolean; schema: unknown }>;
  requestBody?: {
    content: { 'application/json': { schema: { properties: Record<string, unknown> } } };
  };
  responses: Record<string, { content: { 'application/json': { schema: Record<string, any> } } }>;
}

const operationOf = (document: ReturnType<typeof convert>, path: string, method: string) =>
  (document.paths as Record<string, Record<string, Operation>>)[path][method];

describe('convertTenableScReference', () => {
  const document = convert({
    'Scan.htm': SCAN_PAGE,
    'Scanner.htm': SCANNER_PAGE,
    'Accept-Risk-Rule.htm': RULE_PAGE,
  });

  it('describes the server, which is under /rest, and the key in a header', () => {
    expect(document.servers).toEqual([
      { url: 'https://{host}/rest', variables: { host: { default: expect.any(String) } } },
    ]);
    expect(document.components).toEqual({
      securitySchemes: {
        ApiKey: { type: 'apiKey', in: 'header', name: 'x-apikey' },
      },
    });
  });

  it('converts the operations the catalog lists for the pages given, and no others', () => {
    expect(Object.keys(document.paths ?? {}).sort()).toEqual([
      '/acceptRiskRule',
      '/acceptRiskRule/apply',
      '/acceptRiskRule/{id}',
      '/scan',
      '/scan/{id}/launch',
      '/scanner',
    ]);
  });

  it('takes the query parameters a sub-heading introduces from the section of the method', () => {
    const get = operationOf(document, '/scan', 'get');

    expect(get.parameters.map(({ name, in: location }) => [name, location])).toEqual([
      ['fields', 'query'],
      ['filter', 'query'],
    ]);
    expect(get.requestBody).toBeUndefined();
  });

  it('takes the query parameters a method names in its text', () => {
    expect(
      operationOf(document, '/acceptRiskRule', 'get').parameters.map(({ name }) => name)
    ).toEqual(['repositoryIDs', 'pluginID', 'paginated']);
  });

  it('reads the properties of a JSON request from its template, and requires none', () => {
    const { properties } = operationOf(document, '/acceptRiskRule', 'post').requestBody!.content[
      'application/json'
    ].schema;

    expect(properties).toEqual({
      name: { type: 'string' },
      type: { type: 'string', enum: ['policy', 'plugin'] },
      repository: { type: 'object' },
      maxScanTime: { oneOf: [{ type: 'number' }, { type: 'string' }] },
      port: {},
    });
  });

  it('keeps the section of a path whose heading is listed under {id} and {uuid}', () => {
    const launch = operationOf(document, '/scan/{id}/launch', 'post');

    expect(launch.parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    ]);
    expect(Object.keys(launch.requestBody!.content['application/json'].schema.properties)).toEqual([
      'diagnosticTarget',
    ]);
  });

  it('finds the methods of a page that lays them out in tables', () => {
    expect(operationOf(document, '/scanner', 'get').parameters).toEqual([]);
    expect(
      operationOf(document, '/scanner', 'get').responses['200'].content['application/json'].schema
        .properties.response
    ).toEqual({
      type: 'array',
      items: { type: 'object', properties: { id: { type: 'string' } } },
    });
    expect(operationOf(document, '/scanner', 'get').requestBody).toBeUndefined();
  });

  it('infers the answer from an example with a missing comma and an elision', () => {
    const schema = operationOf(document, '/scan', 'get').responses['200'].content[
      'application/json'
    ].schema;

    expect(schema.properties.response.properties.usable).toEqual({
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, name: { type: 'string' } },
      },
    });
    expect(schema.properties.error_code).toEqual({ type: 'integer', enum: [0] });
  });

  it('answers a failure with the envelope', () => {
    expect(
      operationOf(document, '/scan', 'get').responses.default.content['application/json'].schema
    ).toMatchObject({ properties: { error_code: { type: 'integer' }, error_msg: {} } });
  });

  it('gives each response its own envelope, so changing one leaves the others', () => {
    const schemaOf = (status: '200' | 'default') =>
      operationOf(document, '/scan', 'get').responses[status].content['application/json'].schema;

    expect(schemaOf('200')).not.toBe(schemaOf('default'));
    expect(schemaOf('200').properties).not.toBe(schemaOf('default').properties);
    expect(schemaOf('200').properties.response).not.toBe(schemaOf('default').properties.response);
  });

  it('fails for a path the page has no section for', () => {
    expect(() => convert({ 'Scan.htm': '<div id="main-content"><h3>/other</h3></div>' })).toThrow(
      'has no section for GET /scan'
    );
  });

  it('fails for a method the section has no block for', () => {
    expect(() =>
      convert({ 'Scanner.htm': SCANNER_PAGE.replace('<h3>GET</h3>', '<h3>PATCH</h3>') })
    ).toThrow('has no section for GET /scanner');
  });

  it('fails when no page is one the catalog knows', () => {
    expect(() => convert({ 'Other.htm': SCAN_PAGE })).toThrow(
      'No operations found in the Tenable Security Center API reference'
    );
  });
});
