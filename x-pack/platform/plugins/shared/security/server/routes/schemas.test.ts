/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';

import { booleanSchema, jsonFromString, numberSchema } from './schemas';

describe('route schemas', () => {
  it('accepts booleans and case-insensitive boolean strings', () => {
    expect(booleanSchema.parse(true)).toBe(true);
    expect(booleanSchema.parse('FALSE')).toBe(false);
    expect(() => booleanSchema.parse('1')).toThrow();
  });

  it('ignores whitespace around boolean strings like config-schema', () => {
    expect(booleanSchema.parse(' true ')).toBe(true);
    expect(booleanSchema.parse('\tFALSE\n')).toBe(false);
    for (const value of ['tr ue', ' ', '']) {
      expect(() => booleanSchema.parse(value)).toThrow();
    }
  });

  it('coerces only valid numeric strings and rejects unsafe values', () => {
    const schema = numberSchema();
    expect(schema.parse(' 1e2 ')).toBe(100);
    for (const value of ['', ' ', '0x10', null, true, 1e20]) {
      expect(() => schema.parse(value)).toThrow();
    }
  });

  it('rejects strings over the boolean and number limits', () => {
    expect(booleanSchema.safeParse('FALSEF').success).toBe(false);
    expect(booleanSchema.parse(`${' '.repeat(60)}true`)).toBe(true);
    expect(booleanSchema.safeParse(`${' '.repeat(61)}true`).success).toBe(false);
    const schema = numberSchema();
    expect(schema.parse('0'.repeat(64))).toBe(0);
    expect(schema.safeParse('0'.repeat(65)).success).toBe(false);
  });

  describe('jsonFromString', () => {
    it('parses a JSON object string', () => {
      const schema = jsonFromString(z.object({ name: z.string() }));
      expect(schema.parse('{"name":"test"}')).toEqual({ name: 'test' });
    });

    it('parses a JSON array string', () => {
      const schema = jsonFromString(z.array(z.number()));
      expect(schema.parse('[1,2]')).toEqual([1, 2]);
    });

    it('passes a plain object through', () => {
      const value = { name: 'test' };
      const schema = jsonFromString(z.object({ name: z.string() }));
      expect(schema.parse(value)).toEqual(value);
    });

    it('leaves an invalid JSON string for the schema to reject', () => {
      const schema = jsonFromString(z.object({ name: z.string() }));
      expect(schema.safeParse('{invalid').success).toBe(false);
    });

    it('accepts undefined when the schema is optional', () => {
      const schema = jsonFromString(z.object({ name: z.string() }).optional());
      expect(schema.parse(undefined)).toBeUndefined();
    });
  });
});
