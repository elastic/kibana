/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AnyNode, Cheerio } from 'cheerio';
import type { JsonSchema } from '../../../emulator/schema/types';
import { isRecord } from '../../../emulator/schema/schema_walk';

/** A page's text on one line. `\s` matches the no-break spaces pages use too. */
export const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export const textOf = (element: Cheerio<AnyNode>): string => onOneLine(element.text());

export const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// What a `null` example implies: nothing about its type, only that it can be absent.
const NULL_SCHEMA: JsonSchema = { nullable: true };

const isNullSchema = (schema: JsonSchema): boolean =>
  schema.type === undefined && schema.nullable === true && Object.keys(schema).length === 1;

const mergeSchemas = (a: JsonSchema, b: JsonSchema): JsonSchema => {
  if (isNullSchema(a)) {
    return isNullSchema(b) ? a : { ...b, nullable: true };
  }
  if (isNullSchema(b)) {
    return { ...a, nullable: true };
  }
  const nullable = a.nullable === true || b.nullable === true ? { nullable: true } : {};
  if (a.type === 'object' && b.type === 'object') {
    const left = (a.properties ?? {}) as Record<string, JsonSchema>;
    const right = (b.properties ?? {}) as Record<string, JsonSchema>;
    const properties: Record<string, JsonSchema> = { ...left };
    for (const [name, schema] of Object.entries(right)) {
      properties[name] = Object.hasOwn(left, name) ? mergeSchemas(left[name], schema) : schema;
    }
    return { type: 'object', properties, ...nullable };
  }
  if (a.type === 'array' && b.type === 'array') {
    // An array without `items` is an empty one, which says nothing about what the items are.
    const items =
      a.items === undefined
        ? b.items
        : b.items === undefined
          ? a.items
          : mergeSchemas(a.items as JsonSchema, b.items as JsonSchema);
    return { type: 'array', ...(items === undefined ? {} : { items }), ...nullable };
  }
  if (a.type !== undefined && a.type === b.type) {
    return { ...a, ...nullable };
  }
  if (
    (a.type === 'integer' || a.type === 'number') &&
    (b.type === 'integer' || b.type === 'number')
  ) {
    return { type: 'number', ...nullable };
  }
  return {};
};

/**
 * What an example value shows of its schema. A `null` says only that the value can be absent, and
 * an empty array, left without `items`, nothing of what it holds, so neither limits what else can
 * be there when examples are merged.
 */
const observeSchema = (value: unknown): JsonSchema => {
  if (Array.isArray(value)) {
    const [first, ...rest] = value.map(observeSchema);
    return { type: 'array', ...(first ? { items: rest.reduce(mergeSchemas, first) } : {}) };
  }
  if (isRecord(value)) {
    return {
      type: 'object',
      properties: Object.fromEntries(
        Object.entries(value).map(([name, property]) => [name, observeSchema(property)])
      ),
    };
  }
  switch (typeof value) {
    case 'string':
      return { type: 'string' };
    case 'boolean':
      return { type: 'boolean' };
    case 'number':
      return { type: Number.isInteger(value) ? 'integer' : 'number' };
    default:
      return value === null ? NULL_SCHEMA : {};
  }
};

// OpenAPI 3.0 wants `items` on every array, so one that no example filled gets any item.
const withItems = (schema: JsonSchema): JsonSchema => {
  if (schema.type === 'array') {
    return { ...schema, items: isRecord(schema.items) ? withItems(schema.items) : {} };
  }
  if (schema.type === 'object' && isRecord(schema.properties)) {
    return {
      ...schema,
      properties: Object.fromEntries(
        Object.entries(schema.properties).map(([name, property]) => [
          name,
          withItems(property as JsonSchema),
        ])
      ),
    };
  }
  return schema;
};

/**
 * The schema that example bodies imply: their types and properties, merged across the examples,
 * none of them required, as a page that shows examples can't say which are.
 */
export const inferSchema = (...examples: readonly unknown[]): JsonSchema => {
  const [first, ...rest] = examples.map(observeSchema);
  return withItems(rest.reduce(mergeSchemas, first ?? {}));
};

export type ParameterType = 'integer' | 'number' | 'boolean' | 'string';

export const parameterTypeOf = (type: string): ParameterType => {
  if (/^integer/i.test(type)) return 'integer';
  if (/^(number|float|double)/i.test(type)) return 'number';
  if (/^bool/i.test(type)) return 'boolean';
  return 'string';
};

export const toLiteral = (text: string, type: string): unknown => {
  if (type === 'integer' || type === 'number') {
    const number = Number(text);
    return text !== '' && Number.isFinite(number) ? number : text;
  }
  return type === 'boolean' && (text === 'true' || text === 'false') ? text === 'true' : text;
};
