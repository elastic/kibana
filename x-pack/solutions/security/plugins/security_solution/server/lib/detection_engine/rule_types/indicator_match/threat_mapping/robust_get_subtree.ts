/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isPlainObject } from 'lodash';

type Document = Record<string, unknown>;

/**
 * Merges `incoming` into `existing`. Plain objects merge key by key; anything else
 * (leaf, array) is replaced by `incoming`. Never mutates either input.
 */
const mergeValues = (existing: unknown, incoming: unknown): unknown => {
  if (isPlainObject(existing) && isPlainObject(incoming)) {
    const merged: Document = { ...(existing as Document) };
    Object.entries(incoming as Document).forEach(([key, value]) => {
      merged[key] = mergeValues(merged[key], value);
    });
    return merged;
  }
  return incoming;
};

/**
 * Sets `value` at `pathParts` inside `target`, creating intermediate objects and merging
 * with whatever is already there. `target` is always a fresh object owned by this module.
 */
const setAtPath = (target: Document, pathParts: string[], value: unknown): void => {
  const [head, ...rest] = pathParts;
  if (rest.length === 0) {
    target[head] = mergeValues(target[head], value);
    return;
  }
  const existing = target[head];
  const child: Document = isPlainObject(existing) ? { ...(existing as Document) } : {};
  target[head] = child;
  setAtPath(child, rest, value);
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
  const expanded: Document = {};
  Object.entries(value as Document).forEach(([key, child]) => {
    setAtPath(expanded, key.split('.'), expandDottedKeys(child));
  });
  return expanded;
};

/**
 * Reads the subtree rooted at `path` from a document whose keys may use nested notation
 * (`{ threat: { indicator: { type } } }`), dotted notation (`{ 'threat.indicator.type': ... }`,
 * which is what `_source` looks like on a `logsdb_columnar` index), or any mix of the two.
 *
 * Every key that contributes to the subtree is merged into a single value and the result is
 * returned in nested notation, so callers see the same shape regardless of how the index
 * stored the document. `robustGet` is not enough here: it returns the first match it finds,
 * while a columnar document spreads one object over many sibling keys.
 *
 * Returns `undefined` when nothing in the document lives under `path`.
 */
export const robustGetSubtree = ({
  path,
  document,
}: {
  path: string;
  document: Document;
}): unknown => {
  let result: unknown;
  const contribute = (value: unknown) => {
    result = mergeValues(result, expandDottedKeys(value));
  };

  Object.entries(document).forEach(([key, value]) => {
    if (key === path) {
      // exact match: nested notation, or a dotted key holding the whole subtree
      // (this is what a `nested`-mapped field looks like on a columnar index)
      contribute(value);
    } else if (key.startsWith(`${path}.`)) {
      // dotted leaf below the path: `threat.indicator.file.hash.md5`
      const wrapper: Document = {};
      setAtPath(wrapper, key.slice(path.length + 1).split('.'), expandDottedKeys(value));
      contribute(wrapper);
    } else if (path.startsWith(`${key}.`) && isPlainObject(value)) {
      // object on the way to the path: `{ threat: { 'indicator.type': ... } }`
      const nested = robustGetSubtree({
        path: path.slice(key.length + 1),
        document: value as Document,
      });
      if (nested !== undefined) {
        contribute(nested);
      }
    }
  });

  return result;
};
