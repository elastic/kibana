/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  convertQualysReference,
  operationsOfPage,
  pageNameOf,
  parameterPageLinksOf,
} from './convert_qualys_reference';
import { MS_PATHS_EXTENSION } from '../../../../emulator/contract/extensions';
import { QUALYS_OPERATIONS } from './qualys_operations';

const BASE = 'https://docs.example.com/ref/';

const page = (name: string, body: string) => ({
  url: `${BASE}${name}`,
  html: `<html><body><div><h1>${name}</h1>${body}</div></body></html>`,
});

const table = (header: string[], rows: string[][]) =>
  `<table><tr>${header.map((cell) => `<th>${cell}</th>`).join('')}</tr>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('')}</table>`;

const PARAMETER_HEADER = ['Parameter', 'Required/Optional', 'Data Type', 'Description'];

const LIST_XML = `<?xml version="1.0" encoding="UTF-8" ?>
<!DOCTYPE SCAN_LIST_OUTPUT SYSTEM "https://host/api/2.0/fo/scan/scan_list_output.dtd">
<SCAN_LIST_OUTPUT><RESPONSE><DATETIME>2025-01-09T10:21:25Z</DATETIME>
<SCAN_LIST><SCAN><REF>scan/1.2</REF><STATUS><STATE>Finished</STATE></STATUS></SCAN></SCAN_LIST>
</RESPONSE></SCAN_LIST_OUTPUT>`;

// Two versions, each opened by its method line, with the parameters on a page of their own.
const LIST_SCANS = page(
  'list_vm_scans.htm',
  `<p><a href="#v.">V2.0</a>| <a href="#v1.">V3.0</a></p>
   <p><a id="v."></a>V2.0</p>
   <p class="para-url"><ph class="get">GET</ph> <ph class="post">POST</ph>/api/2.0/fo/scan/?action=list</p>
   <h2>Sample</h2><pre>&lt;OLD&gt;&lt;/OLD&gt;</pre>
   <p><a id="v1."></a>V3.0</p>
   <p class="para-url"><ph class="get">GET</ph> <ph class="post">POST</ph>/api/3.0/fo/scan/?action=list</p>
   <h2>Input Parameters</h2><div><p><a href="scan_list_params.htm">Click here</a></p></div>
   <p class="Codeheadingnew">API Request</p><pre>curl --location 'https://host/api/3.0/fo/scan/?action=list'</pre>
   <p class="Codeheadingnew">XML Output</p><pre>${LIST_XML.replace(/</g, '&lt;')}</pre>`
);

const SCAN_LIST_PARAMETERS = page(
  'scan_list_params.htm',
  table(PARAMETER_HEADER, [
    ['action=list', 'Required', 'String', 'A flag used to make a request for a scan list.'],
    ['echo_request={0|1}', 'Optional', 'Integer', 'Specify 1 to echo the input.'],
    ['scan_ref={value}', 'Optional', 'Integer', 'A scan reference such as scan/987659876.19876.'],
    ['state={value}', 'Required', 'Boolean', 'Scan states, comma separated.'],
  ])
);

// A page of several actions, whose method line has no action, and no example of the answer.
const MANAGE_SCANS = page(
  'manage_vm_scans.htm',
  `<p class="para-url">/api/2.0/fo/scan/?action={action}</p>
   <h2>Input Parameters</h2>${table(PARAMETER_HEADER, [
     ['action={action}', 'Required', 'String', 'cancel, pause, resume, delete or fetch'],
     ['scan_ref={value}', 'Required', 'String', 'The scan reference.'],
   ])}
   <h2>DTD</h2><p>&lt;platform API server&gt;/api/2.0/simple_return.dtd</p>`
);

const LAUNCH_SCAN = page(
  'launch_vm_scan.htm',
  `<p class="para-url">POST/api/2.0/fo/scan/?action=launch</p>
   <h2>Input Parameters</h2><div><p><a href="scan_params.htm">Click here</a></p></div>`
);

