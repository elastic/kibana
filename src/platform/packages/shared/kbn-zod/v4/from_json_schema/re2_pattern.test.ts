/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z } from '..';
import { fromJSONSchema, getUnsupportedJsonSchemaPatterns } from '.';
import type { FromJSONSchemaOptions } from '.';

const stringSchema = (props: Record<string, unknown>, options?: FromJSONSchemaOptions) => {
  const schema = fromJSONSchema({ type: 'string', ...props }, options);
  if (!schema) {
    throw new Error('fromJSONSchema returned undefined');
  }
  return schema;
};

describe('from_json_schema string patterns (RE2)', () => {
  it('matches a pattern with nested quantifiers in linear time', () => {
    const schema = stringSchema({ pattern: '^(a+)+$' });
    const start = performance.now();
    const result = schema.safeParse(`${'a'.repeat(10_000)}b`);
    expect(performance.now() - start).toBeLessThan(100);
    expect(result.success).toBe(false);
    expect(schema.safeParse('aaaa').success).toBe(true);
  });

  it('matches an unanchored pattern anywhere in the value', () => {
    const schema = stringSchema({ pattern: '[0-9]' });
    expect(schema.safeParse('abc1def').success).toBe(true);
    expect(schema.safeParse('abcdef').success).toBe(false);
  });

  it('keeps the pattern in the JSON Schema output', () => {
    const schema = stringSchema({ pattern: '^[a-z]+$' });
    expect(z.toJSONSchema(schema)).toMatchObject({ type: 'string', pattern: '^[a-z]+$' });
  });

  it.each([
    ['backreference', '^(a)\\1$', 'aa'],
    ['lookahead', '^(?=a)a$', 'a'],
    ['lookbehind', '(?<=a)b', 'ab'],
    ['repeat count over 1000', '^a{1,2000}$', 'aaa'],
  ])('rejects every value when the pattern has a %s', (_name, pattern, value) => {
    const schema = stringSchema({ pattern });
    const result = schema.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toContain('is not supported');
  });

  describe.each(['reject', 'native'] as const)('unsupportedPattern: %s', (unsupportedPattern) => {
    it('matches a pattern that RE2 can compile with RE2', () => {
      const schema = stringSchema({ pattern: '^(a+)+$' }, { unsupportedPattern });
      const start = performance.now();
      // V8 needs minutes for this input; RE2 does not backtrack.
      const result = schema.safeParse(`${'a'.repeat(40)}b`);
      expect(performance.now() - start).toBeLessThan(100);
      expect(result.success).toBe(false);
      expect(schema.safeParse('aaaa').success).toBe(true);
    });
  });

  it('rejects every value of an unsupported pattern by default', () => {
    const byDefault = stringSchema({ pattern: '^(?=a)a$' });
    const rejecting = stringSchema({ pattern: '^(?=a)a$' }, { unsupportedPattern: 'reject' });
    expect(byDefault.safeParse('a').success).toBe(false);
    expect(rejecting.safeParse('a').success).toBe(false);
  });

  it.each([
    ['backreference', '^(a)\\1$', 'aa', 'ab'],
    ['lookahead', '^(?=a)a$', 'a', 'b'],
    ['lookbehind', '(?<=a)b', 'ab', 'cb'],
    ['repeat count over 1000', '^a{1,2000}$', 'aaa', 'b'],
  ])(
    'matches a %s with JavaScript RegExp when unsupportedPattern is native',
    (_name, pattern, match, mismatch) => {
      const schema = stringSchema({ pattern }, { unsupportedPattern: 'native' });
      expect(schema.safeParse(match).success).toBe(true);
      expect(schema.safeParse(mismatch).success).toBe(false);
      expect(z.toJSONSchema(schema)).toMatchObject({ type: 'string', pattern });
    }
  );

  it('applies the option to nested string schemas', () => {
    const schema = fromJSONSchema(
      {
        type: 'object',
        properties: {
          tags: { type: 'array', items: { type: 'string', pattern: '^(?!-)[a-z-]+$' } },
        },
      },
      { unsupportedPattern: 'native' }
    );
    expect(schema?.safeParse({ tags: ['a-b'] }).success).toBe(true);
    expect(schema?.safeParse({ tags: ['-ab'] }).success).toBe(false);
  });

  it('fails the conversion when the pattern is invalid in JavaScript too', () => {
    expect(fromJSONSchema({ type: 'string', pattern: '[' })).toBeUndefined();
    expect(
      fromJSONSchema({ type: 'string', pattern: '[' }, { unsupportedPattern: 'native' })
    ).toBeUndefined();
  });

  it('skips the pattern check when the value exceeds maxLength', () => {
    const schema = stringSchema({ maxLength: 5, pattern: '^[a-z]+$' });
    const result = schema.safeParse('a'.repeat(10));
    expect(result.success).toBe(false);
    expect(result.error?.issues).toHaveLength(1);
    expect(result.error?.issues[0].code).toBe('too_big');
  });

  it('applies the pattern to date-time strings', () => {
    const schema = stringSchema({ format: 'date-time', pattern: '^2026-' });
    expect(schema.safeParse('2026-01-01T00:00:00Z').success).toBe(true);
    expect(schema.safeParse('2025-01-01T00:00:00Z').success).toBe(false);
  });
});

