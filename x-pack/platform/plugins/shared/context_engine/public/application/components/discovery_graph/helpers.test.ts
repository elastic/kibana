/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBoundingBoxOrigin, getNodeId, hashToUnit } from './helpers';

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

  it('handles an empty string', () => {
    const value = hashToUnit('');
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
    expect(value).toBe(hashToUnit(''));
  });
});

describe('getNodeId', () => {
  it('formats level and key', () => {
    expect(getNodeId('group', 'fact')).toBe('group:fact');
    expect(getNodeId('type', 'fact.query')).toBe('type:fact.query');
    expect(getNodeId('ki', 'idx:abc')).toBe('ki:idx:abc');
  });
});

describe('getBoundingBoxOrigin', () => {
  it('returns the top-left corner of the circle bounding box', () => {
    expect(getBoundingBoxOrigin({ cx: 100, cy: 200, r: 25 })).toEqual({ x: 75, y: 175 });
  });
});
