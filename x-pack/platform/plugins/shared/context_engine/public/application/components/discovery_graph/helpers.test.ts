/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBoundingBoxOrigin, hashToUnit } from './helpers';

describe('hashToUnit', () => {
  it('is deterministic for the same input', () => {
    expect(hashToUnit('stable-key')).toBe(hashToUnit('stable-key'));
  });

  it('returns a value in [0, 1)', () => {
    const samples = ['', 'a', 'longer-string', 'fact.query', '🙂'];
    for (const text of samples) {
      const value = hashToUnit(text);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('differs for different strings', () => {
    expect(hashToUnit('alpha')).not.toBe(hashToUnit('beta'));
  });
});

describe('getBoundingBoxOrigin', () => {
  it('returns the top-left corner of the circle bounding box', () => {
    expect(getBoundingBoxOrigin({ cx: 100, cy: 200, r: 25 })).toEqual({ x: 75, y: 175 });
  });
});
