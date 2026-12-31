/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { appendPointer, refToPointer, resolveSchema } from '../schema/json_pointer';
import type { SchemaNode } from '../schema/schema_walk';
import { isRecord } from '../schema/schema_walk';
import type { JsonSchema, OpenApiDocument, SpecSchema } from '../schema/types';
import { samplePattern } from './sample_pattern';
import { shiftDigits } from './shift_digits';

// Beyond SHALLOW_DEPTH only required properties and `minItems` items are generated, which
// keeps samples of large recursive schemas small; MAX_DEPTH stops cycles of required refs.
const SHALLOW_DEPTH = 6;
const MAX_DEPTH = 32;

const FORMAT_PLACEHOLDERS: Readonly<Record<string, string>> = {
  'date-time': '2026-01-01T00:00:00Z',
  date: '2026-01-01',
  time: '00:00:00Z',
  duration: 'P1D',
  email: 'user@example.com',
  hostname: 'example.com',
  uri: 'https://example.com/',
  url: 'https://example.com/',
  uuid: '00000000-0000-4000-8000-000000000000',
  ipv4: '192.0.2.1',
  ipv6: '2001:db8::1',
  byte: 'AA==',
  'json-pointer': '/',
  'json-pointer-uri-fragment': '#',
  'relative-json-pointer': '0',
};

// Boundary samples of unbounded strings and arrays; bounded arrays are capped at
// BOUNDARY_MAX_ITEMS so that nested `maxItems` don't multiply into huge responses, and bounded
// strings at BOUNDARY_MAX_STRING_LENGTH, since patterns such as base64's overflow the regex
// stack on megabytes of input.
const BOUNDARY_STRING_LENGTH = 1024;
const BOUNDARY_MAX_STRING_LENGTH = 65_536;
const BOUNDARY_ITEMS = 3;
const BOUNDARY_MAX_ITEMS = 100;

const FORMAT_MAXIMUMS: Readonly<Record<string, number>> = {
  int32: 2147483647,
  int64: Number.MAX_SAFE_INTEGER,
  float: 3.4028234663852886e38,
};

const numberOrUndefined = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

const fitLength = (
  value: string,
  { minLength, maxLength }: SchemaNode,
  padding: string,
  boundary: boolean
): string => {
  const max = numberOrUndefined(maxLength);
  const min = numberOrUndefined(minLength) ?? 0;
  const target = boundary
    ? Math.max(Math.min(max ?? BOUNDARY_STRING_LENGTH, BOUNDARY_MAX_STRING_LENGTH), min)
    : min;
  const padded = value.padEnd(target, padding);
  return padded.slice(0, max ?? padded.length);
};

const placeholderString = (schema: SchemaNode, boundary: boolean): string => {
  const { format, pattern } = schema;
  const formatted = typeof format === 'string' ? FORMAT_PLACEHOLDERS[format] : undefined;
  if (formatted) {
    return formatted;
  }
  const sampled = typeof pattern === 'string' ? samplePattern(pattern) : undefined;
  if (typeof pattern !== 'string' || sampled === undefined) {
    return fitLength('string', schema, 'x', boundary);
  }
  // Repeating the last character extends a trailing `+` or `*`, as in `^[A-Z]{2}-\d+$`.
  const matcher = new RegExp(pattern, 'u');
  const fitted = [sampled.slice(-1) || 'x', 'x']
    .map((padding) => fitLength(sampled, schema, padding, boundary))
    .find((value) => matcher.test(value));
  return fitted ?? sampled;
};

