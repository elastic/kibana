/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isPlainObject } from 'lodash';

type Document = Record<string, unknown>;

/** A value together with the path segments that lead to it, relative to the subtree root. */
type Leaf = [segments: string[], value: unknown];

/**
 * Own-property access only: keys come from Elasticsearch field names, and a field called
 * `__proto__` must be read and written as data, not as the object's prototype.
 */
const getOwn = (target: Document, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined;

const setOwn = (target: Document, key: string, value: unknown): void => {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
};

/**
 * Flattens `value` into leaves below `prefix`. Plain objects are walked and their keys split on
 * dots, so nested and dotted notation produce the same leaves. Scalars and arrays are leaves
 * (dotted keys inside array elements are expanded in place, since an array is kept whole).
 */
const collectLeaves = (prefix: string[], value: unknown, leaves: Leaf[]): void => {
  if (!isPlainObject(value)) {
    leaves.push([prefix, Array.isArray(value) ? value.map(expandDottedKeys) : value]);
    return;
  }
  const entries = Object.entries(value as Document);
  if (entries.length === 0 && prefix.length > 0) {
    leaves.push([prefix, {}]);
    return;
  }
  entries.forEach(([key, child]) => collectLeaves([...prefix, ...key.split('.')], child, leaves));
};

/**
 * Builds one nested object from the leaves in a single pass over them.
 *
 * Shorter paths are placed first (stable sort, so ties keep their input order). That makes the
 * result independent of the order the keys were read in when a value and a longer path share a
 * prefix, which Elasticsearch allows with `subobjects: false` (`latency: 10` next to
 * `latency.max: 20`): the value keeps the plain key and the longer path stays dotted beside it
 * (`{ latency: 10, 'latency.max': 20 }`), so neither is lost. Two leaves at the same path keep
 * the later one.
 */
const buildTree = (leaves: Leaf[]): Document => {
  const root: Document = {};
  [...leaves]
    .sort((a, b) => a[0].length - b[0].length)
    .forEach(([segments, value]) => {
      let cursor = root;
      for (let depth = 0; depth < segments.length - 1; depth++) {
        const existing = getOwn(cursor, segments[depth]);
        if (existing === undefined) {
          const child: Document = {};
          setOwn(cursor, segments[depth], child);
          cursor = child;
        } else if (isPlainObject(existing)) {
          cursor = existing as Document;
        } else {
          setOwn(cursor, segments.slice(depth).join('.'), value);
          return;
        }
      }
      setOwn(cursor, segments[segments.length - 1], value);
    });
  return root;
};

/**
 * Expands dotted keys into nested objects, recursively, without mutating the input:
 * `{ 'a.b': 1, c: { 'd.e': 2 }, f: [{ 'g.h': 3 }] }` -> `{ a: { b: 1 }, c: { d: { e: 2 } }, f: [{ g: { h: 3 } }] }`
 */
export const expandDottedKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(expandDottedKeys);
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const leaves: Leaf[] = [];
  collectLeaves([], value, leaves);
  return buildTree(leaves);
};

/**
 * Walks `document` and collects everything that lives under `path` into `leaves`.
 * Returns the last non-object value found at `path` itself, if any.
 */
const gather = (
  path: string,
  document: Document,
  leaves: Leaf[],
  state: { found: boolean; whole: unknown }
): void => {
  const contribute = (prefix: string[], value: unknown) => {
    state.found = true;
    if (prefix.length === 0 && !isPlainObject(value)) {
      state.whole = expandDottedKeys(value);
      return;
    }
    collectLeaves(prefix, value, leaves);
  };

  Object.entries(document).forEach(([key, value]) => {
    if (key === path) {
      // exact match: nested notation, or a dotted key holding the whole subtree
      // (this is what a `nested`-mapped field looks like on a columnar index)
      contribute([], value);
    } else if (key.startsWith(`${path}.`)) {
      // dotted leaf below the path: `threat.indicator.file.hash.md5`
      contribute(key.slice(path.length + 1).split('.'), value);
    } else if (path.startsWith(`${key}.`) && isPlainObject(value)) {
      // object on the way to the path: `{ threat: { 'indicator.type': ... } }`
      gather(path.slice(key.length + 1), value as Document, leaves, state);
    }
  });
};

/**
 * Reads the subtree rooted at `path` from a document whose keys may use nested notation
 * (`{ threat: { indicator: { type } } }`), dotted notation (`{ 'threat.indicator.type': ... }`,
 * which is what `_source` looks like on a `logsdb_columnar` index), or any mix of the two.
 *
 * Every key that contributes to the subtree is collected as a leaf and the leaves are assembled
 * into one nested object in a single pass, so callers see the same shape regardless of how the
 * index stored the document and the cost stays linear in the number of leaves. `robustGet` is
 * not enough here: it returns the first match it finds, while a columnar document spreads one
 * object over many sibling keys.
 *
 * When the path itself holds a non-object (a scalar, or an array of objects for a `nested`
 * mapping), that value is returned as-is. Returns `undefined` when nothing in the document
 * lives under `path`.
 */
export const robustGetSubtree = ({
  path,
  document,
}: {
  path: string;
  document: Document;
}): unknown => {
  const leaves: Leaf[] = [];
  const state: { found: boolean; whole: unknown } = { found: false, whole: undefined };
  gather(path, document, leaves, state);
  if (state.whole !== undefined) {
    return state.whole;
  }
  return state.found ? buildTree(leaves) : undefined;
};
