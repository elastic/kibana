/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../../settings/defaults';
import { NODE_SHAPE_IDS } from '../../settings/types';
import { getShapeInnerRadiusRatio, getShapePath } from './shape_path';

const CX = 50;
const CY = 50;
const R = 50;

const defaultBlobOptions = () => {
  const { blobLobes, blobIrregularity, blobAngleJitter, blobRipples, blobSmoothness, blobSeed } =
    DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry;
  return { blobLobes, blobIrregularity, blobAngleJitter, blobRipples, blobSmoothness, blobSeed };
};

const parsePathNumbers = (path: string): number[] => {
  const tokens = path.match(/-?\d+(?:\.\d+)?/g);
  return tokens === null ? [] : tokens.map(Number);
};

const distancesFromCenter = (path: string): number[] => {
  const numbers = parsePathNumbers(path);
  const distances: number[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    distances.push(Math.hypot(numbers[i] - CX, numbers[i + 1] - CY));
  }
  return distances;
};

const radialSpread = (path: string): number => {
  const distances = distancesFromCenter(path);
  return Math.max(...distances) - Math.min(...distances);
};

const countCurveSegments = (path: string): number => path.match(/\bC\b/g)?.length ?? 0;

const cubicAt = (
  p0x: number,
  p0y: number,
  cp1x: number,
  cp1y: number,
  cp2x: number,
  cp2y: number,
  p3x: number,
  p3y: number,
  t: number
): { x: number; y: number } => {
  const u = 1 - t;
  const uu = u * u;
  const uuu = uu * u;
  const tt = t * t;
  const ttt = tt * t;
  return {
    x: uuu * p0x + 3 * uu * t * cp1x + 3 * u * tt * cp2x + ttt * p3x,
    y: uuu * p0y + 3 * uu * t * cp1y + 3 * u * tt * cp2y + ttt * p3y,
  };
};

