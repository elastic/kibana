/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Returns true when value is a non-null, non-array plain object record. */
export const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads a dot-separated configuration path safely without traversing prototypes. */
export const getConfigPath = (config: Record<string, unknown>, path: string): unknown => {
  if (path === '') {
    return undefined;
  }

  return path.split('.').reduce<unknown>((current, segment) => {
    if (!isPlainRecord(current) || !Object.hasOwn(current, segment)) {
      return undefined;
    }
    return current[segment];
  }, config);
};

/** Returns true when a dot-separated configuration path resolves to a defined value. */
export const hasConfigPath = (config: Record<string, unknown>, path: string): boolean =>
  getConfigPath(config, path) !== undefined;
