/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isRecord } from '../emulator/schema/schema_walk';
import { fail } from './not_portable';

const TEMPLATE = /^\{\{ [^}]+ \}\}$/;

const isTemplate = (value: unknown): value is string =>
  typeof value === 'string' && TEMPLATE.test(value);

/**
 * One boolean: true in one run, false in the other. Where the requests differ, the value must be
 * that boolean, passed as is.
 */
export const mergeBooleans = (
  whenTrue: unknown,
  whenFalse: unknown,
  booleanPath: string,
  where: string
): unknown => {
  if (JSON.stringify(whenTrue) === JSON.stringify(whenFalse)) {
    return whenTrue;
  }
  if (Array.isArray(whenTrue) && Array.isArray(whenFalse) && whenTrue.length === whenFalse.length) {
    return whenTrue.map((item, index) => mergeBooleans(item, whenFalse[index], booleanPath, where));
  }
  if (isRecord(whenTrue) && isRecord(whenFalse)) {
    const keys = new Set([...Object.keys(whenTrue), ...Object.keys(whenFalse)]);
    const merged: Record<string, unknown> = {};
    for (const key of keys) {
      if (!(key in whenTrue) || !(key in whenFalse)) {
        fail(
          `${where}: it sends "${key}" only when ${booleanPath} is ${key in whenTrue ? 'true' : 'false'}`,
          'conditional_value'
        );
      }
      merged[key] = mergeBooleans(whenTrue[key], whenFalse[key], booleanPath, `${where}.${key}`);
    }
    return merged;
  }
  const isBooleanPair =
    (whenTrue === true && whenFalse === false) || (whenTrue === 'true' && whenFalse === 'false');
  if (isBooleanPair) {
    return `{{ ${booleanPath} }}`;
  }
  return fail(
    `${where}: it sends a different value when ${booleanPath} changes`,
    'conditional_value'
  );
};

/** Lays the boolean templates found in each run over the request. */
export const overlay = (base: unknown, layer: unknown): unknown => {
  if (isTemplate(layer) && layer !== base) {
    return layer;
  }
  if (Array.isArray(base) && Array.isArray(layer)) {
    return base.map((item, index) => overlay(item, layer[index]));
  }
  if (isRecord(base) && isRecord(layer)) {
    return Object.fromEntries(
      Object.entries(base).map(([key, value]) => [key, overlay(value, layer[key])])
    );
  }
  return base;
};

/** Fields of the full run that the required-only run leaves out become optional templates. */
export const markOptional = (full: unknown, minimal: unknown, where: string): unknown => {
  if (!isRecord(full)) {
    return full;
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(full)) {
    if (!isRecord(minimal) || !(key in minimal) || minimal[key] === undefined) {
      if (!isTemplate(value)) {
        fail(
          `${where}.${key}: it sends this only when an optional input is set`,
          'conditional_value'
        );
      }
      out[key] = (value as string).replace(/ \}\}$/, '? }}');
      continue;
    }
    out[key] = isRecord(value) ? markOptional(value, minimal[key], `${where}.${key}`) : value;
  }
  return out;
};
