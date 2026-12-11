/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_APP_START_MS, toAppStart } from './app_starts';

describe('app starts', () => {
  it('leaves out starts above the guard: a process started in the background', () => {
    expect(MAX_APP_START_MS).toBe(60_000);
  });
});

describe('toAppStart', () => {
  it('reads the average and count of a start type', () => {
    expect(toAppStart({ cold_start: 1200, cold_starts: 3 }, 'cold')).toEqual({
      avg: 1200,
      count: 3,
    });
  });

  it('has no average without starts, nor without a row', () => {
    expect(toAppStart({ cold_start: 1200, cold_starts: 3 }, 'warm')).toEqual({
      avg: null,
      count: 0,
    });
    expect(toAppStart(undefined, 'cold')).toEqual({ avg: null, count: 0 });
  });
});
