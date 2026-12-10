/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { format } from '@cfworker/json-schema';
import { sampleJsonSchema, sampleSchema } from './sample_schema';

const sample = (schema: unknown, schemas = {}) => sampleSchema(schema, { components: { schemas } });

describe('sampleSchema', () => {
  it.each([
    ['examples', { type: 'string', examples: ['ex'], default: 'def' }, 'ex'],
    ['default', { type: 'string', default: 'def', enum: ['a'] }, 'def'],
    ['const', { const: 3 }, 3],
    ['the first enum value', { type: 'string', enum: ['a', 'b'] }, 'a'],
  ])('prefers %s', (_, schema, expected) => {
    expect(sample(schema)).toBe(expected);
  });

  it.each([
    [{ type: 'string', format: 'date-time' }, '2026-01-01T00:00:00Z'],
    [{ type: 'string', format: 'uuid' }, '00000000-0000-4000-8000-000000000000'],
    [{ type: 'string', minLength: 10 }, 'stringxxxx'],
    [{ type: 'string', maxLength: 3 }, 'str'],
    [{ type: 'integer', minimum: 5 }, 5],
    [{ type: 'integer', exclusiveMinimum: 5 }, 6],
    [{ type: 'number', maximum: -2 }, -2],
    [{ type: 'boolean' }, true],
    [{ type: ['null', 'string'] }, 'string'],
    [{ type: 'integer', minimum: 5, multipleOf: 4 }, 8],
    [{ type: 'number', multipleOf: 0.25, minimum: 0.1 }, 0.25],
    [{ type: 'string', pattern: '^[0-9a-fA-F]{24}$' }, 'a'.repeat(24)],
    [{ type: 'string', pattern: '^[A-Z]{2}-\\d+$', minLength: 6 }, 'AA-000'],
    [{ type: 'array', items: { type: 'string' }, maxItems: 0 }, []],
  ])('builds a placeholder for %j', (schema, expected) => {
    expect(sample(schema)).toEqual(expected);
  });

  it.each(Object.entries(format))(
    'samples strings the response validator accepts as %s',
    (name, accepts) => {
      expect(accepts(String(sample({ type: 'string', format: name })))).toBe(true);
    }
  );

  it('builds objects and arrays, resolving refs against the document', () => {
    const schemas = { Tag: { type: 'object', properties: { name: { type: 'string' } } } };
    const schema = {
      type: 'object',
      properties: {
        tags: { type: 'array', items: { $ref: '#/components/schemas/Tag' } },
        pair: { type: 'array', minItems: 2, items: { type: 'integer' } },
      },
    };

    expect(sample(schema, schemas)).toEqual({ tags: [{ name: 'string' }], pair: [0, 0] });
  });

  it.each([
    [{ type: 'string' }, 'string'.padEnd(1024, 'x')],
    [{ type: 'string', maxLength: 8, examples: ['ex'] }, 'stringxx'],
    [{ type: 'string', maxLength: 10_000_000 }, 'string'.padEnd(65_536, 'x')],
    [{ type: 'string', pattern: '^[A-Z]{2}-\\d+$', maxLength: 6 }, 'AA-000'],
    [{ type: 'string', format: 'uuid' }, '00000000-0000-4000-8000-000000000000'],
    [{ type: 'string', enum: ['a', 'b'] }, 'b'],
    [{ type: 'integer', format: 'int32' }, 2147483647],
    [{ type: 'integer', format: 'int64' }, Number.MAX_SAFE_INTEGER],
    [{ type: 'integer', exclusiveMaximum: 10, multipleOf: 4 }, 8],
    [{ type: 'number', maximum: 2.5, default: 1 }, 2.5],
    [{ type: 'number', exclusiveMaximum: 3 }, 2.5],
    [{ type: 'array', items: { type: 'boolean' } }, [true, true, true]],
    [{ type: 'array', items: { type: 'boolean' }, maxItems: 5 }, Array(5).fill(true)],
    [{ type: 'array', items: { type: 'boolean' }, maxItems: 5, uniqueItems: true }, [true]],
  ])('samples %j at its upper bounds in boundary mode', (schema, expected) => {
    expect(sampleSchema(schema, {}, { boundary: true })).toEqual(expected);
  });

  it.each([
    [{ type: 'string' }, ['string', 'string1', 'string2']],
    [{ type: 'string', maxLength: 6 }, ['string', 'strin1', 'strin2']],
    [
      { type: 'string', format: 'uuid' },
      [
        '00000000-0000-4000-8000-000000000000',
        '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000002',
      ],
    ],
    [{ type: 'string', enum: ['open', 'closed', 'merged'] }, ['open', 'closed', 'merged']],
    [{ type: 'integer', maximum: 1 }, [0, 1, -2]],
    [{ type: 'boolean' }, [true, false]],
    [
      { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } },
      [{ id: 0 }, { id: 1 }, { id: 2 }],
    ],
  ])('samples distinct items of %j for uniqueItems arrays', (items, expected) => {
    const schema = { type: 'array', uniqueItems: true, minItems: expected.length, items };

    expect(sampleSchema(schema, {})).toEqual(expected);
  });

  it.each([false, true])(
    'samples object items as independent copies (uniqueItems: %s)',
    (uniqueItems) => {
      const schema = {
        type: 'array',
        minItems: 2,
        uniqueItems,
        items: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            tags: { type: 'array', items: { type: 'string' } },
          },
        },
      };

      const [first, second] = sampleSchema(schema, {}) as Array<{ tags: string[] }>;
      first.tags.push('changed');

      expect(second).not.toBe(first);
      expect(second.tags).not.toContain('changed');
    }
  );

  it('skips the null that nullable enums end with in boundary mode', () => {
    expect(
      sampleSchema({ type: ['string', 'null'], enum: ['a', 'b', null] }, {}, { boundary: true })
    ).toBe('b');
  });

  it('applies properties next to anyOf variants to every variant', () => {
    const schema = {
      allOf: [
        { type: 'object', required: ['title'], properties: { title: { type: 'string' } } },
        { anyOf: [{ type: 'object', properties: { url: { type: 'string', format: 'uri' } } }] },
      ],
    };

    expect(sample(schema)).toEqual({ title: 'string', url: 'https://example.com/' });
  });

  it('fills required properties the schema never declares', () => {
    const properties = { id: { type: 'integer' } };
    const required = ['id', 'archived_at'];

    expect(sample({ type: 'object', properties, required })).toEqual({ id: 0, archived_at: null });
    expect(
      sample({ type: 'object', properties, required, additionalProperties: { type: 'string' } })
    ).toEqual({ id: 0, archived_at: 'string' });
  });

  it('adds entries to maps until they have minProperties', () => {
    expect(
      sample({ type: 'object', minProperties: 2, additionalProperties: { type: 'string' } })
    ).toEqual({ key1: 'string', key2: 'string' });
    // Generated names skip the declared ones.
    expect(
      sample({
        type: 'object',
        minProperties: 2,
        properties: { key2: { type: 'integer' } },
        required: ['key2'],
        additionalProperties: { type: 'string' },
      })
    ).toEqual({ key2: 0, key1: 'string' });
    expect(sample({ type: 'object', minProperties: 1 })).toEqual({ key1: 'value' });
    expect(sample({ type: 'object', minProperties: 1, additionalProperties: false })).toEqual({});
  });

  it('keeps declared names out of generated map entries, even when the sample omits them', () => {
    expect(
      sampleJsonSchema(
        {
          type: 'object',
          minProperties: 2,
          properties: { id: { type: 'integer' }, key1: { type: 'integer' } },
          required: ['id'],
          additionalProperties: { type: 'string' },
        },
        { optional: 'required' }
      )
    ).toEqual({ id: 0, key2: 'string' });
  });

  it('takes the first non-null variant and merges allOf parts', () => {
    expect(sample({ anyOf: [{ type: 'null' }, { type: 'integer' }] })).toBe(0);
    expect(
      sample({
        allOf: [
          { type: 'object', properties: { a: { type: 'string' } } },
          { type: 'object', properties: { b: { type: 'boolean' } } },
        ],
      })
    ).toEqual({ a: 'string', b: true });
  });

  it('merges allOf parts that are refs to refs', () => {
    expect(
      sample(
        {
          allOf: [
            { $ref: '#/components/schemas/Alias' },
            { type: 'object', properties: { b: { type: 'boolean' } } },
          ],
        },
        {
          Alias: { $ref: '#/components/schemas/Named' },
          Named: { type: 'object', properties: { a: { type: 'string' } } },
        }
      )
    ).toEqual({ a: 'string', b: true });
  });

  it('combines the constraints of a property declared by several allOf parts', () => {
    const schemas = {
      Trait: { type: 'object', properties: { type: { type: 'string' }, id: { type: 'string' } } },
    };
    const schema = {
      allOf: [
        { type: 'object', properties: { type: { type: 'string', enum: ['DOCUMENT'] } } },
        { $ref: '#/components/schemas/Trait' },
      ],
    };

    expect(sample(schema, schemas)).toEqual({ type: 'DOCUMENT', id: 'string' });
  });

  it('keeps samples of recursive schemas finite', () => {
    const schemas = {
      Node: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
          children: { type: 'array', items: { $ref: '#/components/schemas/Node' } },
        },
      },
    };

    expect(sample({ $ref: '#/components/schemas/Node' }, schemas)).toEqual({
      id: 'string',
      children: [{ id: 'string', children: [{ id: 'string' }] }],
    });
  });
});

