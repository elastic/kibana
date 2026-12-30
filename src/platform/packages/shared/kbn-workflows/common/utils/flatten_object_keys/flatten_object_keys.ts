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
  const result: Record<string, unknown> = {};
  // The objects on the current path, so a cyclic reference is kept as a leaf instead of followed.
  const ancestors: object[] = [value];
  // Returns how many entries it wrote, so an empty child is detected without allocating Object.keys().
  // `prefix` is undefined at the root, so an empty key stays part of the dotted name.
  const visit = (node: Record<string, unknown>, prefix: string | undefined): number => {
    const keys = Object.keys(node);
    let written = 0;
    for (const key of keys) {
      const child = node[key];
      const path = prefix === undefined ? key : `${prefix}.${key}`;
      // Every key repeats its whole path, so the output can be far larger than the input.
      chargeMemory(path.length);
      let count = 0;
      if (isPlainObject(child) && !ancestors.includes(child)) {
        ancestors.push(child);
        count = visit(child, path);
        ancestors.pop();
      }
      if (count === 0) {
        if (path === '__proto__') {
          // Assigning to `__proto__` would replace the prototype instead of adding a key.
          Object.defineProperty(result, path, {
            value: child,
            enumerable: true,
            writable: true,
            configurable: true,
          });
        } else {
          result[path] = child;
        }
        count = 1;
      }
      written += count;
    }
    return written;
  };
  visit(value, undefined);
  return result;
};
