/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { LearnReference } from './learn_references';
import {
  convertLearnReference,
  entityPagesOf,
  learnReferenceOf,
  normalizeLearnPath,
} from './convert_learn_reference';

const page = (title: string, body: string) => `---
title: ${title} - Example API | Microsoft Learn
updated_at: 2026-12-05T08:32:00.0000000Z
---

# ${title} - Example API

${body}`;

const FENCE = '```';

// Isolate: a full URL, a body table with a required field and an enum, and a link to its entity.
const ISOLATE = page(
  'Isolate machine API',
  `## HTTP request

${FENCE}http
POST https://api.example.com/api/machines/{id}/isolate
${FENCE}

## Request headers

| Name | Type | Description |
| --- | --- | --- |
| Authorization | String | Bearer {token}. **Required**. |

## Request body

In the request body, supply a JSON object with the following parameters:

| Parameter | Type | Description |
| --- | --- | --- |
| Comment | String | Comment to associate with the action. **Required**. |
| IsolationType | String | Type of the isolation. Allowed values are: **Full**, **Selective**, or **UnManagedDevice**. |

## Response

If successful, this method returns 201 - Created response code and [Machine Action](machineaction) in the response body.
`
);

// A list with OData (and the `$stop` typo one page has), and an invalid JSON example: the answer
// comes from the entity page.
const LIST_MACHINES = page(
  'List machines API',
  `## API description

Retrieves a collection of [Machines](machine).

Supports [OData V4 queries](https://www.odata.org/documentation/). OData supported operators:

- \`$filter\` on the following properties:
    - \`id\`
- \`$stop\` with max value of 10,000.
- \`$skip\`

## HTTP request

${FENCE}http
GET /api/machines
${FENCE}

## Request body

Empty

## Response

If successful, you see \`200 OK\` with list of [machine](machine) entities in the body.

## Example

### Response example

${FENCE}http
HTTP/1.1 200 OK
Content-type: application/json
{
    "value": [
        {
            "id": "1e5bc9d7e413ddd7902c2932e418702b84d0cc07",
            "osPlatform": "Windows10" "Windows11"
        }
    ]
}
${FENCE}
`
);

// An OData function path, with its placeholders in Pascal case.
const FIND_BY_IP = page(
  'Find devices by internal IP API',
  `## HTTP request

${FENCE}http
GET /api/machines/findbyip(ip='{IP}',timestamp={TimeStamp})
${FENCE}

## Request body

Empty

## Response

If successful - 200 OK with list of the machines in the response body.
`
);

// `/API`, an `<angled>` placeholder, and a `Delete` method.
const CANCEL = page(
  'Cancel machine action API',
  `## HTTP request

${FENCE}http
POST https://api.example.com/API/machineactions/<machineactionid>/cancel
${FENCE}

## Request body

| Parameter | Type | Description |
| --- | --- | --- |
| Comment | String | Comment to associate with the cancellation action. |

## Response

If successful, this method returns 200, OK response code with a Machine Action entity.
`
);

// A placeholder that wraps onto the next line, and an answer only the example describes, written
// with Markdown escapes, a header line, a wrapped string and an elision.
const DOWNLOAD_LINK = page(
  'Get live response results',
  `## HTTP request

${FENCE}HTTP
GET https://api.example.com/api/machineactions/{machine action
id}/GetLiveResponseResultDownloadLink(index={command-index})
${FENCE}

## Request body

Empty

## Response

If successful, this method returns 200, Ok response code with an object that holds the link.

## Example

### Response example

HTTP/1.1 200 Ok

${FENCE}JSON
{
"\\@odata.context": "https://api.example.com
/api/\\$metadata\\#Edm.String",
"value": "https://core.windows.net/result",
"commands": [
    { "index": 0 },
    ...
]
}
${FENCE}
`
);

const DELETE_INDICATOR = page(
  'Delete Indicator API',
  `## HTTP request

${FENCE}http
Delete https://api.example.com/api/indicators/{id}
${FENCE}

## Request URI parameters

| Name | Type | Description |
| --- | --- | --- |
| lookBackHours | Int32 | Hours to search back. **Optional**. |

## Response

If Indicator exists and deleted successfully - 204 OK without content.
`
);

