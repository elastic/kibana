/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenAPISpec } from '../input/load_oas';
import type { RequestBodyIndex } from './build_request_body_index';
import type { OasdiffEntry } from './parse_oasdiff';
import { isRecord } from './is_record';

type Schema = Record<string, unknown>;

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

const disjoint = (left: Schema, right: Schema): boolean =>
  !(left.nullable && right.nullable) && (excludes(left, right) || excludes(right, left));

const asSingleVariant = (base: Schema, current: Schema): Schema | 'possibleOverlap' | undefined => {
  if (
    base.readOnly ||
    base.writeOnly ||
    base.oneOf ||
    base.anyOf ||
    current.type ||
    (current.anyOf && current.oneOf)
  ) {
    return;
  }

  const keyword = current.oneOf ? 'oneOf' : 'anyOf';
  const variants = current[keyword];
  if (
    !Array.isArray(variants) ||
    variants.length < 2 ||
    !variants.every((variant): variant is Schema => isRecord(variant) && variant.type === 'object')
  ) {
    return;
  }

  // Unlike anyOf, overlapping oneOf branches can invalidate previously valid inputs.
  if (
    keyword === 'oneOf' &&
    !variants.every((variant, index) =>
      variants.slice(index + 1).every((other) => disjoint(variant, other))
    )
  ) {
    return 'possibleOverlap';
  }

  // Keep the original constraints intact. oasdiff matches the branch and evaluates changes.
  return { [keyword]: [base] };
};

const overlapEntries = (location: string[], index: RequestBodyIndex): OasdiffEntry[] => {
  const [root, name, key, section] = location;
  const consumers =
    root === 'components' && name === 'schemas'
      ? (index.get(key) ?? [])
      : root === 'paths' && section === 'requestBody'
        ? [{ path: name, method: key.toUpperCase() }]
        : [];
  const source =
    '/' + location.map((part) => part.replaceAll('~', '~0').replaceAll('/', '~1')).join('/');
  return consumers.map(({ path, method }) => ({
    id: 'kbn:request-one-of-possible-overlap',
    level: 3,
    text: 'Cannot prove the new oneOf object alternatives are disjoint. A request matching multiple alternatives is now invalid.',
    operation: method,
    path,
    source,
  }));
};

/** Wrap base objects for oasdiff and flag request unions that may reject overlapping inputs. */
export const normalizeObjectUnions = (
  base: OpenAPISpec,
  current: OpenAPISpec,
  requestBodyIndex: RequestBodyIndex
): { count: number; entries: OasdiffEntry[] } => {
  let count = 0;
  const entries: OasdiffEntry[] = [];
  const visit = (
    before: Schema,
    after: Schema,
    context: 'document' | 'schema' | 'map',
    path: string[]
  ) => {
    for (const [key, value] of Object.entries(before)) {
      const next = after[key];
      if (
        context === 'schema' &&
        !['properties', 'items', 'additionalProperties', 'allOf', 'anyOf', 'oneOf'].includes(key)
      ) {
        continue;
      }
      if (Array.isArray(value) && Array.isArray(next)) {
        value.forEach((item, index) => {
          if (isRecord(item) && isRecord(next[index]))
            visit(item, next[index], context, [...path, key, String(index)]);
        });
        continue;
      }
      if (!isRecord(value) || !isRecord(next)) continue;

      const location = [...path, key];
      if (
        (context === 'schema' && key === 'properties') ||
        (before === base.components && key === 'schemas')
      ) {
        visit(value, next, 'map', location);
        continue;
      }
      if (context === 'document' && key !== 'schema') {
        visit(value, next, 'document', location);
        continue;
      }
      if (value.type === 'object' && (next.anyOf || next.oneOf)) {
        const normalized = asSingleVariant(value, next);
        if (normalized === 'possibleOverlap') {
          entries.push(...overlapEntries(location, requestBodyIndex));
        } else if (normalized) {
          before[key] = normalized;
          count++;
          continue;
        }
      }
      visit(value, next, 'schema', location);
    }
  };
  visit(base, current, 'document', []);
  return { count, entries };
};
