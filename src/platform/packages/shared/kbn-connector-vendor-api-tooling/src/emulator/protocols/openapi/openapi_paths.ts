/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { MS_PATHS_EXTENSION } from '../../contract/extensions';
import type { JsonObject } from '../../schema/json_tree';
import { resolveLocalRef, resolvePathItem } from '../../schema/json_tree';
import { isRecord } from '../../schema/schema_walk';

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
  'query',
] as const;

export const isHttpMethod = (key: string): key is (typeof HTTP_METHODS)[number] =>
  (HTTP_METHODS as readonly string[]).includes(key);

/** A 2xx response status as OpenAPI keys it: `200`, or a range such as `2XX`. */
export const isSuccessStatusKey = (status: string): boolean => /^2(\d\d|XX)$/i.test(status);

// AutoRest's `x-ms-paths` holds operations whose keys add fixed query parameters, such as Azure
// Blob Storage's `/?comp=list`. Azure's specs use it, and so do converted Smithy models.
export const PATH_MAPS = ['paths', MS_PATHS_EXTENSION] as const;

// Paths and Responses objects allow `x-` specification extensions among their keys, unlike
// maps keyed by names such as headers and server variables, where `x-rate-limit` is a name.
export const extensibleEntriesOf = (value: unknown): Array<[string, unknown]> =>
  isRecord(value) ? Object.entries(value).filter(([key]) => !key.startsWith('x-')) : [];

/** Every path and its Path Item, as written, from `paths` and then `x-ms-paths`. */
export const pathItemEntries = (document: unknown): Array<[string, unknown]> =>
  isRecord(document) ? PATH_MAPS.flatMap((pathMap) => extensibleEntriesOf(document[pathMap])) : [];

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

/** A Parameter Object that has the two fields that identify it. */
type NamedParameter = JsonObject & { readonly name: string; readonly in: string };

const isNamedParameter = (value: unknown): value is NamedParameter =>
  isRecord(value) && typeof value.name === 'string' && typeof value.in === 'string';

/**
 * The parameters of an operation, with their `$ref`s followed: those of its path, then its own. One
 * of its own overrides the path's with the same name and location.
 */
export const parametersOf = (
  document: unknown,
  pathItem: JsonObject,
  operation: JsonObject
): NamedParameter[] => {
  const byKey = new Map<string, NamedParameter>();
  for (const list of [pathItem.parameters, operation.parameters]) {
    for (const entry of Array.isArray(list) ? list : []) {
      const parameter = resolveLocalRef(document, entry);
      if (isNamedParameter(parameter)) {
        byKey.set(`${parameter.in}:${parameter.name}`, parameter);
      }
    }
  }
  return [...byKey.values()];
};
