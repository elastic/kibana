/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../../../emulator/schema/types';
import {
  convertServiceNowReference,
  isServiceNowReferenceFormat,
} from './convert_servicenow_reference';

const table = (kind: string, rows: ReadonlyArray<readonly [string, string]>): string =>
  `<table class="table ${kind} frame-all"><thead><tr><th>Name</th><th>Description</th></tr></thead><tbody>${rows
    .map(([name, description]) => `<tr><td>${name}</td><td>${description}</td></tr>`)
    .join('')}</tbody></table>`;

const statuses = (codes: ReadonlyArray<readonly [string, string]>): string =>
  `<section class="section"><h3 class="title sectiontitle">Status codes</h3><table class="table frame-all"><thead><tr><th>Status code</th><th>Description</th></tr></thead><tbody>${codes
    .map(([code, description]) => `<tr><td>${code}</td><td>${description}</td></tr>`)
    .join('')}</tbody></table></section>`;

const endpoint = ({
  id,
  heading,
  url,
  sections,
}: {
  id: string;
  heading: string;
  url: string;
  sections: string;
}): string => `<article class="topic reference nested1 rest_api_endpoint" id="${id}">
<h2 class="title topictitle2">${heading}</h2>
<div class="body refbody"><p class="shortdesc">Does ${id}.</p>
<section class="section"><h3 class="title sectiontitle">URL format</h3>
<p class="p rest_api_versioned_url">Versioned URL: <span class="ph filepath">${url.replace(
  '/api/now/',
  '/api/now/{api_version}/'
)}</span></p>
<p class="p rest_api_default_url">Default URL: <span class="ph filepath">${url}</span></p></section>
${sections}</div></article>`;

const page = `<article class="topic reference nested0"><h1>Table API</h1>
<div class="zDocsTopicPageDetails"><span class="version-name">Brazil</span></div>
<article class="topic reference nested1"><h2>Table API role requirements</h2></article>
${endpoint({
  id: 'table-GET',
  heading: 'Table - GET /now/table/{tableName}',
  url: '/api/now/table/{tableName}',
  sections: `<section class="section"><h3 class="title sectiontitle">Supported request parameters</h3>
${table('rest_api_path_parameters', [
  ['api_version', 'Optional. Version of the endpoint. Data type: String'],
  ['tableName', 'Name of the table. Data type: String'],
])}
${table('rest_api_query_parameters', [
  ['name-value pairs', 'Name-value pairs to filter the result set. Data type: String'],
  [
    'sysparm_display_value',
    `Type of data returned.<p class="p">Data type: String</p><p class="p">Valid values:</p><ul class="ul"><li class="li">true: Returns display values.</li><li class="li">false: Returns actual values.</li><li class="li">all: Returns both.</li></ul><p class="p">Default: false</p>`,
  ],
  ['sysparm_limit', 'Limit for pagination. Data type: Number Default: 10000'],
  ['sysparm_fields', 'Fields to return. Data type: String Default: Return all fields.'],
  ['sysparm_exclude_reference_link', 'Flag. Data type: Boolean Default: false'],
  [
    'sysparm_query',
    `Required. Encoded query.<p class="p">Data type: String</p><ul class="ul"><li class="li">An example, not a value list.</li></ul>`,
  ],
])}</section>
${statuses([
  ['200', 'Successful.'],
  ['400', 'Bad Request.'],
])}
<div class="example rest_api_curl_example"><pre class="pre codeblock" lang="curl"><code>curl "https://instance.servicenow.com/api/now/table/incident" --request GET</code></pre>
<pre class="pre codeblock" lang="json"><code>{"result": [{"sys_id": "abc", "active": "true", "reopen_count": "0"}]}</code></pre></div>`,
})}
${endpoint({
  id: 'table-POST',
  heading: 'Table - POST /now/table/{tableName}',
  url: '/api/now/table/{tableName}',
  sections: `<section class="section">${table('rest_api_path_parameters', [
    ['tableName', 'Name of the table. Data type: String'],
  ])}${table('rest_api_request_body', [['name-value pairs', 'Field name and value.']])}</section>
