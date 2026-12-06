/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { credentialRecoverySchema } from './credential_recovery';
import { booleanSchema, durationSchema, numberSchema } from './validation';

describe('test endpoint validation', () => {
  it.each([
    [42, 42],
    [' 4.5 ', 4.5],
    ['1e2', 100],
    ['.5', 0.5],
  ])('coerces numeric input %p', (input, expected) => {
    expect(numberSchema.parse(input)).toBe(expected);
  });

  it.each(['', ' ', '0x10', 'Infinity', '1e999', Number.MAX_SAFE_INTEGER + 1, null, true])(
    'rejects invalid numeric input %p',
    (input) => {
      expect(numberSchema.safeParse(input).success).toBe(false);
    }
  );

  it.each([
    [true, true],
    [false, false],
    ['TRUE', true],
    ['false', false],
  ])('coerces boolean input %p', (input, expected) => {
    expect(booleanSchema.parse(input)).toBe(expected);
  });

  it.each(['yes', ' true ', 1, null])('rejects invalid boolean input %p', (input) => {
    expect(booleanSchema.safeParse(input).success).toBe(false);
  });

  it.each([
    ['30s', 30_000],
    ['1m30s', 90_000],
    ['1000', 1_000],
    ['', 0],
    [500, 500],
  ])('parses duration %p', (input, expected) => {
    expect(durationSchema.parse(input).asMilliseconds()).toBe(expected);
  });

  it.each(['-1s', '1.5s', 'invalid', '1s'.repeat(129), -1, 0.5, null])(
    'rejects invalid duration %p',
    (input) => {
      expect(durationSchema.safeParse(input).success).toBe(false);
    }
  );

  it('applies recovery defaults and rejects unknown properties', () => {
    const body = { scenario: 'grants', backend: 'es', waitMs: '10' };
    expect(credentialRecoverySchema.parse(body)).toEqual({
      scenario: 'grants',
      backend: 'es',
      waitMs: 10,
      secondWaitMs: 0,
      probeFirst: true,
    });
    expect(credentialRecoverySchema.safeParse({ ...body, extra: true }).success).toBe(false);
    expect(credentialRecoverySchema.safeParse({ ...body, waitMs: 70_001 }).success).toBe(false);
  });
});
