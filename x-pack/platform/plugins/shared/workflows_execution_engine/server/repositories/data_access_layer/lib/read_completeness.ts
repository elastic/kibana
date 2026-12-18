/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const searchCompleted = (response: {
  timed_out?: boolean;
  _shards?: { failed: number };
}): boolean => response.timed_out !== true && (response._shards?.failed ?? 0) === 0;

/** A missing optional legacy index is absence. Any other non-`found: false` read is not. */
export const blocksConfirmedMiss = (
  doc: { _id?: string; _index?: string; found?: boolean; error?: { type?: string } },
  legacyIndexes: ReadonlySet<string>
): boolean => {
  if (!doc._id) {
    return false;
  }
  if (
    doc.error?.type === 'index_not_found_exception' &&
    doc._index !== undefined &&
    legacyIndexes.has(doc._index)
  ) {
    return false;
  }
  return !('found' in doc) || doc.found !== false;
};

/** Thrown instead of reporting ids as missing when Elasticsearch could not confirm they are. */
export const incompleteReadError = (ids: string[]): Error =>
  new Error(`Incomplete Elasticsearch read for executions [${ids.join(', ')}]`);