// A page of numbered sections, one per method: each reads only its own section.
const EXPORT = page(
  'Export device health',
  `## 1 Export health reporting (JSON response)

Supports [OData V4 queries](https://www.odata.org/documentation/). OData supported operators:

- \`$top\` with max value of 10,000.

### 1.3 URL (HTTP request)

${FENCE}http
URL: GET: /api/deviceavinfo
${FENCE}

#### 1.3.3 Response

If successful, this method returns 200 OK with a list of device health details.

## 2 Export health reporting (via files)

### 2.3 URL (HTTP request)

${FENCE}http
GET /api/machines/InfoGatheringExport
${FENCE}

### 2.4 Parameters

- \`sasValidHours\`: The number of hours the download URLs are valid for.
`
);

const MACHINE = page(
  'Machine resource type',
  `## Properties

| Property | Type | Description |
| --- | --- | --- |
| ID | String | [machine](machine) identity. |
| firstSeen | DateTimeOffset | First seen. |
| osBuild | Nullable long | Build number. |
| riskScore | Nullable Enum | Risk score. Possible values are: \`None\`, \`Low\`, and \`High\`. |
| aadDeviceId | Nullable representation Guid | Entra device ID. |
| machineTags | String collection | Tags. |
| ipAddresses | IpAddress collection | IP addresses. |
| generateAlert | Enum | **True** if an alert is raised. |
| cvssV3 | Double | Score. |
| isAadJoined | Boolean | Joined. |
`
);

const MACHINE_ACTION = page(
  'machineAction resource type',
  `## Properties

| Property | Type | Description |
| --- | --- | --- |
| ID | Guid | Identity. |
| status | Enum | Status. Possible values are: \`Pending\` and \`Succeeded\`. |
| machine | [Machine](machine) | The machine. |
`
);

const HEALTH_PROPERTIES = page(
  'Device health properties',
  `### 1.3 Export device health properties (JSON response)

| Property (ID) | Data type | Description | Example of a returned value |
| --- | --- | --- | --- |
| \`machineId\` | String | Machine GUID | \`30a8\` |
| \`rbacGroupId\` | Long | Device group ID | \`712\` |

### 1.4 Export device health properties (via files)

| Property (ID) | Data type | Description | Example of a returned value |
| --- | --- | --- | --- |
| Export files | array[string] | Download URLs. | [] |
`
);

const REFERENCE: LearnReference = {
  folder: 'example/api/',
  title: 'Example API',
  version: '1.0',
  servers: ['https://api.example.com', 'https://eu.api.example.com'],
  entities: {
    Machine: { page: 'machine' },
    MachineAction: { page: 'machineaction' },
    DeviceHealth: {
      page: 'device-health-properties',
      section: 'Export device health properties (JSON response)',
    },
  },
  errorSchema: { type: 'object', properties: { error: { type: 'object' } } },
  operations: [
    {
      page: 'isolate-machine',
      method: 'post',
      path: '/api/machines/{id}/isolate',
      response: { entity: 'MachineAction' },
    },
    {
      page: 'get-machines',
      method: 'get',
      path: '/api/machines',
      response: { entity: 'Machine', collection: true },
    },
    {
      page: 'find-machines-by-ip',
      method: 'get',
      path: "/api/machines/findbyip(ip='{ip}',timestamp={timeStamp})",
      response: { entity: 'Machine', collection: true },
    },
    {
      page: 'cancel-machine-action',
      method: 'post',
      path: '/api/machineactions/{machineactionid}/cancel',
      response: { entity: 'MachineAction' },
    },
    {
      page: 'get-live-response-result',
      method: 'get',
      path: '/api/machineactions/{machineActionId}/GetLiveResponseResultDownloadLink(index={commandIndex})',
      response: { example: true },
    },
    {
      page: 'delete-ti-indicator-by-id',
      method: 'delete',
      path: '/api/indicators/{id}',
      response: { empty: true },
    },
    {
      page: 'device-health-export',
      method: 'get',
      path: '/api/deviceavinfo',
      response: { entity: 'DeviceHealth', collection: true },
    },
  ],
};

const PAGES = [
  { name: 'isolate-machine', markdown: ISOLATE },
  { name: 'get-machines', markdown: LIST_MACHINES },
  { name: 'find-machines-by-ip', markdown: FIND_BY_IP },
  { name: 'cancel-machine-action', markdown: CANCEL },
  { name: 'get-live-response-result', markdown: DOWNLOAD_LINK },
  { name: 'delete-ti-indicator-by-id', markdown: DELETE_INDICATOR },
  { name: 'device-health-export', markdown: EXPORT },
  { name: 'machine', markdown: MACHINE },
  { name: 'machineaction', markdown: MACHINE_ACTION },
  { name: 'device-health-properties', markdown: HEALTH_PROPERTIES },
];