const SCAN_PARAMETERS = page(
  'scan_params.htm',
  table(PARAMETER_HEADER, [
    ['ip={ip1,ip2,...}', 'Required', 'String', 'The IPs to scan.'],
    ['scan_title={value}', 'Optional', 'String', 'The title.'],
  ])
);

// The method line has another class, and the parameters are grouped by what selects tickets.
const LIST_TICKETS = page(
  'list_tickets.htm',
  `<p class="Codeheadingnew">/msp/ticket_list.php</p>
   <h2>Input Parameters</h2><a href="ticket_params.htm">Click here</a>
   <p>XML Output</p><pre>&lt;REMEDIATION_TICKETS&gt;&lt;TICKET_LIST&gt;&lt;TICKET&gt;&lt;NUMBER&gt;1&lt;/NUMBER&gt;&lt;/TICKET&gt;&lt;/TICKET_LIST&gt;&lt;/REMEDIATION_TICKETS&gt;</pre>`
);

const TICKET_PARAMETERS = page(
  'ticket_params.htm',
  table(PARAMETER_HEADER, [
    ['Ticket Number', '', '', ''],
    ['ticket_numbers={nnn,nnn-nnn,...}', 'Required', 'Integer', 'Tickets with these numbers.'],
    ['Ticket Assignee', '', '', ''],
    ['ticket_assignee={value}', 'Required', 'String', 'The assignee.'],
  ])
);

const convert = (...pages: ReturnType<typeof page>[]) => convertQualysReference({ pages });

// The operations of the converted document, by `METHOD path`.
type PathItems = Record<string, Record<string, any>>;

const pathsOf = (document: ReturnType<typeof convert>) => document.paths as PathItems;

const operationsOf = (document: ReturnType<typeof convert>) =>
  Object.fromEntries(
    Object.entries({
      ...pathsOf(document),
      ...(document[MS_PATHS_EXTENSION] as PathItems | undefined),
    }).flatMap(([path, item]) =>
      Object.entries(item).map(
        ([method, operation]) => [`${method.toUpperCase()} ${path}`, operation] as const
      )
    )
  );