${statuses([
  ['201', 'Created.'],
  ['404', 'Not found.'],
])}
<div class="example rest_api_curl_example"><pre class="pre codeblock" lang="json"><code>{"result": {"sys_id": "abc"}}</code></pre></div>`,
})}
${endpoint({
  id: 'table-DELETE',
  heading: 'Table - DELETE /now/table/{tableName}/{sys_id}',
  url: '/api/now/table/{tableName}/{sys_id}',
  sections: `${statuses([['204', 'Success.']])}
<div class="example rest_api_curl_example"><pre class="pre codeblock" lang="json"><code>None</code></pre></div>`,
})}
${endpoint({
  id: 'attachment-GET-file',
  heading: 'Attachment - GET /now/attachment/{sys_id}/file',
  url: '/api/now/attachment/{sys_id}/file',
  sections: `<section class="section">${table('rest_api_path_parameters', [
    ['sys_id', 'Sys_id of the attachment.'],
  ])}</section>${statuses([['200', 'Successful.']])}
<section class="section rest-api-response-body"><h3>Response body parameters</h3>${table('', [
    ['Binary file attachment', ''],
  ])}</section>`,
})}
${endpoint({
  id: 'attachment-POST-file',
  heading: 'Attachment - POST /now/attachment/file',
  url: 'api/now/attachment/file',
  sections: `<section class="section">${table('rest_api_query_parameters', [
    ['file_name', 'Required. Name to give the attachment. Data type: String'],
    ['table_name', 'Required. Name of the table. Data type: String'],
  ])}${table('rest_api_request_body', [['&lt;String&gt;', 'Path to the binary file.']])}</section>
${statuses([['201', 'Created.']])}`,
})}
${endpoint({
  id: 'attachment-POST-upload',
  heading: 'Attachment - POST /now/attachment/upload',
  url: '/api/now/attachment/upload',
  sections: `<section class="section rest_api_headers">${table('rest_api_request_headers', [
    ['Content-Type', 'Set this value to multipart/form-data.'],
  ])}</section>${statuses([['201', 'Created.']])}`,
})}
</article>`;

const convert = (html = page) =>
  convertServiceNowReference({ format: 'servicenow-markdown', html });

type Schema = Record<string, unknown>;
type Content = Record<string, { schema: Schema }>;
interface Parameter {
  name: string;
  in: string;
  required: boolean;
  description?: string;
  schema: Schema;
}
interface Operation {
  parameters: Parameter[];
  requestBody?: { required: boolean; content: Content };
  responses: Record<string, { description: string; content?: Content }>;
}

// The documents are built from plain objects, so the tests read them as such.
const pathsOf = (document: OpenApiDocument) =>
  document.paths as Record<string, Record<string, Operation>>;
const operation = (method: string, path: string): Operation => pathsOf(convert())[path][method];

