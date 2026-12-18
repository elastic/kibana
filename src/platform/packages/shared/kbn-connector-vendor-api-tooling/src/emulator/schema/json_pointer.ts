/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getAtTokens, localRefToPointer, toPointer, toTokens } from './json_tree';
import { isRecord } from './schema_walk';
import type { JsonSchema, OpenApiDocument } from './types';

const MAX_REF_HOPS = 32;

/** Appends property names to a JSON pointer, escaping `~` and `/`. */
export const appendPointer = (pointer: string, ...tokens: Array<string | number>): string =>
  `${pointer}${toPointer(tokens.map(String))}`;

/** Returns the value a JSON pointer such as `/components/schemas/Item` points at. */
export const getAtPointer = (document: OpenApiDocument, pointer: string): unknown =>
  getAtTokens(document, toTokens(pointer));

/** Converts a `$ref` within the document, such as `#/components/schemas/Item`, to a pointer. */
export const refToPointer = (ref: string): string => {
  const pointer = localRefToPointer(ref);
  if (pointer === undefined) {
    throw new Error(`External $ref ${ref} is not supported; bundle the spec into one document`);
  }
  return pointer;
};

/**
 * Follows a schema's `$ref`s to the schema they end at; with `unwrapAllOf`, also `allOf`s of a
 * single schema, which specs use to add keywords such as `xml` to a `$ref`. A ref that doesn't
 * resolve to a schema, or a cycle, gives `{}`, which allows any value.
 */
export const resolveSchema = (
  document: OpenApiDocument,
  schema: unknown,
  { unwrapAllOf = false }: { readonly unwrapAllOf?: boolean } = {}
): JsonSchema => {
  let current = schema;
  for (let hop = 0; isRecord(current) && hop < MAX_REF_HOPS; hop++) {
    if (typeof current.$ref === 'string') {
      current = getAtPointer(document, refToPointer(current.$ref));
    } else if (unwrapAllOf && Array.isArray(current.allOf) && current.allOf.length === 1) {
      current = current.allOf[0];
    } else {
      return current;
    }
  }
  return {};
};

/**
 * Follows `$ref`s from a node until it reaches an object without one, and returns that object
 * with its pointer. Used for parameters, request bodies, responses and headers.
 */
export const resolveObject = (
  document: OpenApiDocument,
  node: unknown,
  pointer: string
): { value: Record<string, unknown>; pointer: string } => {
  let current = node;
  let currentPointer = pointer;
  for (let hop = 0; isRecord(current) && typeof current.$ref === 'string'; hop++) {
    if (hop === MAX_REF_HOPS) {
      throw new Error(`$ref cycle at ${pointer}`);
    }
    currentPointer = refToPointer(current.$ref);
    current = getAtPointer(document, currentPointer);
  }
  if (!isRecord(current)) {
    throw new Error(`Unresolvable $ref at ${pointer}`);
  }
  return { value: current, pointer: currentPointer };
};
