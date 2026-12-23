/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { GraphDataReferenceKind } from '../events/workflows/visual_editor/types';

const REFERENCE_ROOTS = [
  'steps',
  'inputs',
  'consts',
  'event',
  'execution',
  'workflow',
  'foreach',
  'variables',
] as const satisfies readonly GraphDataReferenceKind[];

/**
 * Buckets a data reference path (`steps.fetch.output.items[0]`) by its root, so only a name from a
 * fixed list is ever reported: the path holds step names and field names the user chose.
 */
export const bucketReferenceKind = (path: string): GraphDataReferenceKind => {
  const [root] = path.trim().split(/[.[]/);
  return REFERENCE_ROOTS.find((kind) => kind === root) ?? 'other';
};
