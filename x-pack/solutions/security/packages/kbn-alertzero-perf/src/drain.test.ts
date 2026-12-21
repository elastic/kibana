/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseDrainMs, sleepDrain } from './drain';

describe('parseDrainMs', () => {
  it.each([
    ['5m', 300_000],
    ['30s', 30_000],
    ['1h', 3_600_000],
    ['500ms', 500],
  ])('parses %s', (value, ms) => {
    expect(parseDrainMs(value)).toBe(ms);
  });

  it.each(['', '5', '5minutes', '0m', '-1s', 'forever'])('rejects "%s"', (value) => {
    expect(() => parseDrainMs(value)).toThrow('drain');
  });
});

describe('sleepDrain', () => {
  it('sleeps for the parsed duration', async () => {
    const sleep = jest.fn().mockResolvedValue(undefined);
    await expect(sleepDrain('5m', sleep)).resolves.toBe(300_000);
    expect(sleep).toHaveBeenCalledWith(300_000);
  });
});