describe('sampleJsonSchema', () => {
  const schema = {
    type: 'object',
    required: ['query', 'filter'],
    properties: {
      query: { type: 'string', minLength: 1 },
      limit: { type: 'integer', default: 10 },
      filter: { $ref: '#/$defs/Filter' },
    },
    $defs: {
      Filter: {
        type: 'object',
        required: ['field'],
        properties: { field: { type: 'string' }, exact: { type: 'boolean' } },
      },
    },
  };

  it('includes optional properties and resolves refs against the schema itself', () => {
    expect(sampleJsonSchema(schema)).toEqual({
      query: 'string',
      limit: 10,
      filter: { field: 'string', exact: true },
    });
  });

  it('leaves out optional properties at every depth with optional: required', () => {
    expect(sampleJsonSchema(schema, { optional: 'required' })).toEqual({
      query: 'string',
      filter: { field: 'string' },
    });
  });

  it('skips object examples and defaults with optional: required', () => {
    const withDefault = {
      ...schema,
      default: { query: 'x', limit: 10, filter: { field: 'f' } },
      example: { query: 'y', limit: 20, filter: { field: 'g' } },
    };

    expect(sampleJsonSchema(withDefault, { optional: 'required' })).toEqual({
      query: 'string',
      filter: { field: 'string' },
    });
  });

  it('samples at the upper bounds with boundary, ignoring defaults', () => {
    const bounded = {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 5 },
        limit: { type: 'integer', maximum: 100, default: 10 },
        sort: { enum: ['asc', 'desc'] },
      },
    };

    expect(sampleJsonSchema(bounded, { boundary: true })).toEqual({
      query: 'strin',
      limit: 100,
      sort: 'desc',
    });
  });
});
