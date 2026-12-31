/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { configSchema } from './config';

describe('triager config', () => {
  it('defaults to the triager, 8 calls a run, 500 a day and a 60 second timeout', () => {
    expect(configSchema.validate({}).triager).toEqual({
      mode: 'triager',
      spaceModes: {},
      maxCallsPerRun: 8,
      maxCallsPerDay: 500,
      timeoutMs: 60_000,
    });
  });

  it('lets an operator turn the triager off with the template mode', () => {
    expect(configSchema.validate({ triager: { mode: 'template' } }).triager.mode).toBe('template');
  });

  it.each([
    { mode: 'other' },
    { spaceModes: { evals: 'other' } },
    { maxCallsPerRun: -1 },
    { maxCallsPerRun: 51 },
    { maxCallsPerDay: 5_001 },
    { timeoutMs: 4_999 },
    { timeoutMs: 300_001 },
  ])('rejects %p', (triager) => {
    expect(() => configSchema.validate({ triager })).toThrow();
  });
});
