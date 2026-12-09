/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { MS_PATHS_EXTENSION } from '@kbn/connector-emulate';
import type { JsonObject } from './json_pointer';
import { resolvePathItem } from './json_pointer';
import { isRecord } from '../../../lib/is_record';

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

/** A 2xx response status as OpenAPI keys it: `200`, or a range such as `2XX`. */
export const isSuccessStatus = (status: string): boolean => /^2(\d\d|XX)$/i.test(status);

// AutoRest's `x-ms-paths` holds operations whose keys add fixed query parameters, such as Azure
// Blob Storage's `/?comp=list`. Azure's specs use it, and so do converted Smithy models.
export const PATH_MAPS = ['paths', MS_PATHS_EXTENSION] as const;

/** Every path and its Path Item, as written, from `paths` and then `x-ms-paths`. */
export const pathItemEntries = (document: unknown): Array<[string, unknown]> =>
  isRecord(document)
    ? PATH_MAPS.flatMap((pathMap) => {
        const pathItems = document[pathMap];
        return isRecord(pathItems) ? Object.entries(pathItems) : [];
      })
    : [];

/** The Path Item of a path, with its `$ref`s followed. */
export const pathItemOf = (document: unknown, path: string): JsonObject | undefined => {
  const entry = pathItemEntries(document).find(([key]) => key === path);
  const item = entry && resolvePathItem(document, entry[1]);
  return isRecord(item) ? item : undefined;
};

/** The operation on a path, by method in any case. */
export const operationAt = (
  document: unknown,
  method: string,
  path: string
): JsonObject | undefined => {
  const operation = pathItemOf(document, path)?.[method.toLowerCase()];
  return isRecord(operation) ? operation : undefined;
};
