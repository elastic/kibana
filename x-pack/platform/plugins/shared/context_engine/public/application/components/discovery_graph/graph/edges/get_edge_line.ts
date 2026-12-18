/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LEVELS } from '../levels';
import type { DiscoveryNode, EdgeLine } from '../../types';

const getBoundaryDistance = (node: DiscoveryNode, ux: number, uy: number): number => {
  const { shape } = LEVELS[node.level];

  if (shape === 'dot') {
    return node.level === 'ki' ? (node.dotR ?? 0) : 0;
  }

  if (shape === 'circle') {
    return node.r;
  }

  const axisSum = Math.abs(ux) + Math.abs(uy);
  return axisSum === 0 ? node.r : node.r / axisSum;
};

export const getEdgeLine = (source: DiscoveryNode, target: DiscoveryNode): EdgeLine | undefined => {
  const dx = target.cx - source.cx;
  const dy = target.cy - source.cy;
  const distance = Math.hypot(dx, dy);

  if (distance === 0) {
    return undefined;
  }

  const ux = dx / distance;
  const uy = dy / distance;

  const sourceInset = getBoundaryDistance(source, ux, uy);
  const targetInset = getBoundaryDistance(target, -ux, -uy);

  if (distance <= sourceInset + targetInset) {
    return undefined;
  }

  return {
    x1: source.cx + ux * sourceInset,
    y1: source.cy + uy * sourceInset,
    x2: target.cx - ux * targetInset,
    y2: target.cy - uy * targetInset,
  };
};
