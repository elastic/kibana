/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';

export const MAX_REPORTED_KEYS = 1000;

// Keyed by document id because reopening a document or refetching it after an alert action
// returns a new hit object. The oldest key is dropped past the cap to bound memory in long sessions.
const reportedKeys = new Set<string>();

/**
 * Calls report the first time the key is seen for the document.
 */
export const reportOncePerDocument = (
  hit: DataTableRecord,
  key: string,
  report: () => void
): void => {
  const documentKey = `${hit.id}|${key}`;
  if (reportedKeys.has(documentKey)) {
    return;
  }
  reportedKeys.add(documentKey);
  if (reportedKeys.size > MAX_REPORTED_KEYS) {
    const [oldestKey] = reportedKeys;
    reportedKeys.delete(oldestKey);
  }
  report();
};
