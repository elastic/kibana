/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { applyOverlay } from '../../emulator/protocols/openapi/overlay/apply_overlay';
import { loadContractOperations } from '../../emulator/protocols/openapi/load_contract_operations';
import { SPEC_OBJECT_EXTENSIONS } from '../../emulator/contract/extensions';
import { projectSpec } from './project_spec';

const ok = (schema: unknown) => ({
  description: 'ok',
  content: { 'application/json': { schema, example: {} } },
});

const document = {
  openapi: '3.0.3',
  info: { title: 'Pets', version: '2026-10-07.1', description: 'The pet API' },
  tags: [{ name: 'pets' }],
  'x-generator': 'speakeasy',
  servers: [{ url: 'https://api.example.com', description: 'Production' }],
  security: [{ 'x-key': [] }],
  paths: {
    '/pets': {
      summary: 'Pets',
      parameters: [{ $ref: '#/components/parameters/Limit' }],
      get: {
        operationId: 'listPets',
        tags: ['pets'],
        'x-codeSamples': [{ lang: 'curl', source: 'curl /pets' }],
        'x-speakeasy-pagination': { type: 'cursor', outputs: { description: 'kept' } },
        responses: { '200': ok({ type: 'array', items: { $ref: '#/components/schemas/Pet' } }) },
      },
      post: { responses: { '201': ok({ $ref: '#/components/schemas/Unused' }) } },
    },
    '/pets/{id}': {
      get: {
        parameters: [
          {
            name: 'id',
            in: 'path',
            required: true,
            'x-ms-skip-url-encoding': true,
            schema: { type: 'string' },
          },
        ],
        responses: {
          '200': ok({ $ref: '#/components/schemas/Pet/properties/owner' }),
          '404': { $ref: '#/components/responses/NotFound' },
        },
      },
    },
    '/stores': { get: { responses: { '200': ok({ type: 'object' }) } } },
  },
  components: {
    parameters: {
      Limit: { name: 'limit', in: 'query', description: 'Page size', schema: { type: 'integer' } },
    },
    schemas: {
      Pet: {
        type: 'object',
        description: 'A pet',
        example: { name: 'Rex' },
        properties: {
          description: { type: 'string', description: 'Free text' },
          'x-rating': { type: 'integer' },
          kind: { enum: [{ description: 'kept' }], default: { description: 'kept' } },
          owner: { $ref: '#/components/schemas/Owner' },
        },
      },
      Owner: {
        type: 'object',
        properties: { pets: { items: { $ref: '#/components/schemas/Pet' } } },
      },
      Unused: { type: 'object' },
      Error: { type: 'object', properties: { message: { type: 'string' } } },
    },
    responses: { NotFound: ok({ $ref: '#/components/schemas/Error' }) },
    securitySchemes: {
      'x-key': { type: 'apiKey', in: 'header', name: 'x-key', description: 'API key' },
      oauth: { type: 'oauth2', flows: {} },
    },
  },
};

const operations = [
  { method: 'get', path: '/pets' },
  { method: 'get', path: '/pets/{id}' },
];

const okProjected = (schema: unknown) => ({ content: { 'application/json': { schema } } });