type Operation = Record<string, unknown> & {
  parameters: Array<Record<string, unknown>>;
  responses: Record<string, { content?: Record<string, { schema: unknown }> }>;
  requestBody?: { content: Record<string, { schema: unknown }> };
};

const convert = () =>
  convertLearnReference({ reference: REFERENCE, pages: PAGES }) as {
    paths: Record<string, Record<string, Operation>>;
    components: { schemas: Record<string, unknown> };
    servers: unknown;
    security: unknown;
  };

const responseOf = (operation: Operation, status: string) =>
  operation.responses[status]?.content?.['application/json']?.schema;

describe('normalizeLearnPath', () => {
  it.each([
    ['https://api.example.com/api/machines/{id}', '/api/machines/{id}'],
    ['/API/machines/{machine_id}/runliveresponse', '/api/machines/{machineId}/runliveresponse'],
    [
      'https://api.example.com/api/machineactions/<machineactionid>/cancel',
      '/api/machineactions/{machineactionid}/cancel',
    ],
    [
      '/api/machineactions/{machine action id}/getPackageUri',
      '/api/machineactions/{machineActionId}/getPackageUri',
    ],
    [
      "/api/machines/findbyip(ip='{IP}',timestamp={TimeStamp})",
      "/api/machines/findbyip(ip='{ip}',timestamp={timeStamp})",
    ],
    ['/api/Software/{Id}/vulnerabilities', '/api/Software/{id}/vulnerabilities'],
    ['/api/files/{id}/stats?lookBackHours=48', '/api/files/{id}/stats'],
  ])('normalizes %s', (target, path) => {
    expect(normalizeLearnPath(target)).toBe(path);
  });
});

