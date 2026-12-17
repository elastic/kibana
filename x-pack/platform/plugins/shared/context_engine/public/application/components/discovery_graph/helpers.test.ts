/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ZOOM_CSS_VARIABLE } from './constants';
import {
  getBoundingBoxOrigin,
  getKiKey,
  hashToUnit,
  toLabelLength,
  toScreenLength,
} from './helpers';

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

describe('toScreenLength', () => {
  it('divides the length by the zoom variable, keeping its unit', () => {
    expect(toScreenLength('1px')).toBe(`calc(1px / var(${ZOOM_CSS_VARIABLE}))`);
    expect(toScreenLength('0.8571rem')).toBe(`calc(0.8571rem / var(${ZOOM_CSS_VARIABLE}))`);
  });
});

describe('toLabelLength', () => {
  it('multiplies flow px by the zoom variable', () => {
    expect(toLabelLength(160)).toBe(`calc(160px * var(${ZOOM_CSS_VARIABLE}))`);
  });
});

describe('getBoundingBoxOrigin', () => {
  it('returns the top-left corner of the circle bounding box', () => {
    expect(getBoundingBoxOrigin({ cx: 100, cy: 200, r: 25 })).toEqual({ x: 75, y: 175 });
  });
});

describe('getKiKey', () => {
  it('joins index and id with a colon', () => {
    expect(getKiKey({ index: 'backing-1', id: 'ki-42' })).toBe('backing-1:ki-42');
  });

  it('does not reinterpret colons inside id', () => {
    expect(getKiKey({ index: 'backing-1', id: 'nested:with:colons' })).toBe(
      'backing-1:nested:with:colons'
    );
  });
});
