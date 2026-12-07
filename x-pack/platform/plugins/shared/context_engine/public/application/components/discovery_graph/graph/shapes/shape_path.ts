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

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const PATH_COORD_MIN = -3;
const PATH_COORD_MAX = 103;

const clampPathCoord = (value: number): number => clamp(value, PATH_COORD_MIN, PATH_COORD_MAX);

const polar = (angleDeg: number, radius: number): string => {
  const rad = (angleDeg * Math.PI) / 180;
  const x = CX + radius * Math.cos(rad);
  const y = CY + radius * Math.sin(rad);
  return `${x.toFixed(3)} ${y.toFixed(3)}`;
};

const polarPoint = (angleDeg: number, radius: number): { x: number; y: number } => {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: CX + radius * Math.cos(rad), y: CY + radius * Math.sin(rad) };
};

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

const starPath = (): string => {
  const outerR = 50;
  const innerR = 22;
  const segments: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    const angle = -90 + i * 36;
    const radius = i % 2 === 0 ? outerR : innerR;
    const point = polar(angle, radius);
    segments.push(i === 0 ? `M ${point}` : `L ${point}`);
  }
  return `${segments.join(' ')} Z`;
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
  triangle: regularPolygonPath(3),
  pentagon: regularPolygonPath(5),
  hexagon: regularPolygonPath(6),
  octagon: regularPolygonPath(8),
  star: starPath(),
};

export type ShapePathOptions = { seed?: string } & Partial<BlobSettings>;

interface PolarControlPoint {
  angle: number;
  radius: number;
}

const blobPath = ({
  seed = 'blob',
  blobLobes = 7,
  blobIrregularity = 0.6,
  blobAngleJitter = 0.5,
  blobRipples = 0.3,
  blobSmoothness = 1,
  blobSeed = 0,
}: ShapePathOptions): string => {
  const lobeCount = clamp(Math.round(blobLobes), 3, 16);
  const irregularity = clamp(blobIrregularity, 0, 1);
  const angleJitter = clamp(blobAngleJitter, 0, 1);
  const ripples = clamp(blobRipples, 0, 1);
  const smoothness = clamp(blobSmoothness, 0, 1.5);
  const roundedBlobSeed = Math.round(blobSeed);

  if (irregularity === 0 && ripples === 0) {
    return STATIC_SHAPE_PATHS.circle;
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
  const first = points[0];
  const curves = Array.from({ length: n }, (_, i) => {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const cp1x = clampPathCoord(p1.x + ((p2.x - p0.x) * smoothness) / 6);
    const cp1y = clampPathCoord(p1.y + ((p2.y - p0.y) * smoothness) / 6);
    const cp2x = clampPathCoord(p2.x - ((p3.x - p1.x) * smoothness) / 6);
    const cp2y = clampPathCoord(p2.y - ((p3.y - p1.y) * smoothness) / 6);
    const endX = clampPathCoord(p2.x);
    const endY = clampPathCoord(p2.y);
    return `C ${cp1x.toFixed(3)} ${cp1y.toFixed(3)} ${cp2x.toFixed(3)} ${cp2y.toFixed(
      3
    )} ${endX.toFixed(3)} ${endY.toFixed(3)}`;
  });

  return `M ${first.x.toFixed(3)} ${first.y.toFixed(3)} ${curves.join(' ')} Z`;
};

export const getShapePath = (shape: NodeShapeId, options?: ShapePathOptions): string => {
  if (shape === 'blob') {
    return blobPath(options ?? {});
  }
  return STATIC_SHAPE_PATHS[shape];
};
