/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { normalizeStringBooleans } from './run_oasdiff';

describe('normalizeStringBooleans', () => {
  it('turns the string booleans of OpenAPI keywords into booleans', () => {
    const document = {
      components: {
        parameters: { id: { in: 'path', required: 'true', explode: 'false' } },
        schemas: {
          Item: {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string', nullable: 'true', readOnly: 'true' } },
          },
        },
      },
    };

    expect(JSON.parse(normalizeStringBooleans(JSON.stringify(document)))).toEqual({
      components: {
        parameters: { id: { in: 'path', required: true, explode: false } },
        schemas: {
          Item: {
            type: 'object',
            required: ['id'],
            properties: { id: { type: 'string', nullable: true, readOnly: true } },
          },
        },
      },
    });
  });

  it('leaves the strings of data, and other keywords, as they are', () => {
    const document = {
      schemas: {
        Flag: {
          type: 'string',
          enum: ['true', 'false'],
          default: 'true',
          example: { required: 'true' },
          description: 'true',
        },
      },
    };

    expect(JSON.parse(normalizeStringBooleans(JSON.stringify(document)))).toEqual(document);
  });

  it('returns a document that is not JSON as it was', () => {
    expect(normalizeStringBooleans('openapi: 3.0.0')).toBe('openapi: 3.0.0');
  });
});
