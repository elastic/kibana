/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NODE_SHAPE_IDS } from '../../settings/types';
import { getShapePath } from './shape_path';

const CX = 50;
const CY = 50;
const MAX_RADIUS = 50;

const parsePathNumbers = (path: string): number[] => {
  const tokens = path.match(/-?\d+(?:\.\d+)?/g);
  return tokens === null ? [] : tokens.map(Number);
};

const maxDistanceFromCenter = (path: string): number => {
  const numbers = parsePathNumbers(path);
  let maxDist = 0;
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    const x = numbers[i];
    const y = numbers[i + 1];
    const dist = Math.hypot(x - CX, y - CY);
    if (dist > maxDist) {
      maxDist = dist;
    }
  }
  return maxDist;
};

describe('getShapePath', () => {
  it('returns a closed path for every shape id', () => {
    for (const shape of NODE_SHAPE_IDS) {
      const path = getShapePath(shape);
      expect(path.length).toBeGreaterThan(0);
      expect(path.endsWith('Z')).toBe(true);
    }
  });

  it('uses two arcs for a circle inscribed in the 0 0 100 100 view box', () => {
    const path = getShapePath('circle');
    expect(path).toContain('A 50 50');
    expect(path.match(/A 50 50/g)?.length).toBe(2);
    expect(path).toMatch(/^M 50 0/);
  });

  it('returns distinct paths for square and rounded square', () => {
    expect(getShapePath('square')).not.toBe(getShapePath('roundedSquare'));
    expect(getShapePath('roundedSquare')).toContain('A ');
  });

  it('builds a 10-vertex star path with alternating radii', () => {
    const path = getShapePath('star');
    expect(path.split(' L ').length).toBe(10);
    expect(path).toMatch(/^M 50\.000 0\.000 L/);
    expect(path).toContain(' L 50.000 72.000 L ');
  });

  describe('blob', () => {
    it('is deterministic for the same seed and options', () => {
      const options = { seed: 'person', blobLobes: 6, blobIrregularity: 0.4 };
      expect(getShapePath('blob', options)).toBe(getShapePath('blob', options));
    });

    it('varies with different seeds', () => {
      const pathA = getShapePath('blob', { seed: 'organization', blobIrregularity: 0.4 });
      const pathB = getShapePath('blob', { seed: 'person', blobIrregularity: 0.4 });
      expect(pathA).not.toBe(pathB);
    });

    it('draws a circle when irregularity is zero', () => {
      const path = getShapePath('blob', { seed: 'any', blobIrregularity: 0 });
      expect(path).toBe(getShapePath('circle'));
      expect(getShapePath('blob', { seed: 'any', blobIrregularity: 0 })).toBe(
        getShapePath('blob', { seed: 'other', blobIrregularity: 0 })
      );
    });

    it('keeps sampled coordinates inside the view box and within the enclosing circle', () => {
      const path = getShapePath('blob', {
        seed: 'fact.query',
        blobLobes: 8,
        blobIrregularity: 1,
      });
      const numbers = parsePathNumbers(path);
      for (const n of numbers) {
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThanOrEqual(100);
      }
      expect(maxDistanceFromCenter(path)).toBeLessThanOrEqual(MAX_RADIUS + 0.01);
    });

    it('clamps lobe count to 3 through 12', () => {
      const atMin = getShapePath('blob', { seed: 'x', blobLobes: 3, blobIrregularity: 0.5 });
      const belowMin = getShapePath('blob', { seed: 'x', blobLobes: 1, blobIrregularity: 0.5 });
      const atMax = getShapePath('blob', { seed: 'x', blobLobes: 12, blobIrregularity: 0.5 });
      const aboveMax = getShapePath('blob', { seed: 'x', blobLobes: 99, blobIrregularity: 0.5 });
      expect(belowMin).toBe(atMin);
      expect(aboveMax).toBe(atMax);
    });
  });
});
