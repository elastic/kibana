/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonSchema } from '../../../emulator/schema/types';

/** The `paths` of the document a reference is converted to. */
export type ReferencePaths = Record<string, Record<string, unknown>>;

/** The methods of the operations a reference may document, as OpenAPI keys them. */
export const REFERENCE_METHODS: ReadonlySet<string> = new Set([
  'get',
  'put',
  'post',
  'delete',
  'patch',
  'head',
  'options',
]);

/** Adds an operation, unless the page already gave one for its method and path: the first is kept. */
export const addOperation = (
  paths: ReferencePaths,
  path: string,
  method: string,
  toOperation: () => unknown
): void => {
  const item = paths[path] ?? {};
  if (!(method in item)) {
    paths[path] = { ...item, [method]: toOperation() };
  }
};

/**
 * Fails for a reference that gave no operations. A landing page served with a 200, or a layout
 * change that breaks a converter's selectors, would otherwise load as an API with no operations,
 * and drift would report them all missing.
 */
export const assertHasOperations = (
  count: number,
  reference: string,
  hint = 'is the URL its page?'
): void => {
  if (count === 0) {
    throw new Error(`No operations found in the ${reference} API reference; ${hint}`);
  }
};

/** The schema of a request body, from the fields a page lists for it. */
export const bodySchemaOf = (
  fields: ReadonlyArray<{
    readonly name: string;
    readonly required: boolean;
    readonly schema: JsonSchema;
  }>
): JsonSchema => {
  const required = fields.filter((field) => field.required).map(({ name }) => name);
  return {
    type: 'object',
    properties: Object.fromEntries(fields.map(({ name, schema }) => [name, schema])),
    ...(required.length > 0 ? { required } : {}),
  };
};
