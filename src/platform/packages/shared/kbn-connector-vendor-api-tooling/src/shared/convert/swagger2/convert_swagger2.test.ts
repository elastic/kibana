/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../../emulator/schema/types';
import { loadContractOperations } from '../../../emulator/protocols/openapi/load_contract_operations';
import { convertSwagger2 } from './convert_swagger2';

const loadConverted = (document: OpenApiDocument) =>
  loadContractOperations(convertSwagger2(document));

const swagger: OpenApiDocument = {
  swagger: '2.0',
  info: { title: 'Test', version: '1' },
  host: 'api.example.com',
  basePath: '/v2/',
  schemes: ['https'],
  produces: ['application/json'],
  parameters: {
    Limit: { name: 'limit', in: 'query', type: 'integer', maximum: 100 },
  },
  responses: {
    NotFound: { description: 'missing', schema: { $ref: '#/definitions/Error' } },
  },
  paths: {
    '/items/{id}': {
      parameters: [
        { name: 'id', in: 'path', required: true, type: 'string', 'x-ms-skip-url-encoding': true },
      ],
      get: {
        operationId: 'getItem',
        parameters: [
          { $ref: '#/parameters/Limit' },
          {
            name: 'tags',
            in: 'query',
            type: 'array',
            items: { type: 'string' },
            collectionFormat: 'pipes',
          },
          {
            name: 'ids',
            in: 'query',
            type: 'array',
            items: { type: 'string' },
            collectionFormat: 'multi',
          },
        ],
        responses: {
          '200': {
            description: 'ok',
            schema: { $ref: '#/definitions/Item' },
            headers: { 'X-Rate-Limit': { type: 'integer' } },
            examples: { 'application/json': { note: 'example' } },
          },
          '404': { $ref: '#/responses/NotFound' },
        },
      },
      put: {
        consumes: ['application/xml'],
        parameters: [
          { name: 'item', in: 'body', required: true, schema: { $ref: '#/definitions/Item' } },
        ],
        responses: { '204': { description: 'updated' } },
      },
      post: {
        consumes: ['multipart/form-data'],
        parameters: [
          { name: 'file', in: 'formData', required: true, type: 'file' },
          { name: 'note', in: 'formData', type: 'string' },
        ],
        responses: { '201': { description: 'uploaded' } },
      },
    },
  },
  definitions: {
    Item: {
      type: 'object',
      properties: {
        parent: { $ref: '#/definitions/Item' },
        note: { type: 'string', 'x-nullable': true },
      },
    },
    Error: { type: 'object', discriminator: 'kind', properties: { kind: { type: 'string' } } },
  },
};

