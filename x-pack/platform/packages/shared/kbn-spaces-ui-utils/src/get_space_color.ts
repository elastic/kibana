/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { VISUALIZATION_COLORS } from '@elastic/eui';

interface SpaceColorTarget {
  color?: string;
  name?: string;
}

const FALLBACK_CODE_POINT = 97;

/** Returns the configured color or a stable color derived from the space name. */
export const getSpaceColor = (space: SpaceColorTarget = {}): string => {
  const { color, name = '' } = space;

  if (color) {
    return color;
  }

  const firstCodePoint = name.codePointAt(0) || FALLBACK_CODE_POINT;

  return VISUALIZATION_COLORS[firstCodePoint % VISUALIZATION_COLORS.length];
};
