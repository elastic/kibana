/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Turns a nested object into a flat one keyed by the dotted paths to its leaves (`{ a: { b: 1 } }` → `{ 'a.b': 1 }`).
 */
export const flattenObjectKeys = (
  value: unknown,
  chargeMemory: (size: number) => void
): unknown => {
  if (!isPlainObject(value)) {
    return value;
  }
  const entries: Array<[string, unknown]> = [];
  const visit = (node: Record<string, unknown>, prefix: string): void => {
    for (const [key, child] of Object.entries(node)) {
      // Every leaf key repeats its whole path, so the output can be far larger than the input:
      // charge each path before building it, so an oversized result fails fast.
      chargeMemory(prefix ? prefix.length + 1 + key.length : key.length);
      const path = prefix ? `${prefix}.${key}` : key;
      if (isPlainObject(child) && Object.keys(child).length > 0) {
        visit(child, path);
      } else {
        entries.push([path, child]);
      }
    }
  };
  visit(value, '');
  return Object.fromEntries(entries);
};
