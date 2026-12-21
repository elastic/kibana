/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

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
  // The objects on the current path, so a cyclic reference is kept as a leaf instead of followed.
  const ancestors: object[] = [value];
  // `prefix` is undefined at the root, so an empty key stays part of the dotted name.
  const visit = (node: Record<string, unknown>, prefix: string | undefined): void => {
    for (const [key, child] of Object.entries(node)) {
      const path = prefix === undefined ? key : `${prefix}.${key}`;
      // Every leaf key repeats its whole path, so the output can be far larger than the input.
      chargeMemory(path.length);
      if (isPlainObject(child) && Object.keys(child).length > 0 && !ancestors.includes(child)) {
        ancestors.push(child);
        visit(child, path);
        ancestors.pop();
      } else {
        entries.push([path, child]);
      }
    }
  };
  visit(value, undefined);
  return Object.fromEntries(entries);
};
