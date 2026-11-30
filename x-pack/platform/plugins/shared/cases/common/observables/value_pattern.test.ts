/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RE2JS } from 're2js';
import { compileValuePattern } from './value_pattern';

describe('compileValuePattern', () => {
  it('compiles a pattern with RE2', () => {
    const compiled = compileValuePattern('^E\\d{6}$');

    expect(compiled).toBeInstanceOf(RE2JS);
    expect(compiled?.matcher('E123456').find()).toBe(true);
    expect(compiled?.matcher('E12345').find()).toBe(false);
  });

  it('compiles a pattern with nested repetition, which RE2 matches in linear time', () => {
    expect(compileValuePattern('^(a+)+$')).toBeInstanceOf(RE2JS);
  });

  it.each(['(', '[', '(?=a)a', '(a)\\1', '\\u0041'])(
    'returns null for the pattern %s, which RE2 does not compile',
    (pattern) => {
      expect(compileValuePattern(pattern)).toBeNull();
    }
  );
});