describe('convertSwagger2', () => {
  it('converts servers, schema refs and Swagger-only schema keywords', () => {
    const converted = convertSwagger2(swagger);

    expect(converted).toMatchObject({
      openapi: '3.0.3',
      servers: [{ url: 'https://api.example.com/v2' }],
      components: {
        schemas: {
          Item: {
            properties: {
              parent: { $ref: '#/components/schemas/Item' },
              note: { type: 'string', nullable: true },
            },
          },
          Error: { discriminator: { propertyName: 'kind' } },
        },
      },
    });
    expect(swagger.definitions).toMatchObject({
      Item: { properties: { parent: { $ref: '#/definitions/Item' } } },
    });
  });

  it('converts parameters, bodies and responses into loadable operations', () => {
    const [get, put, post] = loadConverted(swagger);

    expect(get.parameters).toMatchObject([
      {
        name: 'id',
        in: 'path',
        style: 'simple',
        schema: { schema: { type: 'string' } },
        multiSegment: true,
      },
      {
        name: 'limit',
        in: 'query',
        style: 'form',
        explode: true,
        schema: { schema: { type: 'integer', maximum: 100 } },
      },
      { name: 'tags', in: 'query', style: 'pipeDelimited', explode: false },
      { name: 'ids', in: 'query', style: 'form', explode: true },
    ]);
    expect(get.responses).toMatchObject([
      {
        code: '200',
        headers: [{ name: 'X-Rate-Limit', schema: { schema: { type: 'integer' } } }],
        contents: [
          {
            mediaType: 'application/json',
            schema: { schema: { $ref: '#/components/schemas/Item' } },
            examples: [{ note: 'example' }],
          },
        ],
      },
      { code: '404', contents: [{ schema: { schema: { $ref: '#/components/schemas/Error' } } }] },
    ]);
    expect(put.requestBody).toMatchObject({
      required: true,
      contents: [{ mediaType: 'application/xml' }],
    });
    expect(post.requestBody).toMatchObject({
      required: true,
      contents: [
        {
          mediaType: 'multipart/form-data',
          schema: {
            schema: {
              type: 'object',
              required: ['file'],
              properties: { file: { type: 'string', format: 'binary' }, note: { type: 'string' } },
            },
          },
        },
      ],
    });
  });

  it('leaves instance data such as examples as it is', () => {
    const converted = convertSwagger2({
      swagger: '2.0',
      host: 'api.example.com',
      paths: {},
      definitions: {
        Pet: {
          type: 'object',
          properties: { discriminator: { type: 'string' } },
          example: { discriminator: 'dog' },
          default: { discriminator: 'cat' },
        },
      },
    });

    expect(converted.components).toMatchObject({
      schemas: {
        Pet: {
          properties: { discriminator: { type: 'string' } },
          example: { discriminator: 'dog' },
          default: { discriminator: 'cat' },
        },
      },
    });
  });

  it('serves operations at the schemes they override', () => {
    const converted = convertSwagger2({
      swagger: '2.0',
      host: 'api.example.com',
      schemes: ['https'],
      paths: { '/legacy': { get: { schemes: ['http'], responses: {} } } },
    });

    expect(converted.paths).toEqual({
      '/legacy': {
        get: { servers: [{ url: 'http://api.example.com' }], parameters: [], responses: {} },
      },
    });
  });

  it('keeps the delimiters of path and header arrays that OpenAPI 3 cannot express', () => {
    const [operation] = loadConverted({
      swagger: '2.0',
      host: 'api.example.com',
      paths: {
        '/items/{ids}': {
          get: {
            parameters: [
              {
                name: 'ids',
                in: 'path',
                required: true,
                type: 'array',
                items: { type: 'integer' },
                collectionFormat: 'pipes',
              },
              {
                name: 'X-Tags',
                in: 'header',
                type: 'array',
                items: { type: 'string' },
                collectionFormat: 'ssv',
              },
            ],
            responses: {},
          },
        },
      },
    });

    expect(operation.parameters).toMatchObject([
      { name: 'ids', style: 'simple', delimiter: '|' },
      { name: 'X-Tags', style: 'simple', delimiter: ' ' },
    ]);
  });

  it('uses the base path as a relative server URL when there is no host', () => {
    expect(convertSwagger2({ swagger: '2.0', basePath: '/api', paths: {} }).servers).toEqual([
      { url: '/api' },
    ]);
  });

  it("serves Azure's x-ms-parameterized-host as a server with variables", () => {
    const parameterized = (extension: Record<string, unknown>) =>
      convertSwagger2({
        swagger: '2.0',
        schemes: ['https'],
        'x-ms-parameterized-host': extension,
        parameters: {
          Url: { name: 'url', in: 'path', required: true, type: 'string' },
        },
        paths: {},
      }).servers;

    // Log Analytics: the endpoint holds the scheme, which the URL takes over
    expect(
      parameterized({
        hostTemplate: '{endpoint}/{apiVersion}',
        useSchemePrefix: false,
        parameters: [
          { name: 'endpoint', in: 'path', type: 'string', default: 'https://api.loganalytics.io' },
          { name: 'apiVersion', in: 'path', type: 'string', enum: ['v1'] },
        ],
      })
    ).toEqual([
      {
        url: 'https://{endpoint}/{apiVersion}',
        variables: {
          endpoint: { default: 'api.loganalytics.io' },
          apiVersion: { default: 'v1', enum: ['v1'] },
        },
      },
    ]);
    // Blob storage: a URL the user enters, with no default, so any host
    expect(
      parameterized({
        hostTemplate: '{url}',
        useSchemePrefix: false,
        parameters: [{ $ref: '#/parameters/Url' }],
      })
    ).toEqual([{ url: 'https://{url}', variables: { url: { default: '' } } }]);
    // The template is a host the schemes prefix
    expect(
      parameterized({
        hostTemplate: '{account}.vault.azure.net',
        parameters: [{ name: 'account', in: 'path', type: 'string' }],
      })
    ).toEqual([
      { url: 'https://{account}.vault.azure.net', variables: { account: { default: '' } } },
    ]);
  });

  it('converts security definitions to security schemes', () => {
    const [operation] = loadConverted({
      swagger: '2.0',
      info: { title: 'Legacy', version: '1' },
      host: 'api.example.com',
      security: [{ basic: [] }, { oauth: [] }],
      securityDefinitions: {
        basic: { type: 'basic' },
        oauth: { type: 'oauth2', flow: 'application', tokenUrl: 'https://api.example.com/token' },
      },
      paths: { '/items': { get: { responses: { '200': { description: 'ok' } } } } },
    });

    expect(operation.security).toEqual([
      [{ name: 'basic', credential: { in: 'authorization', scheme: 'basic' } }],
      [{ name: 'oauth', credential: { in: 'authorization', scheme: 'bearer' } }],
    ]);
    expect(operation.spec.document.components).toMatchObject({
      securitySchemes: {
        oauth: {
          type: 'oauth2',
          flows: { clientCredentials: { tokenUrl: 'https://api.example.com/token', scopes: {} } },
        },
      },
    });
  });

  it('converts the operations under x-ms-paths like those under paths', () => {
    const converted = convertSwagger2({
      swagger: '2.0',
      info: { title: 'Blob', version: '1' },
      host: 'account.blob.core.windows.net',
      paths: {},
      'x-ms-paths': {
        '/?comp=list': {
          get: {
            operationId: 'ListContainers',
            parameters: [
              { name: 'comp', in: 'query', required: true, type: 'string', enum: ['list'] },
            ],
            responses: { '200': { description: 'ok' } },
          },
        },
      },
    });

    expect(converted['x-ms-paths']).toMatchObject({
      '/?comp=list': {
        get: {
          parameters: [
            {
              name: 'comp',
              in: 'query',
              required: true,
              schema: { type: 'string', enum: ['list'] },
            },
          ],
        },
      },
    });
    expect(loadContractOperations(converted).map(({ id, path }) => [id, path])).toEqual([
      ['ListContainers', '/?comp=list'],
    ]);
  });
});
