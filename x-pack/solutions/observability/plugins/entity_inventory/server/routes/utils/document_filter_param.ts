/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { z, lazySchema } from '@kbn/zod/v4';

// Bounds on the size of a request, not design limits.
const MAX_DOCUMENT_FILTER_SIZE = 64 * 1024;
const MAX_DOCUMENT_FILTER_DEPTH = 32;

const getDepth = (root: unknown): number => {
  let deepest = 0;
  const pending: Array<{ node: unknown; depth: number }> = [{ node: root, depth: 1 }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (typeof next.node === 'object' && next.node !== null) {
      deepest = Math.max(deepest, next.depth);
      if (deepest > MAX_DOCUMENT_FILTER_DEPTH) {
        return deepest;
      }
      for (const child of Object.values(next.node)) {
        pending.push({ node: child, depth: next.depth + 1 });
      }
    }
  }
  return deepest;
};

export const documentFilterParam = lazySchema(
  () =>
    z
      .record(z.string(), z.unknown())
      .refine((clause) => Object.keys(clause).length === 1, {
        message: 'a document filter must be one query clause',
      })
      .refine((clause) => getDepth(clause) <= MAX_DOCUMENT_FILTER_DEPTH, {
        message: `a document filter must not be nested deeper than ${MAX_DOCUMENT_FILTER_DEPTH} levels`,
      })
      .refine((clause) => JSON.stringify(clause).length <= MAX_DOCUMENT_FILTER_SIZE, {
        message: `a document filter must not be larger than ${MAX_DOCUMENT_FILTER_SIZE} characters`,
      })
      .optional() as unknown as z.ZodOptional<z.ZodType<estypes.QueryDslQueryContainer>>
);
