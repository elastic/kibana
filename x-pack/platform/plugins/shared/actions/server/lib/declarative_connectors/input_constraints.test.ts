/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { getPatternError, getRequiredGroupErrors } from './input_constraints';
import { declarativeJsonSchemaToZod } from './json_schema_to_zod';
import type { DeclarativeJsonSchema } from './types';

const accepts = (definition: DeclarativeJsonSchema, value: unknown): boolean =>
  declarativeJsonSchemaToZod(definition).safeParse(value).success;

const messages = (definition: DeclarativeJsonSchema, value: unknown): string[] =>
  declarativeJsonSchemaToZod(definition)
    .safeParse(value)
    .error?.issues.map(({ message }) => message) ?? [];

describe('pattern', () => {
  it('matches anywhere in the value unless it is anchored', () => {
    expect(accepts({ type: 'string', pattern: '^/' }, '/api/v1')).toBe(true);
    expect(accepts({ type: 'string', pattern: '^/' }, 'api/v1')).toBe(false);
    expect(accepts({ type: 'string', pattern: 'b' }, 'abc')).toBe(true);
    expect(messages({ type: 'string', pattern: '^/' }, 'api')).toEqual([
      'Must match the pattern ^/',
    ]);
  });

  it('works together with length, enum, format and optional fields', () => {
    expect(accepts({ type: 'string', pattern: '^a', maxLength: 2 }, 'abc')).toBe(false);
    expect(accepts({ type: 'string', pattern: '^a', enum: ['ab', 'b'] }, 'b')).toBe(false);
    expect(accepts({ type: 'string', pattern: '^https:', format: 'uri' }, 'http://a.b')).toBe(
      false
    );
    const object: DeclarativeJsonSchema = {
      type: 'object',
      properties: { id: { type: 'string', pattern: '^[a-f0-9]{32}$' } },
    };
    expect(accepts(object, {})).toBe(true);
    expect(accepts(object, { id: 'x' })).toBe(false);
  });

  it('takes linear time on a pattern that is slow in a backtracking engine', () => {
    const start = Date.now();
    expect(accepts({ type: 'string', pattern: '^(a+)+$' }, `${'a'.repeat(5000)}!`)).toBe(false);
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('is visible in the JSON Schema, next to the description', () => {
    const schema = declarativeJsonSchemaToZod({
      type: 'object',
      properties: {
        path: {
          type: 'string',
          pattern: '^/',
          description: 'API path',
          meta: { label: 'Path' },
        },
      },
      required: ['path'],
    });
    expect(z.toJSONSchema(schema)).toMatchObject({
      properties: { path: { type: 'string', pattern: '^/', description: 'API path' } },
    });
  });

  it('stays in the JSON Schema of a field with UI metadata and no description', () => {
    const path: DeclarativeJsonSchema = { type: 'string', pattern: '^/', meta: { label: 'Path' } };
    const schema = declarativeJsonSchemaToZod({
      type: 'object',
      properties: { path, optionalPath: path },
      required: ['path'],
    });
    expect(z.toJSONSchema(schema)).toMatchObject({
      properties: {
        path: { pattern: '^/', label: 'Path' },
        optionalPath: { pattern: '^/', label: 'Path' },
      },
    });
  });

  it.each(['(', '(?=a)', '(a)\\1'])('reports %s as invalid', (pattern) => {
    expect(getPatternError(pattern)).toEqual(expect.any(String));
  });
});

describe('minItems and maxItems', () => {
  const ids: DeclarativeJsonSchema = {
    type: 'array',
    items: { type: 'string' },
    minItems: 1,
    maxItems: 2,
  };

  it('limits the number of items', () => {
    expect([[], ['a'], ['a', 'b'], ['a', 'b', 'c']].map((value) => accepts(ids, value))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    expect(z.toJSONSchema(declarativeJsonSchemaToZod(ids))).toMatchObject({
      minItems: 1,
      maxItems: 2,
    });
  });
});

describe('oneOf and anyOf', () => {
  const properties: DeclarativeJsonSchema['properties'] = {
    id: { type: 'string' },
    name: { type: 'string' },
    domain: { type: 'string' },
  };
  const groups = [{ required: ['id'] }, { required: ['name', 'domain'] }];

  it('takes exactly one group', () => {
    const schema: DeclarativeJsonSchema = { type: 'object', properties, oneOf: groups };
    expect(accepts(schema, { id: '1' })).toBe(true);
    expect(accepts(schema, { name: 'a', domain: 'b' })).toBe(true);
    expect(accepts(schema, { id: '1', name: 'a', domain: 'b' })).toBe(false);
    expect(messages(schema, { name: 'a' })).toEqual([
      'Provide exactly one of: id; or name and domain',
    ]);
  });

  it('takes one or more groups', () => {
    const schema: DeclarativeJsonSchema = { type: 'object', properties, anyOf: groups };
    expect(accepts(schema, { id: '1', name: 'a', domain: 'b' })).toBe(true);
    expect(messages(schema, {})).toEqual(['Provide at least one of: id; or name and domain']);
  });

  it('says so in the description, as LLM APIs refuse the keywords at the top level', () => {
    const target: DeclarativeJsonSchema = {
      type: 'object',
      properties,
      description: 'What to block.',
      oneOf: groups,
    };
    const schema = z.toJSONSchema(
      declarativeJsonSchemaToZod({
        type: 'object',
        properties: { ...properties, target },
        anyOf: groups,
      })
    );
    expect(schema).toMatchObject({
      description: 'Provide at least one of: id; or name and domain.',
      properties: {
        target: {
          description: 'What to block. Provide exactly one of: id; or name and domain.',
        },
      },
    });
    expect(schema).not.toHaveProperty('anyOf');
  });

  it('keeps refusing unknown properties', () => {
    expect(
      accepts(
        { type: 'object', properties, additionalProperties: false, anyOf: groups },
        { id: '1', other: 1 }
      )
    ).toBe(false);
  });

  it('reports unknown properties and properties that are always set', () => {
    expect(
      getRequiredGroupErrors([{ required: ['id'] }, { required: ['limit'] }], {
        limit: { type: 'integer', default: 10 },
      })
    ).toEqual(['"id" has no property definition.', '"limit" has a default, so it is always set.']);
  });
});
