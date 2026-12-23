/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';

const SEPARATOR = '\u0000';

/** `JSON.stringify` reads NaN and Infinity as `null`; tag them so a change between them is seen. */
const tagNonFinite = (_key: string, value: unknown): unknown =>
  typeof value === 'number' && !Number.isFinite(value) ? { nonFinite: String(value) } : value;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Every value of a mapping, by the path to it. Lists and empty mappings are values themselves. */
const flatten = (value: unknown, path: string[], out: Map<string, string>): void => {
  if (isPlainObject(value) && Object.keys(value).length > 0) {
    Object.entries(value).forEach(([key, child]) => flatten(child, [...path, key], out));
    return;
  }
  out.set(path.join(SEPARATOR), JSON.stringify(value, tagNonFinite) ?? 'undefined');
};

const flattenYaml = (yaml: string): Map<string, string> => {
  const out = new Map<string, string>();
  flatten(parse(yaml), [], out);
  return out;
};

/**
 * How many fields differ between two YAML fragments: added, removed or changed. A count only, so
 * it is safe to report. `undefined` when either fragment cannot be read.
 */
export const countChangedFields = (before: string, after: string): number | undefined => {
  try {
    const was = flattenYaml(before);
    const now = flattenYaml(after);
    const paths = new Set([...was.keys(), ...now.keys()]);
    return Array.from(paths).filter((path) => was.get(path) !== now.get(path)).length;
  } catch {
    return undefined;
  }
};