describe('projectSpec', () => {
  it('keeps the operations, what they reference, and nothing else', () => {
    expect(projectSpec(document, operations)).toEqual({
      openapi: '3.0.3',
      info: { title: 'Pets' },
      servers: [{ url: 'https://api.example.com' }],
      security: [{ 'x-key': [] }],
      paths: {
        '/pets': {
          parameters: [{ $ref: '#/components/parameters/Limit' }],
          get: {
            operationId: 'listPets',
            'x-speakeasy-pagination': { type: 'cursor', outputs: { description: 'kept' } },
            responses: {
              '200': okProjected({ type: 'array', items: { $ref: '#/components/schemas/Pet' } }),
            },
          },
        },
        '/pets/{id}': {
          get: {
            parameters: [
              {
                name: 'id',
                in: 'path',
                required: true,
                'x-ms-skip-url-encoding': true,
                schema: { type: 'string' },
              },
            ],
            responses: {
              '200': okProjected({ $ref: '#/components/schemas/Pet/properties/owner' }),
              '404': { $ref: '#/components/responses/NotFound' },
            },
          },
        },
      },
      components: {
        parameters: { Limit: { name: 'limit', in: 'query', schema: { type: 'integer' } } },
        schemas: {
          Pet: {
            type: 'object',
            properties: {
              description: { type: 'string' },
              'x-rating': { type: 'integer' },
              kind: { enum: [{ description: 'kept' }], default: { description: 'kept' } },
              owner: { $ref: '#/components/schemas/Owner' },
            },
          },
          Owner: {
            type: 'object',
            properties: { pets: { items: { $ref: '#/components/schemas/Pet' } } },
          },
          Error: { type: 'object', properties: { message: { type: 'string' } } },
        },
        responses: { NotFound: okProjected({ $ref: '#/components/schemas/Error' }) },
        securitySchemes: { 'x-key': { type: 'apiKey', in: 'header', name: 'x-key' } },
      },
    });
  });

  it('keeps the components that the given refs point to, and what they reference', () => {
    const { components } = projectSpec(document, operations, ['#/components/schemas/Unused']);
    expect((components as { schemas: Record<string, unknown> }).schemas.Unused).toEqual({
      type: 'object',
    });
  });

  it('is idempotent', () => {
    const projected = projectSpec(document, operations);

    expect(projectSpec(projected, operations)).toEqual(projected);
  });

  it('produces a document the emulator loads, with every ref resolving', () => {
    expect(loadContractOperations(projectSpec(document, operations))).toHaveLength(2);
  });

  describe('discriminator mappings', () => {
    const polymorphic = {
      openapi: '3.0.3',
      info: { title: 'Animals' },
      paths: {
        '/animals': {
          get: {
            responses: { '200': ok({ $ref: '#/components/schemas/Animal' }) },
          },
        },
        '/cats': {
          get: {
            responses: { '200': ok({ $ref: '#/components/schemas/Cat' }) },
          },
        },
      },
      components: {
        schemas: {
          Animal: {
            type: 'object',
            required: ['kind'],
            properties: { kind: { type: 'string' } },
            discriminator: {
              propertyName: 'kind',
              mapping: {
                cat: '#/components/schemas/Cat',
                dog: '#/components/schemas/Dog',
                bird: 'Bird',
                fish: 'Fish',
                lizard: 'https://example.com/reptiles.yaml#/Lizard',
              },
            },
          },
          Cat: { allOf: [{ $ref: '#/components/schemas/Animal' }] },
          Dog: { allOf: [{ $ref: '#/components/schemas/Animal' }] },
          Bird: { type: 'object' },
          Fish: { type: 'object' },
          Plant: {
            type: 'object',
            discriminator: {
              propertyName: 'kind',
              mapping: { tree: '#/components/schemas/Tree' },
            },
          },
          Tree: { type: 'object' },
        },
      },
    };
    const animals = [{ method: 'get', path: '/animals' }];
    const schemasOf = (projected: unknown) =>
      (projected as { components: { schemas: Record<string, { discriminator?: unknown }> } })
        .components.schemas;

    it('drops the entries naming schemas the projection left out, and keeps the rest', () => {
      // `Cat` is only kept through the operation that returns it; `Dog`, `Bird` and `Fish` aren't.
      const { Animal } = schemasOf(
        projectSpec(polymorphic, [...animals, { method: 'get', path: '/cats' }])
      );

      expect(Animal.discriminator).toEqual({
        propertyName: 'kind',
        mapping: {
          cat: '#/components/schemas/Cat',
          // Not a schema of this document, so it can't be judged.
          lizard: 'https://example.com/reptiles.yaml#/Lizard',
        },
      });
    });

    it('keeps the entries that name a schema by its name when it is kept', () => {
      const projected = projectSpec(polymorphic, animals, ['#/components/schemas/Bird']);

      expect(
        (schemasOf(projected).Animal.discriminator as { mapping: Record<string, string> }).mapping
      ).toEqual({
        bird: 'Bird',
        lizard: 'https://example.com/reptiles.yaml#/Lizard',
      });
    });

    it('removes a mapping that ends up empty, keeping the property name', () => {
      const projected = projectSpec(polymorphic, animals, ['#/components/schemas/Plant']);

      expect(schemasOf(projected).Plant.discriminator).toEqual({ propertyName: 'kind' });
    });

    it('leaves nothing for a strict loader to resolve, and is idempotent', () => {
      const projected = projectSpec(polymorphic, animals);
      const mapped = Object.values(
        (schemasOf(projected).Animal.discriminator as { mapping: Record<string, string> }).mapping
      );

      expect(mapped).toEqual(['https://example.com/reptiles.yaml#/Lizard']);
      expect(projectSpec(projected, animals)).toEqual(projected);
    });

    it('leaves a property named `discriminator` alone', () => {
      const property = { type: 'object', mapping: { gone: '#/components/schemas/Dog' } };
      const projected = projectSpec(
        {
          ...polymorphic,
          components: {
            schemas: { Fish: { type: 'object', properties: { discriminator: property } } },
          },
        },
        [],
        ['#/components/schemas/Fish']
      );

      expect(schemasOf(projected).Fish).toEqual({
        type: 'object',
        properties: { discriminator: property },
      });
    });
  });

  it('keeps overlays applicable, reporting corrections of operations left out as no-match', () => {
    const { document: corrected, findings } = applyOverlay(projectSpec(document, operations), {
      overlay: '1.1.0',
      info: { title: 'Corrections', version: '1' },
      actions: [
        { target: "$.components.schemas.Pet.properties['x-rating']", update: { minimum: 1 } },
        { target: "$.paths['/stores'].get", update: { security: [] } },
      ],
    });

    expect(corrected).toHaveProperty(['components', 'schemas', 'Pet', 'properties', 'x-rating'], {
      type: 'integer',
      minimum: 1,
    });
    expect(findings).toEqual([expect.objectContaining({ index: 1, problem: 'no-match' })]);
  });

  it('converts Swagger 2.0 documents first', () => {
    const swagger = {
      swagger: '2.0',
      info: { title: 'Legacy', version: '1' },
      host: 'api.example.com',
      schemes: ['https'],
      paths: {
        '/things': {
          get: {
            responses: { '200': { description: 'ok', schema: { $ref: '#/definitions/Thing' } } },
          },
        },
      },
      definitions: { Thing: { type: 'object' }, Other: { type: 'object' } },
    };

    const projected = projectSpec(swagger, [{ method: 'get', path: '/things' }]);

    expect(projected).toMatchObject({
      openapi: expect.stringMatching(/^3\./),
      servers: [{ url: 'https://api.example.com' }],
      components: { schemas: { Thing: { type: 'object' } } },
    });
    expect(projected.components).not.toHaveProperty('schemas.Other');
  });

  it('keeps operations a path inherits through a Path Item $ref', () => {
    const referencing = {
      openapi: '3.1.0',
      info: { title: 'Things', version: '1' },
      paths: { '/things': { $ref: '#/components/pathItems/Things' } },
      components: {
        pathItems: {
          Things: {
            get: { responses: { '200': ok({ $ref: '#/components/schemas/Thing' }) } },
            delete: { responses: { '204': { description: 'deleted' } } },
          },
        },
        schemas: { Thing: { type: 'object' } },
      },
    };

    const projected = projectSpec(referencing, [{ method: 'get', path: '/things' }]);

    expect(projected.paths).toEqual({
      '/things': {
        get: { responses: { '200': okProjected({ $ref: '#/components/schemas/Thing' }) } },
      },
    });
    expect(projected.components).toEqual({ schemas: { Thing: { type: 'object' } } });
    expect(loadContractOperations(projected)).toHaveLength(1);
  });

  describe('with Microsoft Graph navigation properties', () => {
    const graph = {
      openapi: '3.0.4',
      info: { title: 'Graph', version: 'v1.0' },
      paths: {
        '/me': { get: { responses: { '200': ok({ $ref: '#/components/schemas/user' }) } } },
      },
      components: {
        schemas: {
          user: {
            type: 'object',
            properties: {
              displayName: { type: 'string' },
              manager: {
                $ref: '#/components/schemas/directoryObject',
                'x-ms-navigationProperty': true,
              },
              drive: { $ref: '#/components/schemas/drive', 'x-ms-navigationProperty': true },
            },
          },
          directoryObject: { type: 'object', properties: { id: { type: 'string' } } },
          drive: { type: 'object', properties: { id: { type: 'string' } } },
        },
      },
    };
    const getMe = [{ method: 'get', path: '/me' }];

    it('leaves them out, with the schemas only they reference', () => {
      const projected = projectSpec(graph, getMe);

      expect(projected.components).toEqual({
        schemas: { user: { type: 'object', properties: { displayName: { type: 'string' } } } },
      });
    });

    it('keeps the ones requests expanded', () => {
      const projected = projectSpec(graph, getMe, [], ['drive']);

      expect(projected.components).toEqual({
        schemas: {
          user: {
            type: 'object',
            properties: {
              displayName: { type: 'string' },
              drive: { $ref: '#/components/schemas/drive' },
            },
          },
          drive: { type: 'object', properties: { id: { type: 'string' } } },
        },
      });
    });
  });

  it('keeps operations under x-ms-paths, with what they reference', () => {
    const azure = {
      openapi: '3.0.3',
      info: { title: 'Blobs', version: '1' },
      paths: {},
      'x-ms-paths': {
        '/?comp=list': {
          get: {
            'x-ms-pageable': { nextLinkName: 'NextMarker' },
            responses: { '200': ok({ $ref: '#/components/schemas/List' }) },
          },
        },
        '/?comp=properties': { get: { responses: { '200': ok({ type: 'object' }) } } },
      },
      components: { schemas: { List: { type: 'object' } } },
    };

    const projected = projectSpec(azure, [{ method: 'get', path: '/?comp=list' }]);

    expect(projected.paths).toEqual({});
    expect(projected['x-ms-paths']).toEqual({
      '/?comp=list': {
        get: {
          'x-ms-pageable': { nextLinkName: 'NextMarker' },
          responses: { '200': okProjected({ $ref: '#/components/schemas/List' }) },
        },
      },
    });
    expect(projected.components).toEqual({ schemas: { List: { type: 'object' } } });
    expect(loadContractOperations(projected)).toHaveLength(1);
  });

  it('leaves out x-ms-paths when no operation is under it', () => {
    expect(projectSpec(document, operations)).not.toHaveProperty(['x-ms-paths']);
  });

  it('keeps the routing extensions of converted Smithy models', () => {
    const bucket = { default: 'bucket', 'x-path-parameter': true };
    const s3 = {
      openapi: '3.0.3',
      info: { title: 'S3', version: '1' },
      servers: [
        { url: 'https://{Bucket}.s3.amazonaws.com', variables: { Bucket: bucket } },
        { url: 'https://s3.amazonaws.com' },
      ],
      paths: {},
      'x-ms-paths': {
        '/?x-id=ListBuckets': {
          get: {
            'x-optional-fixed-query': ['x-id'],
            responses: { '200': ok({ type: 'object' }) },
          },
        },
      },
    };

    const projected = projectSpec(s3, [{ method: 'get', path: '/?x-id=ListBuckets' }]);

    expect(projected.servers).toEqual(s3.servers);
    expect(projected['x-ms-paths']).toEqual({
      '/?x-id=ListBuckets': {
        get: {
          'x-optional-fixed-query': ['x-id'],
          responses: { '200': okProjected({ type: 'object' }) },
        },
      },
    });
    expect(loadContractOperations(projected)).toHaveLength(1);
  });

  it('keeps the marker of converted awsJson services, which the emulator serves by X-Amz-Target', () => {
    const awsJson = {
      openapi: '3.0.3',
      info: { title: 'Metrics', version: '1' },
      servers: [{ url: 'https://monitoring.us-east-1.amazonaws.com' }],
      paths: {
        '/GetMetricData': { post: { responses: { '200': ok({ type: 'object' }) } } },
        '/ListMetrics': { post: { responses: { '200': ok({ type: 'object' }) } } },
      },
      'x-amz-json': { version: '1.0', targetPrefix: 'Metrics', endpointPrefix: 'monitoring' },
    };

    const projected = projectSpec(awsJson, [{ method: 'post', path: '/GetMetricData' }]);

    expect(projected['x-amz-json']).toEqual(awsJson['x-amz-json']);
    expect(Object.keys(projected.paths as object)).toEqual(['/GetMetricData']);
    expect(loadContractOperations(projected)).toHaveLength(1);
  });

  it.each(SPEC_OBJECT_EXTENSIONS)('keeps %s, which the emulator reads, as data', (extension) => {
    // Keys inside the value that would be stripped from a spec object stay.
    const value = { description: 'kept', 'x-nested': ['kept'] };
    const spec = {
      openapi: '3.0.3',
      info: { title: 'Items', version: '1' },
      paths: {
        '/items': {
          get: {
            [extension]: value,
            parameters: [
              {
                name: 'q',
                in: 'query',
                [extension]: value,
                schema: { type: 'string', [extension]: value },
              },
            ],
            responses: { '200': ok({ type: 'object' }) },
          },
        },
      },
    };

    const projected = projectSpec(spec, [{ method: 'get', path: '/items' }]);

    expect(projected.paths).toMatchObject({
      '/items': {
        get: {
          [extension]: value,
          parameters: [{ [extension]: value, schema: { [extension]: value } }],
        },
      },
    });
  });
});
