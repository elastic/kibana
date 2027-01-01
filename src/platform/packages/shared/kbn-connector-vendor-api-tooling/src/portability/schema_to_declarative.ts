/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isEqual, uniqWith } from 'lodash';
import type { z } from '@kbn/zod/v4';
import { isRecord } from '../emulator/schema/schema_walk';
import { resolveLocalObject } from '../emulator/schema/json_tree';
import { zodInputJsonSchema } from '../shared/common/input_json_schema';

/** The JSON Schema keywords the port reads. */
export interface RawSchema {
  $ref?: string;
  anyOf?: RawSchema[];
  oneOf?: RawSchema[];
  allOf?: RawSchema[];
  type?: string | string[];
  const?: unknown;
  properties?: Record<string, RawSchema>;
  required?: string[];
  items?: RawSchema | RawSchema[];
  format?: string;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minItems?: number;
  maxItems?: number;
  enum?: unknown[];
  default?: unknown;
  description?: unknown;
  additionalProperties?: unknown;
  [key: string]: unknown;
}

/** What a placeholder for a field should look like; not part of the YAML. */
export interface SampleHint {
  readonly format?: string;
  readonly pattern?: string;
}

/** The subset of JSON Schema a declarative spec takes. */
export interface DeclarativeSchema {
  type: string;
  description?: string;
  format?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  enum?: unknown[];
  properties?: Record<string, DeclarativeSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: DeclarativeSchema;
  default?: unknown;
  readonly sampleHint?: SampleHint;
}

const FORMATS = new Set(['uri', 'ipv4', 'date-time']);

/** The JSON Schema of a Zod schema, as its input accepts it. */
export const toJsonSchema = (schema: z.ZodType): RawSchema =>
  zodInputJsonSchema(schema) as RawSchema;

/** Follows `$ref`s from the root of a schema document. */
export const resolveRef = (root: RawSchema, schema: RawSchema): RawSchema =>
  resolveLocalObject(root, schema) as RawSchema;

const nonNull = (alternatives: RawSchema[]): RawSchema[] =>
  alternatives.filter((alternative) => alternative.type !== 'null');

const matchesType = (value: unknown, type: string): boolean => {
  switch (type) {
    case 'object':
      return isRecord(value);
    case 'array':
      return Array.isArray(value);
    case 'integer':
      return Number.isInteger(value);
    case 'number':
      return typeof value === 'number';
    default:
      return typeof value === type;
  }
};

/** The items of a union's array forms, which are a union themselves when the forms differ. */
const itemsOf = (options: readonly RawSchema[]): Pick<RawSchema, 'items'> => {
  const items = uniqWith(
    options.flatMap((option): RawSchema[] =>
      option.type === 'array' && option.items !== undefined ? [option.items].flat() : []
    ),
    isEqual
  );
  if (items.length === 0) {
    return {};
  }
  return { items: items.length === 1 ? items[0] : { anyOf: items } };
};

const mergeAlternatives = (
  root: RawSchema,
  schema: RawSchema,
  alternatives: RawSchema[],
  where: string,
  loosened: string[]
): RawSchema => {
  const options = nonNull(alternatives.map((alternative) => resolveRef(root, alternative)));
  const types = [...new Set(options.map((option) => option.type as string | undefined))];
  const [onlyType] = types;
  if (options.length === 1) {
    const [option] = options;
    return {
      ...option,
      description: schema.description ?? option.description,
      default: schema.default ?? option.default,
    };
  }
  if (types.length === 1 && onlyType !== undefined && onlyType !== 'object') {
    const merged: RawSchema = {
      type: onlyType,
      description: schema.description,
      default: schema.default,
    };
    if (onlyType === 'string') {
      const lengths = options.map((option) => option.maxLength);
      if (lengths.every((length) => length !== undefined)) {
        merged.maxLength = Math.max(...(lengths as number[]));
      }
      if (options.every((option) => Array.isArray(option.enum))) {
        merged.enum = [...new Set(options.flatMap((option) => option.enum ?? []))];
      }
    }
    if (onlyType === 'array') {
      Object.assign(merged, itemsOf(options));
    }
    loosened.push(`${where}: one of several ${onlyType} forms`);
    return merged;
  }
  if (options.every((option) => option.type === 'object' || isRecord(option.properties))) {
    // A union of objects becomes one object with every field, none required.
    const properties: Record<string, RawSchema> = Object.assign(
      {},
      ...options.map((option) => option.properties ?? {})
    );
    // The field that tells the forms apart has another value in each, and takes all of them.
    for (const name of Object.keys(properties)) {
      const forms = options.flatMap((option): RawSchema[] => {
        const form = option.properties?.[name] as RawSchema | undefined;
        return form ? [form] : [];
      });
      const values = forms.map(
        (form) => form.enum ?? (form.const === undefined ? [] : [form.const])
      );
      if (forms.length > 1 && values.every((found) => found.length > 0)) {
        const { const: _const, ...rest } = properties[name];
        properties[name] = { ...rest, enum: [...new Set(values.flat())] };
      }
    }
    loosened.push(`${where}: one of several object forms`);
    return { type: 'object', properties, description: schema.description };
  }
  loosened.push(`${where}: one of ${types.join(', ')}`);
  const type = types.includes('string') ? 'string' : (types[0] ?? 'string');
  return {
    type,
    description: schema.description,
    ...(type === 'array' && itemsOf(options)),
  };
};

