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

const generateNumber = (schema: JsonSchema, integer: boolean, ctx: GenerateContext): number => {
  const { minimum, maximum, exclusiveMinimum, exclusiveMaximum } = schema;
  const lowExclusive =
    exclusiveMinimum !== undefined && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
  const highExclusive =
    exclusiveMaximum !== undefined && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
  const lowBound = lowExclusive ? exclusiveMinimum : minimum;
  const highBound = highExclusive ? exclusiveMaximum : maximum;
  const low = lowBound ?? Math.min(0, (highBound ?? 0) - 10);
  const high = highBound ?? Math.max(low, 1) * 10;

  if (integer) {
    const first = lowExclusive ? Math.floor(low) + 1 : Math.ceil(low);
    const last = highExclusive ? Math.ceil(high) - 1 : Math.floor(high);
    return last < first ? first : first + Math.floor(ctx.random() * (last - first + 1));
  }

  const isInRange = (value: number) =>
    (lowExclusive ? value > low : value >= low) && (highExclusive ? value < high : value <= high);
  // Kept off both endpoints so an exclusive bound is never hit.
  const value = low + (high - low) * (0.1 + 0.8 * ctx.random());
  const rounded = Math.round(value * 100) / 100;
  return isInRange(rounded) ? rounded : value;
};

const getArrayLength = (schema: JsonSchema, fromIds: number | undefined): number => {
  const min = schema.minItems ?? 0;
  const max = schema.maxItems ?? Number.POSITIVE_INFINITY;
  const wanted = fromIds ?? Math.max(min, 1);
  return Math.max(min, Math.min(wanted, max));
};

/** Repeats the prompt ids when the schema needs more items than the prompt has. */
const takeIds = (ids: readonly string[], length: number): string[] =>
  Array.from({ length }, (_, index) => ids[index % ids.length]);

const generateArray = (
  schema: JsonSchema,
  key: string | undefined,
  ctx: GenerateContext,
  depth: number
): JsonValue[] => {
  const items = schema.items ?? {};
  const itemType = getType(items);

  if (itemType === 'string' && isIdListKey(key) && ctx.ids.length > 0) {
    return takeIds(ctx.ids, getArrayLength(schema, ctx.ids.length));
  }

  // One object per alert when the items carry an id, such as a verdict per alert in a batch.
  const itemsHaveId =
    itemType === 'object' && Object.keys(items.properties ?? {}).some((name) => isIdKey(name));
  if (itemsHaveId && ctx.ids.length > 0) {
    return takeIds(ctx.ids, getArrayLength(schema, ctx.ids.length)).map((id) =>
      generateValue(items, { ...ctx, ids: [id] }, undefined, depth + 1)
    );
  }

  return Array.from({ length: getArrayLength(schema, undefined) }, () =>
    generateValue(items, ctx, undefined, depth + 1)
  );
};

/** Whether a value for `schema` would hold ids, which the mock can only take from the prompt. */
const citesIds = (schema: JsonSchema, key: string | undefined, depth: number): boolean => {
  if (depth > MAX_DEPTH) {
    return false;
  }
  if (isIdKey(key) || isIdListKey(key)) {
    return true;
  }
  const merged = schema.allOf ? mergeAllOf(schema.allOf) : schema;
  const alternatives = merged.anyOf ?? merged.oneOf ?? [];
  return (
    Object.entries(merged.properties ?? {}).some(([name, property]) =>
      citesIds(property, name, depth + 1)
    ) ||
    (merged.items !== undefined && citesIds(merged.items, undefined, depth + 1)) ||
    alternatives.some((alternative) => citesIds(alternative, key, depth + 1))
  );
};

/** `ai.prompt` wraps the caller's schema in a lone `response` property, without `required`. */
const isPromptWrapper = ({ properties = {} }: JsonSchema): boolean => {
  const names = Object.keys(properties);
  return names.length === 1 && names[0] === 'response';
};

/**
 * Optional properties that hold ids are left out, because prompt alert ids are wrong there: FP/TP
 * analysis checks cited `claims` against evidence the mock never saw, and the Attack Discovery
 * gate would drop every candidate listed in `remove_alert_ids`. The `ai.prompt` wrapper's
 * `response` is always filled.
 */
const generateObject = (schema: JsonSchema, ctx: GenerateContext, depth: number): JsonObject => {
  const { required = [] } = schema;
  const keepAll = isPromptWrapper(schema);
  return Object.fromEntries(
    Object.entries(schema.properties ?? {})
      .filter(
        ([name, property]) =>
          keepAll || required.includes(name) || !citesIds(property, name, depth + 1)
      )
      .map(([name, property]) => [name, generateValue(property, ctx, name, depth + 1)])
  );
};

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
