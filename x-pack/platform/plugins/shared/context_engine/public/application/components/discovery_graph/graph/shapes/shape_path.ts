/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hashToUnit } from '../../helpers';
import type { BlobSettings, NodeShapeId } from '../../settings/types';

const CX = 50;
const CY = 50;
const R = 50;

const BLOB_OUTLINE_SAMPLE_STEPS = 16;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

interface Point {
  x: number;
  y: number;
}

interface CubicSegment {
  cp1: Point;
  cp2: Point;
  end: Point;
}

interface BlobCurves {
  start: Point;
  segments: CubicSegment[];
}

const polar = (angleDeg: number, radius: number): string => {
  const rad = (angleDeg * Math.PI) / 180;
  const x = CX + radius * Math.cos(rad);
  const y = CY + radius * Math.sin(rad);
  return `${x.toFixed(3)} ${y.toFixed(3)}`;
};

const polarPoint = (angleDeg: number, radius: number): Point => {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: CX + radius * Math.cos(rad), y: CY + radius * Math.sin(rad) };
};

const distanceFromCenter = (p: Point): number => Math.hypot(p.x - CX, p.y - CY);

const scalePointAroundCenter = (p: Point, factor: number): Point => ({
  x: CX + (p.x - CX) * factor,
  y: CY + (p.y - CY) * factor,
});

const regularPolygonPath = (sides: number): string => {
  const start = -90;
  const step = 360 / sides;
  const first = polar(start, R);
  const segments = Array.from({ length: sides - 1 }, (_, i) => {
    const point = polar(start + step * (i + 1), R);
    return `L ${point}`;
  });
  return `M ${first} ${segments.join(' ')} Z`;
};

const inscribedSquarePath = (cornerRadius: number): string => {
  const half = R / Math.SQRT2;
  const x0 = CX - half;
  const y0 = CY - half;
  const size = 2 * half;
  const cr = Math.min(cornerRadius, half - 0.5);

  if (cr <= 0) {
    return `M ${x0} ${y0} H ${x0 + size} V ${y0 + size} H ${x0} Z`;
  }

  return [
    `M ${x0 + cr} ${y0}`,
    `H ${x0 + size - cr}`,
    `A ${cr} ${cr} 0 0 1 ${x0 + size} ${y0 + cr}`,
    `V ${y0 + size - cr}`,
    `A ${cr} ${cr} 0 0 1 ${x0 + size - cr} ${y0 + size}`,
    `H ${x0 + cr}`,
    `A ${cr} ${cr} 0 0 1 ${x0} ${y0 + size - cr}`,
    `V ${y0 + cr}`,
    `A ${cr} ${cr} 0 0 1 ${x0 + cr} ${y0}`,
    'Z',
  ].join(' ');
};

const STATIC_SHAPE_PATHS: Record<Exclude<NodeShapeId, 'blob'>, string> = {
  circle: `M ${CX} ${CY - R} A ${R} ${R} 0 0 1 ${CX} ${CY + R} A ${R} ${R} 0 0 1 ${CX} ${CY - R} Z`,
  square: inscribedSquarePath(0),
  roundedSquare: inscribedSquarePath(10),
  diamond: regularPolygonPath(4),
  pentagon: regularPolygonPath(5),
  hexagon: regularPolygonPath(6),
  octagon: regularPolygonPath(8),
};

export type ShapePathOptions = { seed?: string } & Partial<BlobSettings>;

/** Blob options for a node; `seed` must be the node key so layout and rendering agree. */
export const getBlobShapeOptions = (
  {
    blobLobes,
    blobIrregularity,
    blobAngleJitter,
    blobRipples,
    blobSmoothness,
    blobSeed,
  }: BlobSettings,
  seed: string
): ShapePathOptions => ({
  seed,
  blobLobes,
  blobIrregularity,
  blobAngleJitter,
  blobRipples,
  blobSmoothness,
  blobSeed,
});

interface PolarControlPoint {
  angle: number;
  radius: number;
}

const formatBlobPath = (start: Point, segments: CubicSegment[]): string => {
  const curves = segments.map(
    (seg) =>
      `C ${seg.cp1.x.toFixed(3)} ${seg.cp1.y.toFixed(3)} ${seg.cp2.x.toFixed(3)} ${seg.cp2.y.toFixed(
        3
      )} ${seg.end.x.toFixed(3)} ${seg.end.y.toFixed(3)}`
  );
  return `M ${start.x.toFixed(3)} ${start.y.toFixed(3)} ${curves.join(' ')} Z`;
};

const collectBlobPoints = (start: Point, segments: CubicSegment[]): Point[] => {
  const points = [start];
  for (const seg of segments) {
    points.push(seg.cp1, seg.cp2, seg.end);
  }
  return points;
};

const scaleBlobCurvesIntoCircle = (start: Point, segments: CubicSegment[]): BlobCurves => {
  const allPoints = collectBlobPoints(start, segments);
  let maxDist = 0;
  for (const p of allPoints) {
    maxDist = Math.max(maxDist, distanceFromCenter(p));
  }
  if (maxDist <= R) {
    return { start, segments };
  }
  const factor = R / maxDist;
  const scale = (p: Point): Point => scalePointAroundCenter(p, factor);
  return {
    start: scale(start),
    segments: segments.map((seg) => ({
      cp1: scale(seg.cp1),
      cp2: scale(seg.cp2),
      end: scale(seg.end),
    })),
  };
};

