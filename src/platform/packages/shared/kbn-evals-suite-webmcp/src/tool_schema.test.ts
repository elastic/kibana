/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toToolSchema } from './tool_schema';

describe('toToolSchema', () => {
  it('drops JSON Schema keywords the inference route rejects and keeps the shape', () => {
    expect(
      toToolSchema({
        $schema: 'http://json-schema.org/draft-07/schema#',
        type: 'object',
        additionalProperties: false,
        properties: {
          uid: { type: 'string', description: 'element', minLength: 1 },
          pageId: { type: 'integer', description: 'page' },
          text: { type: 'array', items: { type: 'string' }, minItems: 1 },
          dialogAction: { type: 'string', enum: ['accept', 'dismiss'], default: 'accept' },
          nested: {
            type: 'object',
            properties: { on: { type: 'boolean' } },
            required: ['on', 'missing'],
          },
        },
        required: ['uid', 'ghost'],
      })
    ).toEqual({
      type: 'object',
      properties: {
        uid: { type: 'string', description: 'element' },
        pageId: { type: 'number', description: 'page' },
        text: { type: 'array', items: { type: 'string' } },
        dialogAction: { type: 'string', enum: ['accept', 'dismiss'] },
        nested: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'] },
      },
      required: ['uid'],
    });
  });

  it('falls back to an empty object schema for a non-object root', () => {
    expect(toToolSchema(undefined)).toEqual({ type: 'object', properties: {} });
    expect(toToolSchema({ type: 'string' })).toEqual({ type: 'object', properties: {} });
  });
});