describe('convertLearnReference', () => {
  it('serves the operations from every server the reference lists, with a bearer token', () => {
    const document = convert();

    expect(document.servers).toEqual([
      { url: 'https://api.example.com' },
      { url: 'https://eu.api.example.com' },
    ]);
    expect(document.security).toEqual([{ bearer: [] }]);
    expect(Object.keys(document.paths).sort()).toEqual(
      REFERENCE.operations.map(({ path }) => path).sort()
    );
  });

  it('reads the request body table, with required fields and enums', () => {
    const operation = convert().paths['/api/machines/{id}/isolate'].post;

    expect(operation.parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
    ]);
    expect(operation.requestBody?.content['application/json'].schema).toEqual({
      type: 'object',
      properties: {
        Comment: { type: 'string' },
        IsolationType: { type: 'string', enum: ['Full', 'Selective', 'UnManagedDevice'] },
      },
      required: ['Comment'],
    });
    expect(responseOf(operation, '201')).toEqual({ $ref: '#/components/schemas/MachineAction' });
    expect(operation.responses.default?.content?.['application/json'].schema).toEqual(
      REFERENCE.errorSchema
    );
  });

  it('adds the OData query parameters a page says it supports, with its maximum page size', () => {
    const operation = convert().paths['/api/machines'].get;

    expect(operation.parameters).toEqual([
      { name: '$filter', in: 'query', schema: { type: 'string' } },
      { name: '$top', in: 'query', schema: { type: 'integer', minimum: 0, maximum: 10000 } },
      { name: '$skip', in: 'query', schema: { type: 'integer', minimum: 0 } },
    ]);
  });

  it('answers a collection with the entities in the OData envelope, not from an invalid example', () => {
    const document = convert();

    expect(responseOf(document.paths['/api/machines'].get, '200')).toEqual({
      type: 'object',
      properties: {
        '@odata.context': { type: 'string' },
        value: { type: 'array', items: { $ref: '#/components/schemas/Machine' } },
      },
    });
  });

  it('reads an OData function path with its placeholders as path parameters', () => {
    const operation =
      convert().paths["/api/machines/findbyip(ip='{ip}',timestamp={timeStamp})"].get;

    expect(operation.parameters.map(({ name, in: location }) => `${location}:${name}`)).toEqual([
      'path:ip',
      'path:timeStamp',
    ]);
  });

  it('normalizes an /API prefix and an angled placeholder', () => {
    const operation = convert().paths['/api/machineactions/{machineactionid}/cancel'].post;

    expect(responseOf(operation, '200')).toEqual({ $ref: '#/components/schemas/MachineAction' });
    expect(operation.requestBody?.content['application/json'].schema).toEqual({
      type: 'object',
      properties: { Comment: { type: 'string' } },
    });
  });

  it('reads an answer no entity describes from the example, repaired', () => {
    const operation =
      convert().paths[
        '/api/machineactions/{machineActionId}/GetLiveResponseResultDownloadLink(index={commandIndex})'
      ].get;

    expect(responseOf(operation, '200')).toEqual({
      type: 'object',
      properties: {
        '@odata.context': { type: 'string' },
        value: { type: 'string' },
        commands: {
          type: 'array',
          items: { type: 'object', properties: { index: { type: 'integer' } } },
        },
      },
    });
  });

  it('reads the method in any case, a 204 without a body and URI parameters as query parameters', () => {
    const operation = convert().paths['/api/indicators/{id}'].delete;

    expect(operation.responses['204']).toEqual({ description: 'Success' });
    expect(operation.parameters).toEqual([
      { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      {
        name: 'lookBackHours',
        in: 'query',
        required: false,
        schema: { type: 'integer', format: 'int32' },
      },
    ]);
  });

  it('reads a page of numbered sections by the section of the operation', () => {
    const operation = convert().paths['/api/deviceavinfo'].get;

    expect(operation.parameters.map(({ name }) => name)).toEqual(['$filter', '$top', '$skip']);
    expect(JSON.stringify(operation)).not.toContain('sasValidHours');
  });

  it('maps Learn type names to JSON Schema, with entity properties in camel case', () => {
    const { schemas } = convert().components;

    expect(schemas.Machine).toEqual({
      type: 'object',
      properties: {
        id: { type: 'string' },
        firstSeen: { type: 'string', format: 'date-time' },
        osBuild: { type: 'integer', format: 'int64', nullable: true },
        riskScore: { type: 'string', enum: ['None', 'Low', 'High'], nullable: true },
        aadDeviceId: { type: 'string', format: 'uuid', nullable: true },
        machineTags: { type: 'array', items: { type: 'string' } },
        ipAddresses: { type: 'array', items: {} },
        generateAlert: {},
        cvssV3: { type: 'number' },
        isAadJoined: { type: 'boolean' },
      },
    });
    expect(schemas.MachineAction).toEqual({
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        status: { type: 'string', enum: ['Pending', 'Succeeded'] },
        machine: { $ref: '#/components/schemas/Machine' },
      },
    });
  });

  it('reads an entity from the section of its page the reference names', () => {
    expect(convert().components.schemas.DeviceHealth).toEqual({
      type: 'object',
      properties: {
        machineId: { type: 'string' },
        rbacGroupId: { type: 'integer', format: 'int64' },
      },
    });
  });

  it('fails when a page no longer documents its operation', () => {
    expect(() =>
      convertLearnReference({
        reference: REFERENCE,
        pages: [{ name: 'get-machines', markdown: FIND_BY_IP }, ...PAGES.slice(7)],
      })
    ).toThrow(
      "get-machines documents no GET /api/machines, only GET /api/machines/findbyip(ip='{ip}',timestamp={timeStamp}); has the reference changed?"
    );
  });

  it('fails for a page served as HTML', () => {
    expect(() =>
      convertLearnReference({
        reference: REFERENCE,
        pages: [{ name: 'get-machines', markdown: '<!DOCTYPE html><html></html>' }],
      })
    ).toThrow('get-machines was served as HTML, not Markdown');
  });

  it('fails when an entity page lacks its properties', () => {
    expect(() =>
      convertLearnReference({
        reference: REFERENCE,
        pages: [
          { name: 'isolate-machine', markdown: ISOLATE },
          { name: 'machineaction', markdown: page('machineAction', 'No table.') },
        ],
      })
    ).toThrow('machineaction has no Property | Type table for MachineAction');
  });

  it('fails when no page documents an operation of the reference', () => {
    expect(() =>
      convertLearnReference({
        reference: REFERENCE,
        pages: [{ name: 'machine', markdown: MACHINE }],
      })
    ).toThrow('No operations found in the Example API reference');
  });
});

describe('entityPagesOf', () => {
  it('lists the entity pages the operations answer with and the pages link to', () => {
    expect(
      entityPagesOf(REFERENCE, [
        { name: 'cancel-machine-action', markdown: CANCEL },
        { name: 'get-machines', markdown: LIST_MACHINES },
      ])
    ).toEqual(['machine', 'machineaction']);
  });
});

describe('learnReferenceOf', () => {
  it('finds the reference of a folder in any locale', () => {
    expect(
      learnReferenceOf('https://learn.microsoft.com/de-de/defender-endpoint/api/').folder
    ).toBe('defender-endpoint/api/');
  });

  it('fails for a folder no reference lists', () => {
    expect(() => learnReferenceOf('https://learn.microsoft.com/en-us/graph/api/')).toThrow(
      'is not the folder of a Microsoft Learn reference LEARN_REFERENCES lists'
    );
  });
});
