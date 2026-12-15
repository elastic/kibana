/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatAgo } from './sessions_updated_at';

describe('formatAgo', () => {
  it.each([
    [0, '0 s ago'],
    [15_400, '15 s ago'],
    [59_000, '59 s ago'],
    [60_000, '1 min ago'],
    [3_599_000, '59 min ago'],
    [3_600_000, '1 h ago'],
    [-5_000, '0 s ago'],
  ])('says %d ms as %s', (elapsedMs, text) => {
    expect(formatAgo(elapsedMs)).toBe(text);
  });
});
