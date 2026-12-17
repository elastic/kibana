/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Removes the `managed` and `managed_by` markers from a template `_meta`.
 * Returns `undefined` when no other keys remain.
 */
export const stripManagedMeta = (
  meta?: Record<string, unknown>
): Record<string, unknown> | undefined => {
  const { managed: _managed, managed_by: _managedBy, ...remainingMeta } = meta ?? {};

  return Object.keys(remainingMeta).length > 0 ? remainingMeta : undefined;
};
