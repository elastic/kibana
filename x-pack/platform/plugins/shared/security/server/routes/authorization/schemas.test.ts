/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { booleanSchema, numberSchema } from './schemas';

describe('authorization route scalar schemas', () => {
  it('accepts booleans and case-insensitive boolean strings', () => {
    expect(booleanSchema.parse(true)).toBe(true);
    expect(booleanSchema.parse('FALSE')).toBe(false);
    expect(() => booleanSchema.parse('1')).toThrow();
  });

  it('coerces only valid numeric strings and rejects unsafe values', () => {
    const schema = numberSchema();
    expect(schema.parse(' 1e2 ')).toBe(100);
    for (const value of ['', ' ', '0x10', null, true, 1e20]) {
      expect(() => schema.parse(value)).toThrow();
    }
  });
});
