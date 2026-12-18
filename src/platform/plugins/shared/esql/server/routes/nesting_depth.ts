/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
// ANTLR ALL(*) adaptive-prediction cost grows super-linearly with parenthesis nesting depth.
// Reject deep queries before touching the parser to prevent event-loop stalls (DoS via a single
// small request from a low-privileged account).
export const MAX_NESTING_DEPTH = 50;

export const getMaxNestingDepth = (query: string): number => {
  let max = 0;
  let depth = 0;
  for (const ch of query) {
    if (ch === '(' || ch === '[') {
      depth++;
      if (depth > max) max = depth;
    } else if (ch === ')' || ch === ']') {
      depth--;
    }
  }
  return max;
};
