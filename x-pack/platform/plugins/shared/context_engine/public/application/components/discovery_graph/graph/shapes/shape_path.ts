/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hashToUnit } from '../../helpers';
import type { NodeShapeId } from '../../settings/types';

const CX = 50;
const CY = 50;
const R = 50;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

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

export interface ShapePathOptions {
  seed?: string;
  blobLobes?: number;
  blobIrregularity?: number;
}

const blobPath = ({
  seed = 'blob',
  blobLobes = 6,
  blobIrregularity = 0.4,
}: ShapePathOptions): string => {
  const lobeCount = clamp(Math.round(blobLobes), 3, 12);
  const irregularity = clamp(blobIrregularity, 0, 1);

  if (irregularity === 0) {
    return STATIC_SHAPE_PATHS.circle;
  }

  const angleStep = 360 / lobeCount;

  const points = Array.from({ length: lobeCount }, (_, i) => {
    const angle = -90 + i * angleStep;
    const radiusScale = 1 - 0.5 * irregularity * hashToUnit(`${seed}:${i}`);
    return polarPoint(angle, R * radiusScale);
  });

  const n = points.length;
  const first = points[0];
  const curves = Array.from({ length: n }, (_, i) => {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    return `C ${cp1x.toFixed(3)} ${cp1y.toFixed(3)} ${cp2x.toFixed(3)} ${cp2y.toFixed(
      3
    )} ${p2.x.toFixed(3)} ${p2.y.toFixed(3)}`;
  });

  return `M ${first.x.toFixed(3)} ${first.y.toFixed(3)} ${curves.join(' ')} Z`;
};

export const getShapePath = (shape: NodeShapeId, options?: ShapePathOptions): string => {
  if (shape === 'blob') {
    return blobPath(options ?? {});
  }
  return STATIC_SHAPE_PATHS[shape];
};
