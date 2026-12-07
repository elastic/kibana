/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PACKAGE_POLICY_VARIABLE_STRING_ARRAY_MAX_SIZE } from '../../constants/package_policy';

import { SimplifiedVarsSchema } from './package_policy_schema';

describe('SimplifiedVarsSchema', () => {
  it('should validate a string "true" as a string and not coerce it to boolean', () => {
    const result = SimplifiedVarsSchema.validate({ myVar: 'true' });
    expect(result.myVar).toBe('true');
    expect(typeof result.myVar).toBe('string');
  });

  it('should validate a string "false" as a string and not coerce it to boolean', () => {
    const result = SimplifiedVarsSchema.validate({ myVar: 'false' });
    expect(result.myVar).toBe('false');
    expect(typeof result.myVar).toBe('string');
  });

  it('should validate an actual boolean value correctly', () => {
    const result = SimplifiedVarsSchema.validate({ myVar: true });
    expect(result.myVar).toBe(true);
    expect(typeof result.myVar).toBe('boolean');
  });

  it('should accept string arrays with more than 100 items', () => {
    const value = Array.from({ length: 103 }, (_, i) => `/var/log/app-${i}.log`);
    expect(SimplifiedVarsSchema.validate({ paths: value }).paths).toEqual(value);
  });

  it('should accept string arrays up to the maximum size', () => {
    const value = Array.from(
      { length: PACKAGE_POLICY_VARIABLE_STRING_ARRAY_MAX_SIZE },
      (_, i) => `/var/log/app-${i}.log`
    );
    expect(SimplifiedVarsSchema.validate({ paths: value }).paths).toEqual(value);
  });

  it('should reject string arrays above the maximum size', () => {
    const value = Array.from(
      { length: PACKAGE_POLICY_VARIABLE_STRING_ARRAY_MAX_SIZE + 1 },
      (_, i) => `/var/log/app-${i}.log`
    );
    expect(() => SimplifiedVarsSchema.validate({ paths: value })).toThrow();
  });
});
