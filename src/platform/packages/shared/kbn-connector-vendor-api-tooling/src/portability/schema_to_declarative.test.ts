/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '@kbn/zod/v4';
import { toDeclarative, toJsonSchema } from './schema_to_declarative';

const declarativeOf = (
  schema: z.ZodType
): { declarative: ReturnType<typeof toDeclarative>; loosened: string[] } => {
  const root = toJsonSchema(schema);
  const loosened: string[] = [];
  return { declarative: toDeclarative(root, root, 'input', loosened), loosened };
};

describe('toDeclarative', () => {
  it('keeps types, bounds, enums, required fields and defaults', () => {
    const { declarative, loosened } = declarativeOf(
      z.object({
        name: z.string().min(1).max(10).describe('A name'),
        count: z.number().int().min(1).max(5).default(2),
        kind: z.enum(['a', 'b']),
        tags: z.array(z.string()).optional(),
      })
    );
    expect(declarative).toEqual({
      type: 'object',
      additionalProperties: undefined,
      properties: {
        name: { type: 'string', description: 'A name', minLength: 1, maxLength: 10 },
        count: { type: 'integer', minimum: 1, maximum: 5, default: 2 },
        kind: { type: 'string', enum: ['a', 'b'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['name', 'kind'],
    });
    expect(loosened).toEqual([]);
  });

  it('records what it has to drop as looser, and takes the first type of a list', () => {
    const { declarative, loosened } = declarativeOf(
      z.object({
        email: z.email(),
        code: z.string().regex(/^[A-Z]+$/),
        ids: z.array(z.string()).max(3),
        either: z.union([z.string(), z.number()]),
      })
    );
    expect(declarative.properties?.either.type).toBe('string');
    expect(loosened).toEqual([
      'input.email: format email',
      'input.email: pattern',
      'input.code: pattern',
      'input.ids: item count',
    ]);
  });

  it('keeps the items of the arrays in a union', () => {
    const { declarative } = declarativeOf(
      z.object({
        fields: z.union([z.array(z.string()), z.boolean()]),
        same: z.union([z.array(z.string()).max(1), z.array(z.string()).min(2)]),
        other: z.union([
          z.array(z.object({ a: z.string() })),
          z.array(z.object({ b: z.string() })),
        ]),
      })
    );
    const { fields, same, other } = declarative.properties ?? {};
    expect(fields).toEqual({ type: 'array', items: { type: 'string' } });
    expect(same).toEqual({ type: 'array', items: { type: 'string' } });
    expect(Object.keys(other.items?.properties ?? {})).toEqual(['a', 'b']);
  });

  it('merges a union of objects into one object with every field', () => {
    const { declarative, loosened } = declarativeOf(
      z.union([z.object({ a: z.string() }), z.object({ b: z.string() })])
    );
    expect(Object.keys(declarative.properties ?? {})).toEqual(['a', 'b']);
    expect(loosened).toEqual(['input: one of several object forms']);
  });

  it('keeps the sample hint out of the YAML but available to the placeholders', () => {
    const { declarative } = declarativeOf(z.object({ when: z.string().datetime() }));
    const when = declarative.properties?.when;
    expect(JSON.stringify(when)).not.toContain('sampleHint');
    expect(when?.sampleHint).toEqual({ format: 'date-time', pattern: expect.any(String) });
  });
});
