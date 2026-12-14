/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { dumpCatalog, toInputJsonSchema } from './catalog';
import { sampleTool } from './test_utils/sample_tool';

describe('catalog', () => {
  it('emits a strict draft-7 object schema without $schema', () => {
    const schema = toInputJsonSchema(sampleTool());
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['id'],
    });
    expect(schema).not.toHaveProperty('$schema');
  });

  it('refuses a non-strict object', () => {
    const loose = { ...sampleTool(), input: z.object({ id: z.string() }) };
    expect(() => toInputJsonSchema(loose)).toThrow(/strict/);
  });

  it('refuses an unrepresentable schema instead of widening to any', () => {
    const dated = { ...sampleTool(), input: z.object({ when: z.date() }).strict() };
    expect(() => toInputJsonSchema(dated)).toThrow(/cannot be represented/);
  });

  it('dumps the webmcp-evals schema.json shape', () => {
    const catalog = dumpCatalog([sampleTool()]);
    expect(catalog).toEqual({
      tools: [
        {
          name: 'sample_read',
          description: 'Record an id on the context and echo it back.',
          inputSchema: expect.objectContaining({ type: 'object' }),
        },
      ],
    });
  });
});
