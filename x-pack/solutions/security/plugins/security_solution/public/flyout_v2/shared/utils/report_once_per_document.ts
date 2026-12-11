/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';

// Keyed by the document object, which the flyout keeps while it is open, so paging, filtering and
// switching tabs don't report again. The entry is dropped once the document is garbage collected.
const reportedKeysByDocument = new WeakMap<DataTableRecord, Set<string>>();

/**
 * Calls report the first time the key is seen for the document.
 */
export const reportOncePerDocument = (
  hit: DataTableRecord,
  key: string,
  report: () => void
): void => {
  const reportedKeys = reportedKeysByDocument.get(hit) ?? new Set<string>();
  if (reportedKeys.has(key)) {
    return;
  }
  reportedKeys.add(key);
  reportedKeysByDocument.set(hit, reportedKeys);
  report();
};
