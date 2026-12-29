/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { loadContractOperations } from '../../emulator/protocols/openapi/load_contract_operations';
import { convertSwagger2 } from '../convert/swagger2/convert_swagger2';
import type { LoadDocument } from './bundle_spec';
import { bundleSpec } from './bundle_spec';
import { HttpStatusError } from './http_status_error';

const ROOT = 'https://example.com/api/openapi.yaml';

const loaderFor = (files: Record<string, unknown>) => {
  const load = jest.fn<ReturnType<LoadDocument>, Parameters<LoadDocument>>(async (url) => {
    if (!(url in files)) {
      throw new HttpStatusError(404, 'Not Found');
    }
    return files[url];
  });
  return load;
};

const ok = (schema: unknown) => ({
  description: 'ok',
  content: { 'application/json': { schema } },
});

describe('bundleSpec', () => {
  it('inlines external refs into components, following refs in the inlined parts', async () => {
    const document = {
      openapi: '3.0.3',
      info: { title: 'Pets', version: '1' },
      paths: {
        '/pets': {
          get: {
            parameters: [{ $ref: 'parameters.yaml#/limit' }],
            responses: {
              '200': ok({ $ref: 'schemas/pet.yaml' }),
              default: {
                $ref: 'https://example.com/shared/common.yaml#/components/responses/Error',
              },
            },
          },
        },
        '/owners': { $ref: 'paths/owners.yaml' },
      },
      components: { schemas: { Local: { type: 'string' } } },
    };
    const load = loaderFor({
      'https://example.com/api/parameters.yaml': {
        limit: { name: 'limit', in: 'query', schema: { type: 'integer' } },
      },
      'https://example.com/api/schemas/pet.yaml': {
        type: 'object',
        properties: { owner: { $ref: 'owner.yaml' }, kind: { $ref: '#/$defs/Kind' } },
        $defs: { Kind: { enum: ['cat', 'dog'] } },
      },
      'https://example.com/api/schemas/owner.yaml': {
        type: 'object',
        properties: { pets: { type: 'array', items: { $ref: 'pet.yaml' } } },
      },
      'https://example.com/shared/common.yaml': {
        components: {
          responses: { Error: ok({ $ref: '#/components/schemas/Error' }) },
          schemas: { Error: { type: 'object' } },
        },
      },
      'https://example.com/api/paths/owners.yaml': {
        get: { responses: { '200': ok({ $ref: '../schemas/owner.yaml' }) } },
      },
    });

    const bundled = await bundleSpec(document, { url: ROOT, load });

    expect(bundled.paths).toEqual({
      '/pets': {
        get: {
          parameters: [{ $ref: '#/components/parameters/limit' }],
          responses: {
            '200': ok({ $ref: '#/components/schemas/pet' }),
            default: { $ref: '#/components/responses/Error' },
          },
        },
      },
      '/owners': {
        get: { responses: { '200': ok({ $ref: '#/components/schemas/owner' }) } },
      },
    });
    expect(bundled.components).toEqual({
      parameters: { limit: { name: 'limit', in: 'query', schema: { type: 'integer' } } },
      responses: { Error: ok({ $ref: '#/components/schemas/Error' }) },
      schemas: {
        Local: { type: 'string' },
        pet: {
          type: 'object',
          properties: {
            owner: { $ref: '#/components/schemas/owner' },
            kind: { $ref: '#/components/schemas/Kind' },
          },
          $defs: { Kind: { enum: ['cat', 'dog'] } },
        },
        owner: {
          type: 'object',
          properties: {
            pets: { type: 'array', items: { $ref: '#/components/schemas/pet' } },
          },
        },
        Kind: { enum: ['cat', 'dog'] },
        Error: { type: 'object' },
      },
    });
    expect(loadContractOperations(bundled)).toHaveLength(2);
  });

  it('loads each document once', async () => {
    const document = {
      openapi: '3.0.3',
      paths: {
        '/a': { get: { responses: { '200': ok({ $ref: 'models.yaml#/A' }) } } },
        '/b': { get: { responses: { '200': ok({ $ref: 'models.yaml#/B' }) } } },
      },
    };
    const load = loaderFor({
      'https://example.com/api/models.yaml': { A: { type: 'string' }, B: { $ref: '#/A' } },
    });

    const bundled = await bundleSpec(document, { url: ROOT, load });

    expect(load).toHaveBeenCalledTimes(1);
    expect(bundled.components).toEqual({
      schemas: { A: { type: 'string' }, B: { $ref: '#/components/schemas/A' } },
    });
  });

  it('prefixes names that collide with the file path', async () => {
    const document = {
      openapi: '3.0.3',
      paths: { '/a': { get: { responses: { '200': ok({ $ref: 'v2/models.yaml#/Item' }) } } } },
      components: { schemas: { Item: { type: 'string' } } },
    };
    const load = loaderFor({
      'https://example.com/api/v2/models.yaml': { Item: { type: 'object' } },
    });

    const bundled = await bundleSpec(document, { url: ROOT, load });

    expect(bundled.components).toHaveProperty(['schemas', 'Item'], { type: 'string' });
    expect(bundled.components).toHaveProperty(['schemas', 'v2_models_Item'], { type: 'object' });
  });

  it('rewrites refs back into the root document as local refs', async () => {
    const document = {
      openapi: '3.0.3',
      paths: { '/a': { get: { responses: { '200': ok({ $ref: 'wrapper.yaml' }) } } } },
      components: { schemas: { Item: { type: 'string' } } },
    };
    const load = loaderFor({
      'https://example.com/api/wrapper.yaml': {
        type: 'array',
        items: { $ref: 'openapi.yaml#/components/schemas/Item' },
      },
    });

    const bundled = await bundleSpec(document, { url: ROOT, load });

    expect(bundled.components).toHaveProperty('schemas.wrapper.items', {
      $ref: '#/components/schemas/Item',
    });
  });

  it('inlines the external refs of a Swagger 2.0 document into its own sections', async () => {
    const document = {
      swagger: '2.0',
      info: { title: 'Clusters', version: '1' },
      paths: {
        '/clusters/{name}': {
          get: {
            parameters: [
              { $ref: 'common/types.json#/parameters/ApiVersion' },
              { name: 'name', in: 'path', required: true, type: 'string' },
            ],
            responses: {
              '200': { description: 'ok', schema: { $ref: '#/definitions/Cluster' } },
              default: {
                description: 'error',
                schema: { $ref: 'common/types.json#/definitions/Error' },
              },
            },
          },
        },
      },
      definitions: {
        Cluster: { allOf: [{ $ref: 'common/types.json#/definitions/TrackedResource' }] },
      },
    };
    const load = loaderFor({
      'https://example.com/api/common/types.json': {
        parameters: { ApiVersion: { name: 'api-version', in: 'query', type: 'string' } },
        definitions: {
          Error: { type: 'object' },
          TrackedResource: {
            type: 'object',
            properties: { error: { $ref: '#/definitions/Error' } },
          },
        },
      },
    });

    const bundled = await bundleSpec(document, { url: ROOT, load });

    expect(bundled.components).toBeUndefined();
    expect(bundled.parameters).toEqual({
      ApiVersion: { name: 'api-version', in: 'query', type: 'string' },
    });
    expect(bundled.definitions).toEqual({
      Cluster: { allOf: [{ $ref: '#/definitions/TrackedResource' }] },
      Error: { type: 'object' },
      TrackedResource: { type: 'object', properties: { error: { $ref: '#/definitions/Error' } } },
    });
    expect(loadContractOperations(convertSwagger2(bundled))).toHaveLength(1);
  });

  it('bundles external refs next to a $ref, as OpenAPI 3.1 allows', async () => {
    const document = {
      openapi: '3.1.0',
      paths: {
        '/a': {
          get: {
            responses: {
              '200': ok({
                $ref: '#/components/schemas/Base',
                properties: { owner: { $ref: 'owner.yaml' } },
              }),
            },
          },
        },
      },
      components: { schemas: { Base: { type: 'object' } } },
    };
    const load = loaderFor({ 'https://example.com/api/owner.yaml': { type: 'string' } });

    const bundled = await bundleSpec(document, { url: ROOT, load });

    expect(bundled.paths).toHaveProperty(['/a', 'get', 'responses', '200'], {
      ...ok({
        $ref: '#/components/schemas/Base',
        properties: { owner: { $ref: '#/components/schemas/owner' } },
      }),
    });
    expect(bundled.components).toHaveProperty(['schemas', 'owner'], { type: 'string' });
  });

  it('leaves documents without external refs as they are', async () => {
    const document = {
      openapi: '3.0.3',
      paths: { '/a': { get: { responses: { '200': ok({ $ref: '#/components/schemas/A' }) } } } },
      components: { schemas: { A: { type: 'string' } } },
    };

    expect(await bundleSpec(document, { url: ROOT, load: loaderFor({}) })).toEqual(document);
  });

  it.each([
    ['a document that fails to load', 'missing.yaml', /Cannot load .*missing\.yaml.*404 Not Found/],
    [
      'a pointer that resolves to nothing',
      'models.yaml#/Nope',
      /Cannot resolve \$ref models\.yaml#\/Nope at \/paths/,
    ],
  ])('names the ref and its location for %s', async (_, ref, message) => {
    const document = {
      openapi: '3.0.3',
      paths: { '/a': { get: { responses: { '200': ok({ $ref: ref }) } } } },
    };
    const load = loaderFor({ 'https://example.com/api/models.yaml': {} });

    await expect(bundleSpec(document, { url: ROOT, load })).rejects.toThrow(message);
  });

  it('points a ref to a missing file at the component of the same name', async () => {
    // Zendesk's bundled spec keeps `$ref: ResourceCollectionAutomationDefinition.yaml` next to
    // the component it was inlined as; the file itself isn't published.
    const document = {
      openapi: '3.0.3',
      paths: {
        '/a': { get: { responses: { '200': ok({ $ref: '#/components/schemas/Payload' }) } } },
      },
      components: {
        schemas: {
          Definition: { type: 'string' },
          Payload: {
            type: 'object',
            properties: {
              items: { type: 'object', additionalProperties: { $ref: 'Definition.yaml' } },
            },
          },
        },
      },
    };

    const bundled = await bundleSpec(document, { url: ROOT, load: loaderFor({}) });

    expect(bundled.components).toEqual({
      schemas: {
        Definition: { type: 'string' },
        Payload: {
          type: 'object',
          properties: {
            items: {
              type: 'object',
              additionalProperties: { $ref: '#/components/schemas/Definition' },
            },
          },
        },
      },
    });
  });

  it('reports a file it could not read rather than using the component of its name', async () => {
    const document = {
      openapi: '3.0.3',
      paths: { '/a': { get: { responses: { '200': ok({ $ref: 'Definition.yaml' }) } } } },
      components: { schemas: { Definition: { type: 'string' } } },
    };
    const load: LoadDocument = async () => {
      throw new HttpStatusError(503, 'Service Unavailable');
    };

    await expect(bundleSpec(document, { url: ROOT, load })).rejects.toThrow(
      'Cannot load https://example.com/api/Definition.yaml for $ref Definition.yaml'
    );
  });

  it('loads a file that exists even when a component has its name', async () => {
    const document = {
      openapi: '3.0.3',
      paths: { '/a': { get: { responses: { '200': ok({ $ref: 'Definition.yaml' }) } } } },
      components: { schemas: { Definition: { type: 'string' } } },
    };
    const load = loaderFor({ 'https://example.com/api/Definition.yaml': { type: 'integer' } });

    const bundled = await bundleSpec(document, { url: ROOT, load });

    expect(bundled.components).toHaveProperty(['schemas', 'Definition'], { type: 'string' });
    expect(bundled.components).toHaveProperty(['schemas', 'api_Definition'], { type: 'integer' });
  });
});
