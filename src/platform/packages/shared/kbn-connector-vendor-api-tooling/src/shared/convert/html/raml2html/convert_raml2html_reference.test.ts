/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  convertRaml2HtmlReference,
  isRaml2HtmlReferenceFormat,
} from './convert_raml2html_reference';

interface ConvertedOperation {
  readonly parameters: readonly unknown[];
  readonly requestBody?: unknown;
  readonly responses: Readonly<Record<string, unknown>>;
}

const parameter = (name: string, type: string, description: string, example = '') =>
  `<li><strong>${name}</strong>: <em>${type}</em>` +
  `<p>${description}</p>` +
  `${example ? `<p><strong>Example</strong>:</p><pre><code>${example}</code></pre>` : ''}</li>`;

const section = (title: string, ...items: string[]) =>
  `<h3>${title}</h3><ul>${items.join('')}</ul>`;

const body = (type: string, { schema, example }: { schema?: string; example?: string }) =>
  `<p><strong>Type: ${type}</strong></p>` +
  `${schema ? `<p><strong>Schema</strong>:</p><pre><code>${schema}</code></pre>` : ''}` +
  `${example ? `<p><strong>Example</strong>:</p><pre><code>${example}</code></pre>` : ''}`;

const status = (code: number, ...bodies: string[]) =>
  `<h2>HTTP status code <a href="https://httpstatuses.com/${code}">${code}</a></h2>${bodies.join('')}`;

const modal = (
  id: string,
  method: string,
  path: string,
  description: string,
  request: string,
  response: string
) =>
  `<div class="modal fade" id="${id}"><div class="modal-dialog"><div class="modal-content">` +
  `<div class="modal-header"><h4 class="modal-title">` +
  `<span class="badge badge_${method.toLowerCase()}">${method}</span> ${path}</h4></div>` +
  `<div class="modal-body"><div class="alert alert-info"><p>${description}</p></div>` +
  `<div class="tab-content">` +
  `<div class="tab-pane active" id="${id}_request">${request}</div>` +
  `<div class="tab-pane" id="${id}_response">${response}</div>` +
  `</div></div></div></div></div>`;

const page = `<!DOCTYPE html><html><body>
<div class="page-header"><h1>OTX API documentation <small>version 1</small></h1></div>
${modal(
  'api_v1_indicators_IPv4__ip___section__get',
  'GET',
  '/api/v1/indicators/IPv4/<span>{ip}</span>/<span>{section}</span>',
  'Details for an IPv4 indicator.',
  section(
    'URI Parameters',
    parameter('ip', 'required (string)', 'The IP address.', '8.8.8.8'),
    parameter('section', 'required (one of general, reputation, geo)', 'The section.')
  ) + section('Headers', parameter('X-OTX-API-KEY', '(string)', 'Your API key.')),
  status(
    200,
    body('application/json', {
      schema:
        '{ "$schema": "http://json-schema.org/draft-04/schema#", "id": "ip", "type": "object", "properties": { "indicator": { "type": "string" } } }',
      example: '{ "indicator": "8.8.8.8" }',
    })
  ) + status(404)
)}
${modal(
  'api_v1_pulses_subscribed_get',
  'GET',
  '/api/v1/pulses/subscribed',
  'Pulses you subscribe to.',
  section(
    'Query Parameters',
    parameter('limit', '(integer)', 'Results per page.', '10'),
    parameter('modified_since', '(string)', 'Only pulses modified since.')
  ),
  status(200, body('application/json', { example: '{ "count": 1, "results": [ { "id": "a" } ] }' }))
)}
${modal(
  'api_v1_pulses_create_post',
  'POST',
  '/api/v1/pulses/create',
  'Create a pulse.',
  section('Body') + body('application/json', { example: '{ "name": "Pulse" }' }),
  ''
)}
${modal(
  'api_v1_pulses_subscribed_get_again',
  'GET',
  '/api/v1/pulses/subscribed',
  'The same method documented twice.',
  '',
  ''
)}
</body></html>`;

describe('convertRaml2HtmlReference', () => {
  const document = convertRaml2HtmlReference({ format: 'otx-html', html: page });
  const paths = document.paths as Record<string, Record<string, ConvertedOperation>>;

  it('reads the title, version, server and security of the format', () => {
    expect(document).toMatchObject({
      openapi: '3.1.0',
      info: { title: 'OTX API documentation', version: '1' },
      servers: [{ url: 'https://otx.alienvault.com' }],
      components: {
        securitySchemes: { OtxApiKey: { type: 'apiKey', in: 'header', name: 'X-OTX-API-KEY' } },
      },
      security: [{ OtxApiKey: [] }],
    });
  });

  it('reads each method with its path, keeping the first of a repeated one', () => {
    expect(Object.keys(paths)).toEqual([
      '/api/v1/indicators/IPv4/{ip}/{section}',
      '/api/v1/pulses/subscribed',
      '/api/v1/pulses/create',
    ]);
    expect(paths['/api/v1/pulses/subscribed'].get).toMatchObject({
      operationId: 'api_v1_pulses_subscribed_get',
      description: 'Pulses you subscribe to.',
    });
  });

  it('reads parameters with their location, requirement, type, enum and example', () => {
    expect(paths['/api/v1/indicators/IPv4/{ip}/{section}'].get.parameters).toEqual([
      {
        name: 'ip',
        in: 'path',
        required: true,
        description: 'The IP address.',
        schema: { type: 'string' },
        example: '8.8.8.8',
      },
      {
        name: 'section',
        in: 'path',
        required: true,
        description: 'The section.',
        schema: { type: 'string', enum: ['general', 'reputation', 'geo'] },
      },
      {
        name: 'X-OTX-API-KEY',
        in: 'header',
        required: false,
        description: 'Your API key.',
        schema: { type: 'string' },
      },
    ]);
    expect(paths['/api/v1/pulses/subscribed'].get.parameters).toEqual([
      expect.objectContaining({
        name: 'limit',
        in: 'query',
        required: false,
        schema: { type: 'integer' },
        example: 10,
      }),
      expect.objectContaining({ name: 'modified_since', in: 'query', required: false }),
    ]);
  });

  it('keeps the JSON Schema the page embeds, without the draft keywords', () => {
    expect(paths['/api/v1/indicators/IPv4/{ip}/{section}'].get.responses).toEqual({
      '200': {
        description: 'Response 200',
        content: {
          'application/json': {
            schema: { type: 'object', properties: { indicator: { type: 'string' } } },
            example: { indicator: '8.8.8.8' },
          },
        },
      },
      '404': { description: 'Response 404' },
    });
  });

  it('infers a schema from the examples of a body without one', () => {
    expect(paths['/api/v1/pulses/subscribed'].get.responses['200']).toMatchObject({
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              count: { type: 'integer' },
              results: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
    });
    expect(paths['/api/v1/pulses/create'].post).toMatchObject({
      requestBody: {
        required: true,
        content: { 'application/json': { example: { name: 'Pulse' } } },
      },
      responses: { '200': { description: 'Response' } },
    });
  });

  it('throws on a page without methods', () => {
    expect(() =>
      convertRaml2HtmlReference({ format: 'otx-html', html: '<html><body></body></html>' })
    ).toThrow(/No operations found/);
  });

  it('recognizes its formats', () => {
    expect(isRaml2HtmlReferenceFormat('otx-html')).toBe(true);
    expect(isRaml2HtmlReferenceFormat('threatq-html')).toBe(false);
  });
});
