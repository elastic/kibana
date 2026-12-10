/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import murmurhash from 'murmurhash';
import type { LevelId } from './graph/levels';
import type { DiscoveryNode } from './types';

export const getNodeId = (level: LevelId, key: string): string => `${level}:${key}`;

const UINT32_RANGE = 2 ** 32;

/** Deterministic pseudo-random number in [0, 1) derived from a string. */
export const hashToUnit = (text: string): number => murmurhash.v3(text) / UINT32_RANGE;

/** Top-left corner of the circle's bounding box. */
export const getBoundingBoxOrigin = ({
  cx,
  cy,
  r,
}: Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>): { x: number; y: number } => ({
  x: cx - r,
  y: cy - r,
});
