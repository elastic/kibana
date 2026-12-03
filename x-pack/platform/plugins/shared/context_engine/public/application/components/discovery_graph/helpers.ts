/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LevelId } from './graph/levels';

export const getNodeId = (level: LevelId, key: string): string => `${level}:${key}`;

/** Cuts `label` to `maxChars` characters, ending with an ellipsis when it was cut. */
export const truncateLabel = (label: string, maxChars: number): string => {
  if (maxChars < 1) {
    return '';
  }
  if (label.length <= maxChars) {
    return label;
  }
  if (maxChars === 1) {
    return '…';
  }
  return `${label.slice(0, maxChars - 1)}…`;
};
