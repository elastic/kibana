/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const APPLIED_WRITE_STORES = [
  'wiki',
  'semantic_memory',
  'decision_tree',
  'decision_tree_learning',
] as const;

export type AppliedWriteStore = (typeof APPLIED_WRITE_STORES)[number];
