/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonObject } from './json_pointer';
import { isJsonObject, resolvePathItem } from './json_pointer';

/** The keys of a Path Item that hold operations. */
export const HTTP_METHODS = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
] as const;

export const isHttpMethod = (key: string): key is (typeof HTTP_METHODS)[number] =>
  (HTTP_METHODS as readonly string[]).includes(key);

// AutoRest's `x-ms-paths` holds operations whose keys add fixed query parameters, such as Azure
// Blob Storage's `/?comp=list`. Azure's specs use it, and so do converted Smithy models.
export const PATH_MAPS = ['paths', 'x-ms-paths'] as const;

/** Every path and its Path Item, as written, from `paths` and then `x-ms-paths`. */
export const pathItemEntries = (document: unknown): Array<[string, unknown]> =>
  isJsonObject(document)
    ? PATH_MAPS.flatMap((pathMap) => {
        const pathItems = document[pathMap];
        return isJsonObject(pathItems) ? Object.entries(pathItems) : [];
      })
    : [];

/** The Path Item of a path, with its `$ref`s followed. */
export const pathItemOf = (document: unknown, path: string): JsonObject | undefined => {
  const entry = pathItemEntries(document).find(([key]) => key === path);
  const item = entry && resolvePathItem(document, entry[1]);
  return isJsonObject(item) ? item : undefined;
};

/** The operation on a path, by method in any case. */
export const operationAt = (
  document: unknown,
  method: string,
  path: string
): JsonObject | undefined => {
  const operation = pathItemOf(document, path)?.[method.toLowerCase()];
  return isJsonObject(operation) ? operation : undefined;
};