const buildBlobCurves = ({
  seed = 'blob',
  blobLobes = 7,
  blobIrregularity = 0.6,
  blobAngleJitter = 0.5,
  blobRipples = 0.3,
  blobSmoothness = 1,
  blobSeed = 0,
}: ShapePathOptions): BlobCurves | null => {
  const lobeCount = clamp(Math.round(blobLobes), 3, 16);
  const irregularity = clamp(blobIrregularity, 0, 1);
  const angleJitter = clamp(blobAngleJitter, 0, 1);
  const ripples = clamp(blobRipples, 0, 1);
  const smoothness = clamp(blobSmoothness, 0, 1.5);
  const roundedBlobSeed = Math.round(blobSeed);

  if (irregularity === 0 && ripples === 0) {
    return null;
  }

  const step = 360 / lobeCount;
  const unitHash = (tag: string, index: number): number =>
    hashToUnit(`${seed}:${roundedBlobSeed}:${tag}:${index}`);

  const basePoints: PolarControlPoint[] = Array.from({ length: lobeCount }, (_, i) => {
    const angle = -90 + i * step + (unitHash('angle', i) - 0.5) * 0.9 * step * angleJitter;
    const radius = R * (1 - 0.6 * irregularity * unitHash('radius', i));
    return { angle, radius };
  });

  let outlinePoints: PolarControlPoint[];
  if (ripples > 0) {
    outlinePoints = [];
    for (let i = 0; i < lobeCount; i += 1) {
      const current = basePoints[i];
      const next = basePoints[(i + 1) % lobeCount];
      outlinePoints.push(current);

      const nextAngle = i === lobeCount - 1 ? next.angle + 360 : next.angle;
      const midAngle = (current.angle + nextAngle) / 2;
      const avgRadius = (current.radius + next.radius) / 2;
      const rippleFactor = 1 + (unitHash('ripple', i) * 2 - 1) * ripples * 0.25;
      const rippleRadius = Math.min(R, avgRadius * rippleFactor);
      outlinePoints.push({ angle: midAngle, radius: rippleRadius });
    }
  } else {
    outlinePoints = basePoints;
  }

  const points = outlinePoints.map((p) => polarPoint(p.angle, p.radius));
  const n = points.length;
  const start = points[0];
  const segments = Array.from({ length: n }, (_, i) => {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    return {
      cp1: {
        x: p1.x + ((p2.x - p0.x) * smoothness) / 6,
        y: p1.y + ((p2.y - p0.y) * smoothness) / 6,
      },
      cp2: {
        x: p2.x - ((p3.x - p1.x) * smoothness) / 6,
        y: p2.y - ((p3.y - p1.y) * smoothness) / 6,
      },
      end: { x: p2.x, y: p2.y },
    };
  });

  return scaleBlobCurvesIntoCircle(start, segments);
};

const blobPath = (options: ShapePathOptions): string => {
  const curves = buildBlobCurves(options);
  if (curves === null) {
    return STATIC_SHAPE_PATHS.circle;
  }
  return formatBlobPath(curves.start, curves.segments);
};

const cubicAt = (p0: Point, cp1: Point, cp2: Point, p3: Point, t: number): Point => {
  const u = 1 - t;
  const uu = u * u;
  const uuu = uu * u;
  const tt = t * t;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * cp1.x + 3 * u * tt * cp2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * cp1.y + 3 * u * tt * cp2.y + ttt * p3.y,
  };
};

const pointToSegmentDistance = (
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number => {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(px - ax, py - ay);
  }
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.hypot(px - projX, py - projY);
};

const blobInnerRadiusRatio = (options: ShapePathOptions): number => {
  const curves = buildBlobCurves(options);
  if (curves === null) {
    return 1;
  }

  const polyline: Point[] = [];
  let p0 = curves.start;
  for (const seg of curves.segments) {
    for (let step = 1; step <= BLOB_OUTLINE_SAMPLE_STEPS; step += 1) {
      polyline.push(cubicAt(p0, seg.cp1, seg.cp2, seg.end, step / BLOB_OUTLINE_SAMPLE_STEPS));
    }
    p0 = seg.end;
  }

  let minDist = R;
  for (let i = 0; i < polyline.length; i += 1) {
    const a = polyline[i];
    const b = polyline[(i + 1) % polyline.length];
    minDist = Math.min(minDist, pointToSegmentDistance(CX, CY, a.x, a.y, b.x, b.y));
  }
  return minDist / R;
};

export const getShapePath = (shape: NodeShapeId, options?: ShapePathOptions): string => {
  if (shape === 'blob') {
    return blobPath(options ?? {});
  }
  return STATIC_SHAPE_PATHS[shape];
};

const regularPolygonInnerRadiusRatio = (sides: number): number => Math.cos(Math.PI / sides);

/** Radius of the largest circle centered in the shape, as a fraction of the node radius. */
export const getShapeInnerRadiusRatio = (
  shape: NodeShapeId,
  options?: ShapePathOptions
): number => {
  switch (shape) {
    case 'circle':
      return 1;
    case 'square':
    case 'roundedSquare':
      return Math.SQRT1_2;
    case 'diamond':
      return regularPolygonInnerRadiusRatio(4);
    case 'pentagon':
      return regularPolygonInnerRadiusRatio(5);
    case 'hexagon':
      return regularPolygonInnerRadiusRatio(6);
    case 'octagon':
      return regularPolygonInnerRadiusRatio(8);
    case 'blob':
      return blobInnerRadiusRatio(options ?? {});
  }
};
