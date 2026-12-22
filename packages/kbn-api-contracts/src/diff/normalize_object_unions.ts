/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isDeepStrictEqual } from 'node:util';
import type { OpenAPISpec } from '../input/load_oas';
import { isRecord } from './is_record';

type Schema = Record<string, unknown>;
const annotations = new Set(['description', 'title', 'example', 'x-kibana-planned-max-length']);

const withoutAnnotations = (schema: Schema): Schema =>
  Object.fromEntries(Object.entries(schema).filter(([key]) => !annotations.has(key)));

const validationShape = (schema: Schema): Schema => {
  const shape = withoutAnnotations(schema);
  if (isRecord(shape.properties)) {
    // Property names such as "description" are data, not annotations.
    shape.properties = Object.fromEntries(
      Object.entries(shape.properties).map(([name, value]) => [
        name,
        isRecord(value) ? withoutAnnotations(value) : value,
      ])
    );
  }
  return shape;
};

// A required key forbidden by the other closed object proves they cannot both match.
const excludes = (closed: Schema, other: Schema): boolean => {
  const { properties } = closed;
  const requiredProperties = other.properties;
  return (
    closed.additionalProperties === false &&
    !closed.patternProperties &&
    isRecord(properties) &&
    isRecord(requiredProperties) &&
    Array.isArray(other.required) &&
    other.required.some((key) => {
      if (typeof key !== 'string' || Object.hasOwn(properties, key)) return false;
      const property = requiredProperties[key];
      return isRecord(property) && !property.readOnly && !property.writeOnly;
    })
  );
};

const containsReference = (value: unknown): boolean => {
  if (Array.isArray(value)) return value.some(containsReference);
  return (
    isRecord(value) &&
    (Object.hasOwn(value, '$ref') || Object.values(value).some(containsReference))
  );
};

const asSingleVariant = (base: Schema, current: Schema): Schema | undefined => {
  const keys = Object.keys(withoutAnnotations(current));
  const [keyword] = keys;
  if (keys.length !== 1 || (keyword !== 'oneOf' && keyword !== 'anyOf')) return;

  const variants = current[keyword];
  if (
    !Array.isArray(variants) ||
    variants.length < 2 ||
    !variants.every((variant): variant is Schema => isRecord(variant) && variant.type === 'object')
  ) {
    return;
  }

  // Identical references can resolve to different constraints in the two documents.
  if (containsReference(variants) || base.readOnly || base.writeOnly) return;
  const original = validationShape(base);
  const match = variants.find((variant) => isDeepStrictEqual(original, validationShape(variant)));
  if (!match) return;

  if (
    keyword === 'oneOf' &&
    variants.some(
      (variant) =>
        variant !== match &&
        ((match.nullable && variant.nullable) ||
          (!excludes(match, variant) && !excludes(variant, match)))
    )
  ) {
    return;
  }

  // Use the exact branch: some oasdiff versions match variants including annotations.
  return { [keyword]: [match] };
};

/** Normalize the temporary base spec so oasdiff compares union additions instead of field removals. */
export const normalizeObjectUnions = (base: OpenAPISpec, current: OpenAPISpec): number => {
  let count = 0;
  const visit = (before: Schema, after: Schema, context: 'document' | 'schema' | 'map') => {
    for (const [key, value] of Object.entries(before)) {
      const next = after[key];
      if (
        context === 'schema' &&
        !['properties', 'items', 'additionalProperties', 'allOf', 'anyOf', 'oneOf'].includes(key)
      )
        continue;
      if (Array.isArray(value) && Array.isArray(next)) {
        value.forEach((item, index) => {
          if (isRecord(item) && isRecord(next[index])) visit(item, next[index], context);
        });
      } else if (isRecord(value) && isRecord(next)) {
        if (
          (context === 'schema' && key === 'properties') ||
          (before === base.components && key === 'schemas')
        ) {
          visit(value, next, 'map');
          continue;
        }
        if (context === 'document' && key !== 'schema') {
          visit(value, next, 'document');
          continue;
        }
        if (value.type === 'object' && (next.anyOf || next.oneOf)) {
          const normalized = asSingleVariant(value, next);
          if (normalized) {
            before[key] = normalized;
            count++;
            continue;
          }
        }
        visit(value, next, 'schema');
      }
    }
  };
  visit(base, current, 'document');
  return count;
};