/**
 * The declarative form of a JSON Schema: one type, and only the keywords the format takes. What it
 * can't keep (a pattern, a format such as email, a union of types, array bounds) is dropped, which
 * makes the input looser; `loosened` collects those, by input path.
 */
export const toDeclarative = (
  root: RawSchema,
  raw: RawSchema,
  where: string,
  loosened: string[]
): DeclarativeSchema => {
  let schema = resolveRef(root, raw);
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(alternatives)) {
    schema = mergeAlternatives(root, schema, alternatives, where, loosened);
  }
  if (Array.isArray(schema.allOf)) {
    const parts = schema.allOf.map((part) => resolveRef(root, part));
    schema = {
      type: 'object',
      properties: Object.assign({}, ...parts.map((part) => part.properties ?? {})),
      required: parts.flatMap((part) => part.required ?? []),
      description: schema.description,
    };
  }
  let type = (
    Array.isArray(schema.type)
      ? nonNull(schema.type.map((entry) => ({ type: entry })))[0]?.type
      : schema.type
  ) as string | undefined;
  if (schema.const !== undefined) {
    type ??=
      typeof schema.const === 'number'
        ? Number.isInteger(schema.const)
          ? 'integer'
          : 'number'
        : typeof schema.const;
  }
  if (type === undefined) {
    if (isRecord(schema.properties)) {
      type = 'object';
    } else if (schema.items) {
      type = 'array';
    } else {
      loosened.push(`${where}: any value`);
      type = 'object';
    }
  }
  const out: DeclarativeSchema = { type };
  // What the placeholder for this field should look like; not part of the YAML.
  Object.defineProperty(out, 'sampleHint', {
    value: { format: schema.format, pattern: schema.pattern },
    enumerable: false,
  });
  if (typeof schema.description === 'string' && schema.description) {
    out.description = schema.description;
  }
  const hasKnownFormat = schema.format !== undefined && FORMATS.has(schema.format);
  if (type === 'string') {
    if (schema.format !== undefined) {
      if (hasKnownFormat) {
        out.format = schema.format;
      } else {
        loosened.push(`${where}: format ${schema.format}`);
      }
    }
    if (schema.pattern !== undefined && !hasKnownFormat) {
      loosened.push(`${where}: pattern`);
    }
    if (Number.isInteger(schema.minLength)) {
      out.minLength = schema.minLength;
    }
    if (Number.isInteger(schema.maxLength)) {
      out.maxLength = schema.maxLength;
    }
  }
  if (type === 'number' || type === 'integer') {
    const step = type === 'integer' ? 1 : 0;
    const minimum =
      schema.minimum ??
      (typeof schema.exclusiveMinimum === 'number' ? schema.exclusiveMinimum + step : undefined);
    const maximum =
      schema.maximum ??
      (typeof schema.exclusiveMaximum === 'number' ? schema.exclusiveMaximum - step : undefined);
    if (typeof minimum === 'number' && Math.abs(minimum) <= Number.MAX_SAFE_INTEGER) {
      out.minimum = minimum;
    }
    if (typeof maximum === 'number' && Math.abs(maximum) <= Number.MAX_SAFE_INTEGER) {
      out.maximum = maximum;
    }
    if (typeof schema.exclusiveMinimum === 'number' && type === 'number') {
      loosened.push(`${where}: exclusive minimum`);
    }
  }
  const values = schema.enum ?? (schema.const !== undefined ? [schema.const] : undefined);
  if (Array.isArray(values)) {
    const kept = values.filter((value) => value !== null);
    if (kept.length > 0) {
      out.enum = kept;
    }
  }
  if (type === 'object') {
    if (isRecord(schema.properties)) {
      const properties = Object.fromEntries(
        Object.entries(schema.properties).map(([name, property]) => [
          name,
          toDeclarative(root, property, `${where}.${name}`, loosened),
        ])
      );
      out.properties = properties;
      const required = (schema.required ?? []).filter((name) => name in properties);
      if (required.length > 0) {
        out.required = required;
      }
    }
    if (schema.additionalProperties === false) {
      out.additionalProperties = false;
    }
  }
  if (type === 'array') {
    if (schema.items !== undefined && !Array.isArray(schema.items)) {
      out.items = toDeclarative(root, schema.items, `${where}[]`, loosened);
    }
    if (schema.minItems !== undefined || schema.maxItems !== undefined) {
      loosened.push(`${where}: item count`);
    }
  }
  if (schema.default !== undefined && matchesType(schema.default, type)) {
    out.default = schema.default;
  }
  return out;
};
