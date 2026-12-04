/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LevelId } from './graph/levels';
import type { DiscoveryNode } from './types';

export const getNodeId = (level: LevelId, key: string): string => `${level}:${key}`;

/** Deterministic pseudo-random number in [0, 1) derived from a string. */
export const hashToUnit = (text: string): number => {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    hash = (hash * 31 + text.charCodeAt(i)) % 2147483647;
  }
  const scrambled = Math.sin(hash) * 10000;
  return scrambled - Math.floor(scrambled);
};

/** Top-left corner of the circle's bounding box. */
export const getBoundingBoxOrigin = ({
  cx,
  cy,
  r,
}: Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>): { x: number; y: number } => ({
  x: cx - r,
  y: cy - r,
});