const sampleBlobOutlineDistances = (path: string, stepsPerSegment: number): number[] => {
  const moveMatch = path.match(/^M (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/);
  if (moveMatch === null) {
    return [];
  }
  let p0x = Number(moveMatch[1]);
  let p0y = Number(moveMatch[2]);
  const distances: number[] = [Math.hypot(p0x - CX, p0y - CY)];
  const curvePattern =
    /C (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g;
  let match = curvePattern.exec(path);
  while (match !== null) {
    const cp1x = Number(match[1]);
    const cp1y = Number(match[2]);
    const cp2x = Number(match[3]);
    const cp2y = Number(match[4]);
    const endX = Number(match[5]);
    const endY = Number(match[6]);
    for (let step = 1; step <= stepsPerSegment; step += 1) {
      const t = step / stepsPerSegment;
      const pt = cubicAt(p0x, p0y, cp1x, cp1y, cp2x, cp2y, endX, endY, t);
      distances.push(Math.hypot(pt.x - CX, pt.y - CY));
    }
    p0x = endX;
    p0y = endY;
    match = curvePattern.exec(path);
  }
  return distances;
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

  describe('getShapeInnerRadiusRatio', () => {
    it('returns cos(PI/n) for regular polygons', () => {
      expect(getShapeInnerRadiusRatio('diamond')).toBeCloseTo(Math.cos(Math.PI / 4), 10);
      expect(getShapeInnerRadiusRatio('pentagon')).toBeCloseTo(Math.cos(Math.PI / 5), 10);
      expect(getShapeInnerRadiusRatio('hexagon')).toBeCloseTo(Math.cos(Math.PI / 6), 10);
      expect(getShapeInnerRadiusRatio('octagon')).toBeCloseTo(Math.cos(Math.PI / 8), 10);
    });

    it('returns SQRT1_2 for square and rounded square', () => {
      expect(getShapeInnerRadiusRatio('square')).toBe(Math.SQRT1_2);
      expect(getShapeInnerRadiusRatio('roundedSquare')).toBe(Math.SQRT1_2);
    });

    it('returns 1 for circle', () => {
      expect(getShapeInnerRadiusRatio('circle')).toBe(1);
    });
  });

  describe('blob', () => {
    const baseOptions = { seed: 'person', ...defaultBlobOptions() };

    it('is deterministic for the same seed and options', () => {
      expect(getShapePath('blob', baseOptions)).toBe(getShapePath('blob', baseOptions));
    });

    it('varies with different seeds', () => {
      const pathA = getShapePath('blob', { ...baseOptions, seed: 'organization' });
      const pathB = getShapePath('blob', { ...baseOptions, seed: 'person' });
      expect(pathA).not.toBe(pathB);
    });

    it('changes outline when blobSeed changes', () => {
      const pathA = getShapePath('blob', { ...baseOptions, blobSeed: 0 });
      const pathB = getShapePath('blob', { ...baseOptions, blobSeed: 42 });
      expect(pathA).not.toBe(pathB);
    });

    it('draws a circle when irregularity and ripples are both zero', () => {
      const path = getShapePath('blob', {
        seed: 'any',
        blobIrregularity: 0,
        blobRipples: 0,
      });
      expect(path).toBe(getShapePath('circle'));
      expect(getShapePath('blob', { seed: 'any', blobIrregularity: 0, blobRipples: 0 })).toBe(
        getShapePath('blob', { seed: 'other', blobIrregularity: 0, blobRipples: 0 })
      );
      expect(getShapeInnerRadiusRatio('blob', { blobIrregularity: 0, blobRipples: 0 })).toBe(1);
    });

    it('differs from a circle when irregularity is zero but ripples are positive', () => {
      const circle = getShapePath('circle');
      const rippled = getShapePath('blob', {
        seed: 'ripple-only',
        blobIrregularity: 0,
        blobRipples: 0.5,
        blobLobes: 6,
      });
      expect(rippled).not.toBe(circle);
    });

    it('increases radial spread with higher irregularity', () => {
      const shared = { seed: 'spread-test', blobLobes: 8, blobRipples: 0, blobAngleJitter: 0 };
      const low = getShapePath('blob', { ...shared, blobIrregularity: 0.2 });
      const high = getShapePath('blob', { ...shared, blobIrregularity: 1 });
      expect(radialSpread(high)).toBeGreaterThan(radialSpread(low));
    });

    it('changes the path when angle jitter increases', () => {
      const shared = {
        seed: 'jitter-test',
        blobLobes: 7,
        blobIrregularity: 0.5,
        blobRipples: 0,
      };
      const noJitter = getShapePath('blob', { ...shared, blobAngleJitter: 0 });
      const withJitter = getShapePath('blob', { ...shared, blobAngleJitter: 1 });
      expect(withJitter).not.toBe(noJitter);
    });

    it('collapses curve handles when smoothness is zero', () => {
      const path = getShapePath('blob', {
        seed: 'smooth-test',
        blobLobes: 6,
        blobIrregularity: 0.5,
        blobRipples: 0,
        blobAngleJitter: 0,
        blobSmoothness: 0,
      });
      const smoothPath = getShapePath('blob', {
        seed: 'smooth-test',
        blobLobes: 6,
        blobIrregularity: 0.5,
        blobRipples: 0,
        blobAngleJitter: 0,
        blobSmoothness: 1,
      });
      expect(path).not.toBe(smoothPath);
      const moveMatch = path.match(/^M (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/);
      const curveMatch = path.match(
        /C (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/
      );
      expect(moveMatch).not.toBeNull();
      expect(curveMatch).not.toBeNull();
      if (moveMatch === null || curveMatch === null) {
        return;
      }
      expect(Number(curveMatch[1])).toBeCloseTo(Number(moveMatch[1]), 3);
      expect(Number(curveMatch[2])).toBeCloseTo(Number(moveMatch[2]), 3);
      expect(Number(curveMatch[3])).toBeCloseTo(Number(curveMatch[5]), 3);
      expect(Number(curveMatch[4])).toBeCloseTo(Number(curveMatch[6]), 3);
    });

    it('adds one curve segment per ripple point (2N segments when ripples > 0)', () => {
      const lobes = 7;
      const withoutRipples = getShapePath('blob', {
        seed: 'seg',
        blobLobes: lobes,
        blobIrregularity: 0.5,
        blobRipples: 0,
      });
      const withRipples = getShapePath('blob', {
        seed: 'seg',
        blobLobes: lobes,
        blobIrregularity: 0.5,
        blobRipples: 0.4,
      });
      expect(countCurveSegments(withoutRipples)).toBe(lobes);
      expect(countCurveSegments(withRipples)).toBe(lobes * 2);
    });

    it('keeps all coordinates within the 0 0 100 100 view box for extreme options', () => {
      const extremes = [
        {
          seed: 'ext-a',
          blobLobes: 3,
          blobIrregularity: 1,
          blobAngleJitter: 1,
          blobRipples: 1,
          blobSmoothness: 1.5,
          blobSeed: 99,
        },
        {
          seed: 'ext-b',
          blobLobes: 16,
          blobIrregularity: 1,
          blobAngleJitter: 1,
          blobRipples: 1,
          blobSmoothness: 1.5,
          blobSeed: -12,
        },
      ];
      for (const options of extremes) {
        const numbers = parsePathNumbers(getShapePath('blob', options));
        for (const n of numbers) {
          expect(n).toBeGreaterThanOrEqual(0);
          expect(n).toBeLessThanOrEqual(100);
        }
      }
    });

    it('clamps lobe count to 3 through 16', () => {
      const shared = { seed: 'x', blobIrregularity: 0.5, blobRipples: 0 };
      const atMin = getShapePath('blob', { ...shared, blobLobes: 3 });
      const belowMin = getShapePath('blob', { ...shared, blobLobes: 1 });
      const atMax = getShapePath('blob', { ...shared, blobLobes: 16 });
      const aboveMax = getShapePath('blob', { ...shared, blobLobes: 99 });
      expect(belowMin).toBe(atMin);
      expect(aboveMax).toBe(atMax);
      expect(countCurveSegments(atMin)).toBe(3);
      expect(countCurveSegments(atMax)).toBe(16);
    });

    const blobBoundsCases = [
      {
        seed: 'bounds-a',
        blobLobes: 7,
        blobIrregularity: 1,
        blobAngleJitter: 1,
        blobRipples: 1,
        blobSmoothness: 1.5,
        blobSeed: 0,
      },
      {
        seed: 'bounds-b',
        blobLobes: 12,
        blobIrregularity: 0.3,
        blobAngleJitter: 0.5,
        blobRipples: 0.2,
        blobSmoothness: 1,
        blobSeed: 7,
      },
    ];

    it.each(blobBoundsCases)(
      'stays in bounds and reports a sensible inner radius for $seed',
      (options) => {
        const path = getShapePath('blob', options);
        const numbers = parsePathNumbers(path);
        for (const n of numbers) {
          expect(n).toBeGreaterThanOrEqual(0);
          expect(n).toBeLessThanOrEqual(100);
        }
        const innerRatio = getShapeInnerRadiusRatio('blob', options);
        expect(innerRatio).toBeGreaterThan(0);
        expect(innerRatio).toBeLessThanOrEqual(1);
      }
    );

    it('yields a smaller inner radius for higher irregularity', () => {
      const shared = { seed: 'inner', blobLobes: 8, blobRipples: 0, blobAngleJitter: 0 };
      const low = getShapeInnerRadiusRatio('blob', { ...shared, blobIrregularity: 0.2 });
      const high = getShapeInnerRadiusRatio('blob', { ...shared, blobIrregularity: 1 });
      expect(high).toBeLessThan(low);
    });

    it.each(blobBoundsCases)(
      'keeps sampled outline points outside the inscribed circle for $seed',
      (options) => {
        const path = getShapePath('blob', options);
        const innerRatio = getShapeInnerRadiusRatio('blob', options);
        const minAllowed = innerRatio * R - 0.01;
        const outlineDistances = sampleBlobOutlineDistances(path, 16);
        for (const d of outlineDistances) {
          expect(d).toBeGreaterThanOrEqual(minAllowed);
        }
      }
    );
  });
});
