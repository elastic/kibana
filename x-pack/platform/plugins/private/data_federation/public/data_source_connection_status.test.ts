/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getMockDataSourceConnectionCheckedAt } from './data_source_connection_status';

const MINUTE_MS = 60 * 1000;

describe('getMockDataSourceConnectionCheckedAt', () => {
  const now = 1_700_000_000_000;

  it('is stable for the same name and now', () => {
    expect(getMockDataSourceConnectionCheckedAt('alpha', now)).toBe(
      getMockDataSourceConnectionCheckedAt('alpha', now)
    );
  });

  it('is between 1 and 55 minutes before now', () => {
    for (const name of ['', 'a', 'alpha', 'beta', 'my-s3-source', 'Source B', 'x'.repeat(100)]) {
      const minutesAgo = (now - getMockDataSourceConnectionCheckedAt(name, now)) / MINUTE_MS;

      expect(Number.isInteger(minutesAgo)).toBe(true);
      expect(minutesAgo).toBeGreaterThanOrEqual(1);
      expect(minutesAgo).toBeLessThanOrEqual(55);
    }
  });

  it('does not give every name the same age', () => {
    const ages = new Set(
      ['alpha', 'beta', 'gamma', 'delta', 'epsilon'].map((name) =>
        getMockDataSourceConnectionCheckedAt(name, now)
      )
    );

    expect(ages.size).toBeGreaterThan(1);
  });
});