const placeholderNumber = (schema: SchemaNode, integer: boolean, boundary: boolean): number => {
  const step = integer ? 1 : 0.5;
  const exclusiveMinimum = numberOrUndefined(schema.exclusiveMinimum);
  const exclusiveMaximum = numberOrUndefined(schema.exclusiveMaximum);
  const multipleOf = numberOrUndefined(schema.multipleOf);
  const lower =
    numberOrUndefined(schema.minimum) ??
    (exclusiveMinimum === undefined ? undefined : exclusiveMinimum + step);
  const upper =
    numberOrUndefined(schema.maximum) ??
    (exclusiveMaximum === undefined ? undefined : exclusiveMaximum - step);
  const steps = multipleOf && multipleOf > 0 ? multipleOf : undefined;
  if (boundary) {
    const formatMaximum =
      typeof schema.format === 'string' ? FORMAT_MAXIMUMS[schema.format] : undefined;
    const max = upper ?? formatMaximum ?? (integer ? Number.MAX_SAFE_INTEGER : Number.MAX_VALUE);
    const rounded = integer ? Math.floor(max) : max;
    const value = steps ? Math.floor(rounded / steps) * steps : rounded;
    if (Number.isFinite(value) && (lower === undefined || value >= lower)) {
      return value;
    }
  }
  const value = lower ?? (upper !== undefined && upper < 0 ? upper : 0);
  const rounded = integer ? Math.ceil(value) : value;
  return steps ? Math.ceil(rounded / steps) * steps : rounded;
};

const firstType = ({ type, properties, items }: SchemaNode): unknown => {
  if (Array.isArray(type)) {
    return type.find((candidate) => candidate !== 'null') ?? 'null';
  }
  return type ?? (properties ? 'object' : items ? 'array' : undefined);
};

const allowsNull = ({ type, nullable }: SchemaNode): boolean =>
  nullable === true || type === 'null' || (Array.isArray(type) && type.includes('null'));

const mergeProperties = (left: unknown, right: unknown): SchemaNode | undefined => {
  if (!isRecord(left) || !isRecord(right)) {
    return isRecord(left) ? left : isRecord(right) ? right : undefined;
  }
  const merged: SchemaNode = { ...left };
  for (const [name, property] of Object.entries(right)) {
    merged[name] = name in merged ? { allOf: [merged[name], property] } : property;
  }
  return merged;
};

// The `index`th distinct variant of a sampled item, for `uniqueItems` arrays: the next `enum`
// value, a string counted up in its digits or else numbered, the next number, or an object varying its first such property.
const vary = (
  value: unknown,
  index: number,
  schema: SchemaNode,
  document: OpenApiDocument
): unknown => {
  if (Array.isArray(schema.enum) && schema.enum.length > index) {
    return schema.enum[index];
  }
  if (typeof value === 'string') {
    const shifted = shiftDigits(value, index);
    if (shifted !== undefined) {
      return shifted;
    }
    const suffix = String(index);
    const max = numberOrUndefined(schema.maxLength) ?? Infinity;
    return `${value.slice(0, Math.max(0, max - suffix.length))}${suffix}`;
  }
  if (typeof value === 'number') {
    const step = numberOrUndefined(schema.multipleOf) ?? 1;
    const up = value + index * step;
    const maximum = numberOrUndefined(schema.maximum);
    return maximum !== undefined && up > maximum ? value - index * step : up;
  }
  if (typeof value === 'boolean') {
    return index === 1 ? !value : value;
  }
  if (isRecord(value) && isRecord(schema.properties)) {
    const { properties } = schema;
    for (const [name, property] of Object.entries(value)) {
      const varied = vary(property, index, resolveSchema(document, properties[name]), document);
      if (varied !== property) {
        return { ...value, [name]: varied };
      }
    }
  }
  return value;
};

// Merges allOf parts into one schema before sampling, so that a property declared by several
// parts gets the constraints of all of them (e.g. an `enum` in one and a plain `type` in another).
const mergeAllOf = (parts: readonly unknown[], document: OpenApiDocument): SchemaNode =>
  parts.reduce<SchemaNode>((merged, part) => {
    const { allOf, ...schema } = resolveSchema(document, part);
    const next = Array.isArray(allOf) ? { ...mergeAllOf(allOf, document), ...schema } : schema;
    const result: SchemaNode = { ...next, ...merged };
    const properties = mergeProperties(merged.properties, next.properties);
    if (properties) {
      result.properties = properties;
    }
    const required = [merged.required, next.required].flatMap((value) =>
      Array.isArray(value) ? value : []
    );
    if (required.length > 0) {
      result.required = [...new Set(required)];
    }
    return result;
  }, {});

