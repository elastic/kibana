/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import {
  findWebhook,
  isWebhookOperation,
  pickWebhooks,
  webhookBodyOf,
  webhookPath,
  webhooksAsOperations,
} from './webhooks';

const body = (ref: string) => ({
  content: { 'application/json': { schema: { $ref: `#/components/schemas/${ref}` } } },
});

// GitHub's 3.0 descriptions keep their webhooks under `x-webhooks`; 3.1 has `webhooks`.
const github: OpenApiDocument = {
  openapi: '3.0.3',
  paths: { '/repos': { get: { responses: {} } } },
  'x-webhooks': {
    'issues-opened': { post: { requestBody: body('Issue'), responses: {} } },
    'check-run-completed': {
      post: {
        requestBody: {
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/CheckRun' } },
            'application/x-www-form-urlencoded': {
              schema: { type: 'object', properties: { payload: { type: 'string' } } },
            },
          },
        },
        responses: {},
      },
    },
  },
  components: { schemas: { Issue: { type: 'object' }, CheckRun: { type: 'object' } } },
};

const openApi31: OpenApiDocument = {
  openapi: '3.1.0',
  webhooks: { 'item-created': { $ref: '#/components/pathItems/ItemCreated' } },
  components: {
    pathItems: { ItemCreated: { post: { requestBody: body('Item'), responses: {} } } },
    schemas: { Item: { type: 'object' } },
  },
};

// A request body kept as a component, which webhooks reference as operations do.
const withBodyComponent: OpenApiDocument = {
  openapi: '3.1.0',
  webhooks: {
    'item-created': {
      post: { requestBody: { $ref: '#/components/requestBodies/Event' }, responses: {} },
    },
    'item-looped': {
      post: { requestBody: { $ref: '#/components/requestBodies/Loop' }, responses: {} },
    },
    'item-dangling': {
      post: { requestBody: { $ref: '#/components/requestBodies/Missing' }, responses: {} },
    },
  },
  components: {
    requestBodies: {
      Event: { $ref: '#/components/requestBodies/EventBody' },
      EventBody: body('Item'),
      Loop: { $ref: '#/components/requestBodies/Loop' },
    },
    schemas: { Item: { type: 'object' } },
  },
};

describe('findWebhook', () => {
  it("finds a webhook under GitHub's x-webhooks and under webhooks, through a path item ref", () => {
    expect(findWebhook(github, 'issues-opened')).toEqual({
      map: 'x-webhooks',
      method: 'post',
      operation: { requestBody: body('Issue'), responses: {} },
    });
    expect(findWebhook(openApi31, 'item-created')).toMatchObject({
      map: 'webhooks',
      method: 'post',
    });
    expect(findWebhook(github, 'push')).toBeUndefined();
    expect(findWebhook(github, 'toString')).toBeUndefined();
  });
});

describe('pickWebhooks', () => {
  it('keeps the named webhooks under the key the document has them under', () => {
    expect(pickWebhooks(github, ['issues-opened', 'push'])).toEqual({
      'x-webhooks': { 'issues-opened': { post: { requestBody: body('Issue'), responses: {} } } },
    });
    expect(pickWebhooks(github, [])).toEqual({});
  });
});

describe('webhookBodyOf', () => {
  it("gives the body's schema for the content type, falling back to JSON, with its pointer", () => {
    expect(webhookBodyOf(github, 'check-run-completed')?.schema).toEqual({
      pointer: '/x-webhooks/check-run-completed/post/requestBody/content/application~1json/schema',
      schema: { $ref: '#/components/schemas/CheckRun' },
    });
    expect(
      webhookBodyOf(github, 'check-run-completed', 'application/x-www-form-urlencoded')?.schema
        .schema
    ).toMatchObject({ properties: { payload: { type: 'string' } } });
    expect(webhookBodyOf(github, 'issues-opened', 'text/plain')?.schema.schema).toEqual({
      $ref: '#/components/schemas/Issue',
    });
    expect(webhookBodyOf(openApi31, 'item-created')?.spec.dialect).toBe('draft-2020-12');
    expect(webhookBodyOf(github, 'push')).toBeUndefined();
  });
});

describe('a webhook whose request body is a reference', () => {
  it('gives the schema of the component it references, with the pointer to it', () => {
    expect(webhookBodyOf(withBodyComponent, 'item-created')?.schema).toEqual({
      pointer: '/components/requestBodies/EventBody/content/application~1json/schema',
      schema: { $ref: '#/components/schemas/Item' },
    });
  });

  it('has no body when the reference dangles or loops', () => {
    expect(webhookBodyOf(withBodyComponent, 'item-looped')).toBeUndefined();
    expect(webhookBodyOf(withBodyComponent, 'item-dangling')).toBeUndefined();
  });

  it('answers the referenced body as an operation, for the spec diff', () => {
    const { paths } = webhooksAsOperations(withBodyComponent) as {
      paths: Record<string, unknown>;
    };

    expect(Object.keys(paths)).toEqual([webhookPath('webhooks', 'item-created')]);
    expect(paths['/webhooks/item-created']).toEqual({
      post: { responses: { '200': { description: '', ...body('Item') } } },
    });
  });
});

describe('webhooksAsOperations', () => {
  it('adds each webhook as an operation answering its body, and keeps the paths', () => {
    const { paths } = webhooksAsOperations(github) as { paths: Record<string, unknown> };

    expect(Object.keys(paths)).toEqual([
      '/repos',
      webhookPath('x-webhooks', 'issues-opened'),
      '/x-webhooks/check-run-completed',
    ]);
    expect(paths['/x-webhooks/issues-opened']).toEqual({
      post: { responses: { '200': { description: '', ...body('Issue') } } },
    });
  });

  it('returns a document without webhooks as it is', () => {
    const plain: OpenApiDocument = { openapi: '3.0.3', paths: {} };
    expect(webhooksAsOperations(plain)).toBe(plain);
  });
});

describe('isWebhookOperation', () => {
  it('tells the operations webhooksAsOperations adds from the others', () => {
    expect(isWebhookOperation('POST /x-webhooks/issues-opened')).toBe(true);
    expect(isWebhookOperation('POST /webhooks/item-created')).toBe(true);
    expect(isWebhookOperation('POST /repos/{owner}/{repo}/hooks')).toBe(false);
    expect(isWebhookOperation('GET /webhooks-config')).toBe(false);
    expect(isWebhookOperation(undefined)).toBe(false);
  });
});
