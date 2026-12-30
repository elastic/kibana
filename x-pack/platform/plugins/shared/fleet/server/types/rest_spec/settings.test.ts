/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PutSpaceSettingsRequestSchema } from './settings';

describe('PutSpaceSettingsRequestSchema', () => {
  it('should work with valid allowed_namespace_prefixes', () => {
    PutSpaceSettingsRequestSchema.body.validate({
      allowed_namespace_prefixes: ['test', 'test2'],
    });
  });

  it('should not accept allowed_namespace_prefixes with -', () => {
    expect(() =>
      PutSpaceSettingsRequestSchema.body.validate({
        allowed_namespace_prefixes: ['test', 'test-'],
      })
    ).toThrowErrorMatchingInlineSnapshot(`"[allowed_namespace_prefixes.1]: Must not contain -"`);
  });

  it.each(['test_prefix', 'prefix.with.dots', 'team1', 'a', 'a'.repeat(100)])(
    'should accept the valid prefix %s',
    (prefix) => {
      expect(() =>
        PutSpaceSettingsRequestSchema.body.validate({ allowed_namespace_prefixes: [prefix] })
      ).not.toThrow();
    }
  );

  it.each([
    ['test+Test', 'Invalid prefix: Namespace must be lowercase'],
    ['Test', 'Invalid prefix: Namespace must be lowercase'],
    ['test*', 'Invalid prefix: Namespace contains invalid characters'],
    ['te st', 'Invalid prefix: Namespace contains invalid characters'],
    ['test/', 'Invalid prefix: Namespace contains invalid characters'],
    ['test,other', 'Invalid prefix: Namespace contains invalid characters'],
    ['test:', 'Invalid prefix: Namespace contains invalid characters'],
    ['test#', 'Invalid prefix: Namespace contains invalid characters'],
    ['', 'Invalid prefix: Namespace is required'],
    [' ', 'Invalid prefix: Namespace is required'],
  ])('should not accept the invalid prefix "%s"', (prefix, message) => {
    expect(() =>
      PutSpaceSettingsRequestSchema.body.validate({ allowed_namespace_prefixes: ['ok', prefix] })
    ).toThrow(`[allowed_namespace_prefixes.1]: ${message}`);
  });

  it('should not accept a prefix longer than 100 characters', () => {
    expect(() =>
      PutSpaceSettingsRequestSchema.body.validate({
        allowed_namespace_prefixes: ['ok', 'a'.repeat(101)],
      })
    ).toThrow(
      '[allowed_namespace_prefixes.1]: value has length [101] but it must have a maximum length of [100]'
    );
  });
});