describe('convertServiceNowReference', () => {
  it('knows its format', () => {
    expect(isServiceNowReferenceFormat('servicenow-markdown')).toBe(true);
    expect(isServiceNowReferenceFormat('duo-html')).toBe(false);
  });

  it('reads the release from the page and serves any instance', () => {
    const document = convert();
    expect(document.info).toEqual({ title: 'ServiceNow REST API', version: 'Brazil' });
    expect(document.servers).toEqual([
      {
        url: 'https://{instance}',
        variables: { instance: { default: 'your-instance.service-now.com' } },
      },
    ]);
    expect(
      convertServiceNowReference({
        format: 'servicenow-markdown',
        html: page.replace('Brazil', ''),
        version: '7',
      }).info
    ).toEqual({ title: 'ServiceNow REST API', version: '7' });
  });

  it('gives each endpoint its method and default URL, and skips headings that name none', () => {
    const document = convert();
    expect(
      Object.entries(pathsOf(document)).flatMap(([path, item]) =>
        Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`)
      )
    ).toEqual([
      'GET /api/now/table/{tableName}',
      'POST /api/now/table/{tableName}',
      'DELETE /api/now/table/{tableName}/{sys_id}',
      'GET /api/now/attachment/{sys_id}/file',
      // The page wrote this default URL without its leading slash.
      'POST /api/now/attachment/file',
      'POST /api/now/attachment/upload',
    ]);
    expect(operation('get', '/api/now/table/{tableName}')).toMatchObject({
      summary: 'Table - GET /now/table/{tableName}',
      description: 'Does table-GET.',
    });
  });

  it('reads path and query parameters with their types, defaults and valid values', () => {
    const { parameters } = operation('get', '/api/now/table/{tableName}');
    const byName = Object.fromEntries(parameters.map((parameter) => [parameter.name, parameter]));

    // The versioned URL's `api_version` and the `name-value pairs` row name no parameter.
    expect(Object.keys(byName)).toEqual([
      'tableName',
      'sysparm_display_value',
      'sysparm_limit',
      'sysparm_fields',
      'sysparm_exclude_reference_link',
      'sysparm_query',
    ]);
    expect(byName.tableName).toMatchObject({ in: 'path', required: true });
    expect(byName.sysparm_display_value.schema).toMatchObject({
      type: 'string',
      enum: ['true', 'false', 'all'],
      default: 'false',
    });
    expect(byName.sysparm_limit.schema).toMatchObject({ type: 'number', default: 10000 });
    expect(byName.sysparm_exclude_reference_link.schema).toMatchObject({
      type: 'boolean',
      default: false,
    });
    // A sentence after "Default:" is no default, and a list of examples no list of values.
    expect(byName.sysparm_fields.schema.default).toBeUndefined();
    expect(byName.sysparm_query).toMatchObject({ required: true });
    expect(byName.sysparm_query.schema.enum).toBeUndefined();
    expect(byName.sysparm_query.description).toBe('Encoded query.');
  });

  it('reads the request body: free-form fields, a file, or a multipart upload', () => {
    expect(operation('post', '/api/now/table/{tableName}').requestBody).toEqual({
      required: false,
      content: {
        'application/json': {
          schema: { type: 'object', properties: {}, additionalProperties: true },
        },
      },
    });
    const file = operation('post', '/api/now/attachment/file');
    expect(file.requestBody?.content).toEqual({
      '*/*': { schema: { type: 'string', format: 'binary' } },
    });
    expect(file.parameters).toEqual([
      expect.objectContaining({ name: 'file_name', in: 'query', required: true }),
      expect.objectContaining({ name: 'table_name', in: 'query', required: true }),
    ]);
    expect(
      operation('post', '/api/now/attachment/upload').requestBody?.content['multipart/form-data']
        .schema.required
    ).toEqual(['table_name', 'table_sys_id', 'uploadFile']);
    expect(operation('get', '/api/now/table/{tableName}').requestBody).toBeUndefined();
  });

  it('infers successful responses from the example, and gives errors the failure body', () => {
    const get = operation('get', '/api/now/table/{tableName}');
    expect(Object.keys(get.responses)).toEqual(['200', '400']);
    expect(get.responses['200'].content?.['application/json'].schema).toEqual({
      type: 'object',
      properties: {
        result: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sys_id: { type: 'string' },
              active: { type: 'string' },
              reopen_count: { type: 'string' },
            },
          },
        },
      },
    });
    expect(get.responses['400'].content?.['application/json'].schema).toEqual({
      $ref: '#/components/schemas/Failure',
    });
    expect(operation('delete', '/api/now/table/{tableName}/{sys_id}').responses['204']).toEqual({
      description: 'Success.',
    });
    expect(operation('get', '/api/now/attachment/{sys_id}/file').responses['200'].content).toEqual({
      '*/*': { schema: { type: 'string', format: 'binary' } },
    });
  });

  it('accepts basic and bearer authentication', () => {
    const document = convert();
    expect(document.security).toEqual([{ basic: [] }, { bearer: [] }]);
    expect(
      Object.keys((document.components as { securitySchemes: Schema }).securitySchemes)
    ).toEqual(['basic', 'bearer']);
  });

  it('fails on a page that holds no endpoint, rather than loading an empty API', () => {
    expect(() => convert('<html><body>Sign in</body></html>')).toThrow(/No operations found/);
  });
});

// A page of ServiceNow's documentation repository: the same layout, with the parameter tables as
// raw HTML around Markdown cells, a table that runs into the heading after it, and the status
// codes as a Markdown table.
const markdownPage = `---
title: Attachment API
release: brazil
last_updated: "2026-09-10"
---

# Attachment API

## Attachment - POST /now/attachment/file

Uploads a binary file as an attachment.

### URL format

Default URL: \`/api/now/attachment/file\`

### Supported request parameters

<table class="rest_api_query_parameters"><thead><tr><th>

Name

</th><th>

Description

</th></tr></thead><tbody><tr><td>

file\\_name

</td><td>

Required. Name to give the attachment.Data type: String

</td></tr><tr><td>

encryption\\_context

</td><td>

Sys\\_id of an encryption context.Valid values:

-   true: Encrypt it.
-   false: Don't.

Data type: Boolean

Default: false

</td></tr></tbody>
</table>|Name|Description|
|----|-----------|
|&lt;String&gt;|Path to the binary file to attach.|

### Status codes
|Status code|Description|
|-----------|-----------|
|201|Created.|
|400|Bad request.|

## Table - PUT /now/table/{tableName}/{sys_id}

Updates a record.

### URL format

Default URL: \`/api/now/table/{tableName}/{sys_id}\`

### Supported request parameters

|Name|Description|
|----|-----------|
|name-value pairs|Field name and the new value.|

### Status codes
|Status code|Description|
|-----------|-----------|
|200|Success.|

## Attachment - GET /now/attachment

Lists attachments.

### URL format

Default URL: \`/api/now/attachment\`

</table>### Status codes

|Status code|Description|
|-----------|-----------|
|200|Success.|
`;

describe('convertServiceNowReference of a Markdown page', () => {
  const document = convertServiceNowReference({
    format: 'servicenow-markdown',
    html: markdownPage,
  });
  const paths = pathsOf(document);

  it('takes the release from the front matter', () => {
    expect(document.info).toEqual({ title: 'ServiceNow REST API', version: 'brazil' });
  });

  it('reads each endpoint section, with its method and default URL', () => {
    expect(Object.keys(paths).sort()).toEqual([
      '/api/now/attachment',
      '/api/now/attachment/file',
      '/api/now/table/{tableName}/{sys_id}',
    ]);
  });

  it('reads parameters whose valid values end the description, and unescapes their names', () => {
    const byName = Object.fromEntries(
      paths['/api/now/attachment/file'].post.parameters.map((item) => [item.name, item])
    );
    expect(byName.file_name.required).toBe(true);
    expect(byName.encryption_context.schema).toMatchObject({
      type: 'boolean',
      default: false,
      enum: [true, false],
    });
  });

  it('reads a file body from the table that has no class', () => {
    expect(Object.keys(paths['/api/now/attachment/file'].post.requestBody?.content ?? {})).toEqual([
      '*/*',
    ]);
  });

  it('reads a body of name-value pairs from the table that has no class', () => {
    expect(
      Object.keys(paths['/api/now/table/{tableName}/{sys_id}'].put.requestBody?.content ?? {})
    ).toEqual(['application/json']);
  });

  it('reads the status codes of a heading that ran into the table before it', () => {
    expect(Object.keys(paths['/api/now/attachment/file'].post.responses).sort()).toEqual([
      '201',
      '400',
    ]);
    expect(Object.keys(paths['/api/now/attachment'].get.responses)).toEqual(['200']);
  });

  it('fails on a page that holds no endpoint', () => {
    expect(() =>
      convertServiceNowReference({ format: 'servicenow-markdown', html: '# Not an API\n' })
    ).toThrow(/No operations found/);
  });
});
