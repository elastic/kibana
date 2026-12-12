/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { pickOne } from './random';
import type { JsonObject, JsonSchema, JsonValue, RandomSource } from './types';

export interface GenerateContext {
  /** Alert ids from the prompt, used for id fields so answers reference real alerts. */
  ids: readonly string[];
  random: RandomSource;
}

const MAX_DEPTH = 12;

const isIdKey = (key: string | undefined): boolean =>
  key !== undefined && /(^id$|_id$|Id$)/.test(key);

const isIdListKey = (key: string | undefined): boolean =>
  key !== undefined && /(^ids$|_ids$|Ids$)/.test(key);

const getType = (schema: JsonSchema): string | undefined => {
  if (Array.isArray(schema.type)) {
    return schema.type.find((type) => type !== 'null') ?? schema.type[0];
  }
  if (schema.type) {
    return schema.type;
  }
  if (schema.properties) {
    return 'object';
  }
  if (schema.items) {
    return 'array';
  }
  return undefined;
};

const mergeAllOf = (schemas: JsonSchema[]): JsonSchema =>
  schemas.reduce<JsonSchema>(
    (merged, schema) => ({
      ...merged,
      ...schema,
      properties: { ...merged.properties, ...schema.properties },
      required: [...(merged.required ?? []), ...(schema.required ?? [])],
    }),
    {}
  );

const fitLength = (text: string, { minLength = 0, maxLength }: JsonSchema): string => {
  const padded = text.length < minLength ? text.padEnd(minLength, '.') : text;
  return maxLength !== undefined ? padded.slice(0, maxLength) : padded;
};

const generateString = (schema: JsonSchema, key: string | undefined, ctx: GenerateContext) => {
  if (schema.format === 'date-time') {
    return new Date().toISOString();
  }
  if (isIdKey(key) && ctx.ids.length > 0) {
    return fitLength(ctx.ids[0], schema);
  }
  return fitLength(`Mock ${key ?? 'value'} from the mock LLM server.`, schema);
};

const generateNumber = (schema: JsonSchema, integer: boolean, ctx: GenerateContext) => {
  const min = schema.minimum ?? schema.exclusiveMinimum ?? 0;
  const max = schema.maximum ?? schema.exclusiveMaximum ?? Math.max(min, 1) * 10;
  const value = min + ctx.random() * (max - min);
  if (integer) {
    return Math.min(Math.max(Math.round(value), Math.ceil(min)), Math.floor(max));
  }
  return Math.round(value * 100) / 100;
};

const getArrayLength = (schema: JsonSchema, fromIds: number | undefined): number => {
  const min = schema.minItems ?? 0;
  const max = schema.maxItems ?? Number.POSITIVE_INFINITY;
  const wanted = fromIds ?? Math.max(min, 1);
  return Math.max(min, Math.min(wanted, max));
};

const generateArray = (
  schema: JsonSchema,
  key: string | undefined,
  ctx: GenerateContext,
  depth: number
): JsonValue[] => {
  const items = schema.items ?? {};
  const itemType = getType(items);

  if (itemType === 'string' && isIdListKey(key) && ctx.ids.length > 0) {
    return ctx.ids.slice(0, getArrayLength(schema, ctx.ids.length));
  }

  // One object per alert when the items carry an id, such as a verdict per alert in a batch.
  const itemsHaveId =
    itemType === 'object' && Object.keys(items.properties ?? {}).some((name) => isIdKey(name));
  if (itemsHaveId && ctx.ids.length > 0) {
    const length = getArrayLength(schema, ctx.ids.length);
    return ctx.ids
      .slice(0, length)
      .map((id) => generateValue(items, { ...ctx, ids: [id] }, undefined, depth + 1));
  }

  return Array.from({ length: getArrayLength(schema, undefined) }, () =>
    generateValue(items, ctx, undefined, depth + 1)
  );
};

const generateObject = (schema: JsonSchema, ctx: GenerateContext, depth: number): JsonObject =>
  Object.fromEntries(
    Object.entries(schema.properties ?? {}).map(([name, property]) => [
      name,
      generateValue(property, ctx, name, depth + 1),
    ])
  );

/**
 * Builds a value that satisfies `schema`, so a forced tool call passes the caller's validation.
 * Enums are picked at random, ids come from the prompt, and length and range bounds are kept.
 */
export const generateValue = (
  schema: JsonSchema,
  ctx: GenerateContext,
  key?: string,
  depth: number = 0
): JsonValue => {
  if (depth > MAX_DEPTH) {
    return null;
  }
  if (schema.const !== undefined) {
    return schema.const;
  }
  if (schema.enum && schema.enum.length > 0) {
    return pickOne(schema.enum, ctx.random);
  }
  if (schema.allOf && schema.allOf.length > 0) {
    return generateValue(mergeAllOf(schema.allOf), ctx, key, depth);
  }
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (alternatives && alternatives.length > 0) {
    const alternative = alternatives.find((option) => getType(option) !== 'null');
    return generateValue(alternative ?? alternatives[0], ctx, key, depth);
  }

  switch (getType(schema)) {
    case 'object':
      return generateObject(schema, ctx, depth);
    case 'array':
      return generateArray(schema, key, ctx, depth);
    case 'string':
      return generateString(schema, key, ctx);
    case 'number':
      return generateNumber(schema, false, ctx);
    case 'integer':
      return generateNumber(schema, true, ctx);
    case 'boolean':
      // False is the safe answer for flags such as `propose`, which would trigger response actions.
      return false;
    case 'null':
      return null;
    default:
      return `Mock ${key ?? 'value'}`;
  }
};