describe('from_json_schema uri strings', () => {
  it('applies minLength, maxLength, and pattern', () => {
    const schema = stringSchema({
      format: 'uri',
      minLength: 15,
      maxLength: 30,
      pattern: '^https://',
    });
    expect(schema.safeParse('https://example.com').success).toBe(true);
    expect(schema.safeParse('https://a.io').success).toBe(false);
    expect(schema.safeParse(`https://${'a'.repeat(30)}.com`).success).toBe(false);
    expect(schema.safeParse('http://example.com').success).toBe(false);
    expect(schema.safeParse('not a uri at all').success).toBe(false);
  });
});

describe('getUnsupportedJsonSchemaPatterns', () => {
  it('returns an empty list when every pattern compiles with RE2', () => {
    expect(
      getUnsupportedJsonSchemaPatterns({
        type: 'object',
        properties: { name: { type: 'string', pattern: '^[a-z]+$' } },
      })
    ).toEqual([]);
  });

  it('reports backreferences and lookarounds with their paths', () => {
    const result = getUnsupportedJsonSchemaPatterns({
      type: 'object',
      properties: {
        ok: { type: 'string', pattern: '^[a-z]+$' },
        backref: { type: 'string', pattern: '^(a)\\1$' },
        list: { type: 'array', items: { type: 'string', pattern: '^(?!x)' } },
        choice: { anyOf: [{ type: 'string', pattern: '(?<=a)b' }, { type: 'number' }] },
      },
    });
    expect(result.map(({ path, pattern }) => ({ path, pattern }))).toEqual([
      { path: ['properties', 'backref'], pattern: '^(a)\\1$' },
      { path: ['properties', 'list', 'items'], pattern: '^(?!x)' },
      { path: ['properties', 'choice', 'anyOf', '0'], pattern: '(?<=a)b' },
    ]);
    result.forEach(({ error }) => expect(error).toContain('error parsing regexp'));
  });

  it('ignores a "pattern" key inside a value and checks a property named like a value keyword', () => {
    expect(
      getUnsupportedJsonSchemaPatterns({
        type: 'object',
        default: { pattern: '(?=a)' },
        properties: {
          options: {
            type: 'object',
            examples: [{ pattern: '(?=a)' }],
            const: { pattern: '(?=a)' },
          },
          default: { type: 'string', pattern: '(?=a)' },
        },
      })
    ).toEqual([expect.objectContaining({ path: ['properties', 'default'], pattern: '(?=a)' })]);
  });

  it('ignores a property named "pattern"', () => {
    expect(
      getUnsupportedJsonSchemaPatterns({
        type: 'object',
        properties: { pattern: { type: 'string' } },
      })
    ).toEqual([]);
  });
});