describe('convertQualysReference', () => {
  it('writes an operation per path and action, as the action is part of the path', () => {
    const operations = operationsOf(convert(LIST_SCANS, SCAN_LIST_PARAMETERS));

    expect(Object.keys(operations)).toEqual(['GET /api/3.0/fo/scan/?action=list']);
    expect(operations['GET /api/3.0/fo/scan/?action=list']).toMatchObject({
      operationId: 'listScans',
    });
  });

  it('requires the action with the one value the operation has', () => {
    const { parameters } = operationsOf(convert(LIST_SCANS, SCAN_LIST_PARAMETERS))[
      'GET /api/3.0/fo/scan/?action=list'
    ];

    expect(parameters).toEqual(
      expect.arrayContaining([
        { name: 'action', in: 'query', required: true, schema: { type: 'string', enum: ['list'] } },
        { name: 'X-Requested-With', in: 'header', required: true, schema: { type: 'string' } },
      ])
    );
  });

  it('reads the section of the version the operation names, and the parameters of the page it links to', () => {
    const { parameters } = operationsOf(convert(LIST_SCANS, SCAN_LIST_PARAMETERS))[
      'GET /api/3.0/fo/scan/?action=list'
    ];

    expect(parameters.map(({ name }: { name: string }) => name)).toEqual([
      'X-Requested-With',
      'action',
      'echo_request',
      'scan_ref',
      'state',
    ]);
  });

  it('sends the parameters of a GET operation in the query, as strings', () => {
    const { parameters } = operationsOf(convert(LIST_SCANS, SCAN_LIST_PARAMETERS))[
      'GET /api/3.0/fo/scan/?action=list'
    ];

    // The page calls a scan reference (`scan/987659876.19876`) an integer, and `state` a boolean.
    expect(parameters.filter(({ name }: { name: string }) => name === 'scan_ref')).toEqual([
      {
        name: 'scan_ref',
        in: 'query',
        required: false,
        description: 'A scan reference such as scan/987659876.19876.',
        schema: { type: 'string' },
      },
    ]);
    expect(parameters.find(({ name }: { name: string }) => name === 'state')).toMatchObject({
      required: true,
      schema: { type: 'string' },
    });
  });

  it('reads the values a parameter lists as its enum', () => {
    const { parameters } = operationsOf(convert(LIST_SCANS, SCAN_LIST_PARAMETERS))[
      'GET /api/3.0/fo/scan/?action=list'
    ];

    expect(parameters.find(({ name }: { name: string }) => name === 'echo_request').schema).toEqual(
      { type: 'string', enum: ['0', '1'] }
    );
  });

  it('infers the answer from the example', () => {
    const response = operationsOf(convert(LIST_SCANS, SCAN_LIST_PARAMETERS))[
      'GET /api/3.0/fo/scan/?action=list'
    ].responses['200'];

    expect(response.content['application/xml'].schema).toEqual({
      type: 'object',
      xml: { name: 'SCAN_LIST_OUTPUT' },
      properties: {
        RESPONSE: {
          type: 'object',
          properties: {
            DATETIME: { type: 'string' },
            SCAN_LIST: {
              type: 'object',
              properties: {
                SCAN: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      REF: { type: 'string' },
                      STATUS: { type: 'object', properties: { STATE: { type: 'string' } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  });

  it('answers an error with the SIMPLE_RETURN document', () => {
    const { responses } = operationsOf(convert(LIST_SCANS, SCAN_LIST_PARAMETERS))[
      'GET /api/3.0/fo/scan/?action=list'
    ];

    expect(responses['400'].content['application/xml'].schema).toMatchObject({
      xml: { name: 'SIMPLE_RETURN' },
      properties: {
        RESPONSE: { properties: { CODE: { type: 'string' }, TEXT: { type: 'string' } } },
      },
    });
  });

  it('sends the parameters of a POST operation in a form body, requiring those the page does', () => {
    const operation = operationsOf(convert(LAUNCH_SCAN, SCAN_PARAMETERS))[
      'POST /api/3.0/fo/scan/?action=launch'
    ];

    expect(operation.parameters.map(({ name }: { name: string }) => name)).toEqual([
      'X-Requested-With',
      'action',
    ]);
    expect(operation.requestBody).toEqual({
      required: true,
      content: {
        'application/x-www-form-urlencoded': {
          schema: {
            type: 'object',
            required: ['ip'],
            properties: { ip: { type: 'string' }, scan_title: { type: 'string' } },
          },
        },
      },
    });
  });

  it('serves an operation at the version the connector calls, and reads the section of the version the page documents', () => {
    const operations = operationsOf(convert(LAUNCH_SCAN, SCAN_PARAMETERS));

    expect(Object.keys(operations)).toEqual(['POST /api/3.0/fo/scan/?action=launch']);
    expect(operations['POST /api/3.0/fo/scan/?action=launch'].requestBody).toBeDefined();
  });

  it('answers with SIMPLE_RETURN when the page has no example but names its DTD', () => {
    const operations = operationsOf(convert(MANAGE_SCANS));

    expect(Object.keys(operations)).toEqual([
      'POST /api/3.0/fo/scan/?action=cancel',
      'GET /api/3.0/fo/scan/?action=fetch',
    ]);
    expect(
      operations['POST /api/3.0/fo/scan/?action=cancel'].responses['200'].content['application/xml']
        .schema.xml
    ).toEqual({ name: 'SIMPLE_RETURN' });
  });

  it('shares what a page of several actions lists between them, but not the action', () => {
    const operations = operationsOf(convert(MANAGE_SCANS));

    expect(
      operations['POST /api/3.0/fo/scan/?action=cancel'].requestBody.content[
        'application/x-www-form-urlencoded'
      ].schema
    ).toEqual({
      type: 'object',
      required: ['scan_ref'],
      properties: { scan_ref: { type: 'string' } },
    });
  });

  it('serves what an operation fetches as a file', () => {
    const { responses } = operationsOf(convert(MANAGE_SCANS))['GET /api/3.0/fo/scan/?action=fetch'];

    expect(responses['200'].content).toEqual({
      'application/json': { schema: { type: 'array', items: { type: 'object' } } },
      'text/csv': { schema: { type: 'string' } },
    });
  });

  it('finds a method line by its text, whatever its class, and keeps a path without an action', () => {
    const document = convert(LIST_TICKETS, TICKET_PARAMETERS);

    expect(Object.keys(pathsOf(document))).toEqual(['/msp/ticket_list.php']);
    expect(pathsOf(document)['/msp/ticket_list.php']).toHaveProperty(
      'get.operationId',
      'listTickets'
    );
  });

  it('requires none of the parameters of a table that groups them by what selects', () => {
    const { parameters } = operationsOf(convert(LIST_TICKETS, TICKET_PARAMETERS))[
      'GET /msp/ticket_list.php'
    ];

    expect(parameters.filter(({ name }: { name: string }) => name.startsWith('ticket_'))).toEqual([
      expect.objectContaining({ name: 'ticket_numbers', required: false }),
      expect.objectContaining({ name: 'ticket_assignee', required: false }),
    ]);
  });

  it('requires a parameter only when every table of the operation does', () => {
    const operations = page(
      'list_vm_scans.htm',
      `<p class="para-url">GET/api/3.0/fo/scan/?action=list</p>
       ${table(PARAMETER_HEADER, [
         ['a=1', 'Required', 'String', ''],
         ['b=1', 'Required', 'String', ''],
       ])}
       ${table(PARAMETER_HEADER, [['a=1', 'Required', 'String', '']])}`
    );

    const { parameters } = operationsOf(convert(operations))['GET /api/3.0/fo/scan/?action=list'];

    expect(parameters.filter(({ name }: { name: string }) => ['a', 'b'].includes(name))).toEqual([
      expect.objectContaining({ name: 'a', required: true }),
      expect.objectContaining({ name: 'b', required: false }),
    ]);
  });

  it('serves the API from the platform of the subscription', () => {
    expect(convert(LIST_SCANS, SCAN_LIST_PARAMETERS)).toMatchObject({
      servers: [
        { url: 'https://{host}', variables: { host: { default: 'qualysapi.qualys.com' } } },
      ],
      security: [{ QualysBasic: [] }],
    });
  });

  it('fails for a page that has no section for one of its operations', () => {
    const moved = page(
      'list_vm_scans.htm',
      '<p class="para-url">GET/api/9.0/fo/scan/?action=list</p>'
    );

    expect(() => convert(moved)).toThrow(
      'list_vm_scans.htm has no section for GET /api/3.0/fo/scan/?action=list'
    );
  });

  it('fails when no page documents an operation', () => {
    expect(() => convert(page('landing.htm', '<p>Welcome</p>'))).toThrow(
      'No operations found in the Qualys API reference'
    );
  });
});

describe('the operations of the reference', () => {
  it('names the page of an operation by its file', () => {
    expect(pageNameOf('https://docs.example.com/a/b/list_vm_scans.htm#top')).toBe(
      'list_vm_scans.htm'
    );
    expect(operationsOfPage('manage_vm_scans.htm').map(({ operationId }) => operationId)).toEqual([
      'cancelScan',
      'fetchScanResults',
    ]);
    expect(operationsOfPage('nothing.htm')).toEqual([]);
  });

  it('gives every operation an id of its own', () => {
    const ids = QUALYS_OPERATIONS.map(({ operationId }) => operationId);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps an action once for a path and method, as they would be one operation otherwise', () => {
    const keys = QUALYS_OPERATIONS.map(
      ({ method, path, action }) => `${method} ${path}?action=${action ?? ''}`
    );

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('parameterPageLinksOf', () => {
  it('lists the pages of parameters a page links to, once', () => {
    expect(
      parameterPageLinksOf(
        `<a href="scan_list_params.htm">Click here</a> <a href="scan_list_params.htm#x">again</a>
         <a href="../get_started/url_api_server.htm">server</a> <a href="other.htm">other</a>`
      )
    ).toEqual(['scan_list_params.htm']);
  });
});
