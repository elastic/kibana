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
 * Turns a nested object into a flat one whose keys are the dotted paths to its leaves, so
 * `{ session: { ips: ['a'] } }` becomes `{ 'session.ips': ['a'] }`. Arrays and empty objects are
 * leaves. A value that is not a plain object is returned unchanged.
 */
export const flattenObjectKeys = (value: unknown): unknown => {
  if (!isPlainObject(value)) {
    return value;
  }
  const entries: Array<[string, unknown]> = [];
  const visit = (node: Record<string, unknown>, prefix: string): void => {
    for (const [key, child] of Object.entries(node)) {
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
