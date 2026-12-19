/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JsonValueCodec } from './common';

describe('JsonValueCodec', () => {
  it('accepts JSON values within the configured bounds', () => {
    expect(JsonValueCodec.safeParse({ name: 'monitor', values: [true, 2, null] }).success).toBe(
      true
    );
  });

  it('rejects arrays and strings above the configured bounds', () => {
    expect(JsonValueCodec.safeParse(Array.from({ length: 1_001 }, () => null)).success).toBe(false);
    expect(JsonValueCodec.safeParse('x'.repeat(1_000_001)).success).toBe(false);
  });

  it('rejects values above the configured nesting depth', () => {
    let value: unknown = 'leaf';
    for (let depth = 0; depth < 11; depth++) {
      value = [value];
    }
    expect(JsonValueCodec.safeParse(value).success).toBe(false);
  });
});