interface SampleOptions {
  /** The schema's JSON pointer in the document, which lets `conforms` check its examples. */
  readonly pointer?: string;
  /**
   * Whether a value conforms to a schema of the document. Examples and defaults that don't are
   * skipped, since vendors' examples sometimes contradict their own schemas.
   */
  readonly conforms?: (schema: SpecSchema, value: unknown) => boolean;
  /**
   * Samples at the schema's upper bounds instead: longest strings, largest numbers, fullest
   * arrays and the last `enum` value, ignoring examples and defaults.
   */
  readonly boundary?: boolean;
  /** Leaves out optional properties at every depth, skipping object and array examples. */
  readonly requiredOnly?: boolean;
  /** Called when the whole value is one of the schema's examples, not one built from its parts. */
  readonly onExample?: () => void;
}

/**
 * Builds a deterministic value for a schema: the first of `examples`, `example` and `default`
 * that conforms to it, then its `const` or first `enum` value, otherwise a placeholder for its
 * type, format and bounds.
 */
export const sampleSchema = (
  schema: unknown,
  document: OpenApiDocument,
  { pointer, conforms, boundary = false, requiredOnly = false, onExample }: SampleOptions = {}
): unknown => {
  const servedExamples = new Set<unknown>();
  // `at` is the node's pointer; nodes merged from allOf parts have none, and their examples
  // are used unchecked.
  const sample = (node: unknown, at: string | undefined, depth: number): unknown => {
    if (!isRecord(node) || depth > MAX_DEPTH) {
      return null;
    }
    if (typeof node.$ref === 'string') {
      return sample(resolveSchema(document, node), refToPointer(node.$ref), depth + 1);
    }
    // Object and array examples may include optional properties, which `requiredOnly` omits.
    const candidates = boundary
      ? []
      : [...(Array.isArray(node.examples) ? node.examples : []), node.example, node.default].filter(
          (value) =>
            value !== undefined && !(requiredOnly && (isRecord(value) || Array.isArray(value)))
        );
    const example = candidates.find(
      (value) => at === undefined || !conforms || conforms({ pointer: at, schema: node }, value)
    );
    if (example !== undefined) {
      if (example !== node.default) {
        servedExamples.add(example);
      }
      return example;
    }
    if (node.const !== undefined) {
      return node.const;
    }
    if (Array.isArray(node.enum) && node.enum.length > 0) {
      // The last value, unless it is the `null` that nullable enums end with.
      return boundary
        ? ([...node.enum].reverse().find((value) => value !== null) ?? null)
        : node.enum[0];
    }
    const pointerTo = (...tokens: Array<string | number>) =>
      at === undefined ? undefined : appendPointer(at, ...tokens);
    const child = (value: unknown, ...tokens: Array<string | number>) =>
      sample(value, pointerTo(...tokens), depth + 1);
    const expands = depth < SHALLOW_DEPTH;

    const keyword = Array.isArray(node.oneOf) ? 'oneOf' : 'anyOf';
    const variants = node[keyword];
    if (Array.isArray(variants) && variants.length > 0) {
      // Non-null variants first. A sample of one oneOf variant can match another one too, so
      // with a pointer the first sample the whole node accepts wins. Picking a variant isn't a
      // level of nesting: variants are often told apart by optional properties.
      const order = variants
        .map((variant, index) => ({ index, isNull: isRecord(variant) && variant.type === 'null' }))
        .sort((a, b) => Number(a.isNull) - Number(b.isNull));
      // Properties next to the variants, as in an `allOf` of common fields and an `anyOf`,
      // apply to every variant.
      const { [keyword]: _variants, ...rest } = node;
      const shared = rest.properties !== undefined || rest.required !== undefined;
      let first: unknown;
      for (const [position, { index }] of order.entries()) {
        const value = shared
          ? sample(mergeAllOf([rest, variants[index]], document), undefined, depth)
          : sample(variants[index], pointerTo(keyword, index), depth);
        if (at === undefined || !conforms || conforms({ pointer: at, schema: node }, value)) {
          return value;
        }
        first = position === 0 ? value : first;
      }
      return first;
    }
    if (Array.isArray(node.allOf) && node.allOf.length > 0) {
      const { allOf, ...rest } = node;
      return sample(mergeAllOf([rest, ...allOf], document), undefined, depth + 1);
    }

    switch (firstType(node)) {
      case 'object': {
        const required = new Set(Array.isArray(node.required) ? node.required : []);
        const properties = isRecord(node.properties) ? node.properties : {};
        const sampled = Object.entries(properties).flatMap(([name, property]) => {
          if ((requiredOnly || !expands) && !required.has(name)) {
            return [];
          }
          const value = child(property, 'properties', name);
          return value === null && isRecord(property) && !allowsNull(property)
            ? []
            : [[name, value]];
        });
        // Vendors sometimes require a property they never declare; any value satisfies it.
        const { additionalProperties } = node;
        const undeclared = [...required].filter(
          (name): name is string => typeof name === 'string' && !(name in properties)
        );
        if (additionalProperties !== false) {
          for (const name of undeclared) {
            sampled.push([
              name,
              isRecord(additionalProperties)
                ? child(additionalProperties, 'additionalProperties')
                : null,
            ]);
          }
          // Maps such as AWS tags may require entries (`minProperties`).
          const minProperties = numberOrUndefined(node.minProperties) ?? 0;
          // Declared names stay reserved even when the sample leaves them out.
          const names = new Set([...Object.keys(properties), ...sampled.map(([name]) => name)]);
          for (let index = 1; sampled.length < minProperties; index++) {
            const name = `key${index}`;
            if (names.has(name)) {
              continue;
            }
            sampled.push([
              name,
              isRecord(additionalProperties)
                ? child(additionalProperties, 'additionalProperties')
                : 'value',
            ]);
          }
        }
        return Object.fromEntries(sampled);
      }
      case 'array': {
        const minItems = numberOrUndefined(node.minItems) ?? 0;
        const maxItems = numberOrUndefined(node.maxItems) ?? Infinity;
        const typical = expands ? Math.max(minItems, 1) : minItems;
        // Boundary arrays aren't filled further when their items must be unique.
        const fullest =
          boundary && expands && node.uniqueItems !== true
            ? Math.max(
                Number.isFinite(maxItems) ? Math.min(maxItems, BOUNDARY_MAX_ITEMS) : BOUNDARY_ITEMS,
                typical
              )
            : typical;
        const count = Math.min(fullest, maxItems);
        if (Array.isArray(node.items)) {
          return node.items.map((item, index) => child(item, 'items', index));
        }
        const item = child(node.items, 'items');
        // Each entry is its own copy, so changing one item (as a responder might) leaves the rest.
        const copyOf = (index: number) => (index === 0 ? item : structuredClone(item));
        if (node.uniqueItems === true) {
          const itemSchema = resolveSchema(document, node.items);
          return Array.from({ length: count }, (_, index) =>
            index === 0 ? item : vary(copyOf(index), index, itemSchema, document)
          );
        }
        return Array.from({ length: count }, (_, index) => copyOf(index));
      }
      case 'string':
        return placeholderString(node, boundary);
      case 'integer':
        return placeholderNumber(node, true, boundary);
      case 'number':
        return placeholderNumber(node, false, boundary);
      case 'boolean':
        return true;
      case 'null':
        return null;
      default:
        return {};
    }
  };
  const value = sample(schema, pointer, 0);
  // A value built from its parts is a new object, so only a whole example is one of those served.
  if (servedExamples.has(value)) {
    onExample?.();
  }
  return value;
};

export interface SampleJsonSchemaOptions {
  /**
   * `all` (the default) includes optional properties down to the depth below which only required
   * ones are generated; `required` leaves them out at every depth.
   */
  readonly optional?: 'all' | 'required';
  /** Samples at the schema's upper bounds, as `SampleOptions.boundary` does. */
  readonly boundary?: boolean;
}

/**
 * Samples a standalone JSON Schema, such as one generated from a zod schema, whose refs resolve
 * against the schema itself (`#/$defs/...`). Examples and defaults are used unchecked.
 */
export const sampleJsonSchema = (
  schema: JsonSchema,
  { optional = 'all', boundary = false }: SampleJsonSchemaOptions = {}
): unknown => sampleSchema(schema, schema, { requiredOnly: optional === 'required', boundary });
