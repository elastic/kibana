/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import {
  AWS_JSON_EXTENSION,
  MS_PATHS_EXTENSION,
  SPEC_OBJECT_EXTENSIONS,
} from '../../emulator/contract/extensions';
import { convertSwagger2 } from '../convert/swagger2/convert_swagger2';
import type { JsonObject } from '../../emulator/schema/json_tree';
import { PATH_MAPS } from '../../emulator/protocols/openapi/openapi_paths';
import {
  forEachRef,
  getAtTokens,
  localRefToPointer,
  resolvePathItem,
  setAtTokens,
  toPointer,
  toTokens,
} from '../../emulator/schema/json_tree';
import { isRecord } from '../../emulator/schema/schema_walk';
import { pickWebhooks } from './webhooks';

/** An operation to keep: its lowercase method and path template. */
export interface ProjectedOperation {
  readonly method: string;
  readonly path: string;
}

// Documentation and vendor extensions; they change without the contract changing.
const STRIPPED_KEYWORDS = new Set([
  'description',
  'summary',
  'example',
  'examples',
  'externalDocs',
  'tags',
]);

// Values that are data, not spec objects, so nothing in them is stripped.
const LITERAL_KEYWORDS = new Set([
  'enum',
  'const',
  'default',
  // Pagination extensions, which describe the contract and are read to propose descriptors.
  'x-speakeasy-pagination',
  'x-ms-pageable',
  ...SPEC_OBJECT_EXTENSIONS,
]);

// Objects whose keys are names (properties, status codes, media types, ...), not keywords.
const NAME_MAPS = new Set([
  'paths',
  'webhooks',
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
  'schemas',
  'parameters',
  'responses',
  'requestBodies',
  'headers',
  'securitySchemes',
  'links',
  'callbacks',
  'content',
  'encoding',
  'variables',
  'mapping',
  'pathItems',
  'scopes',
]);

const PATH_ITEM_KEYS = new Set(['parameters', 'servers', '$ref']);

/**
 * Removes documentation and `x-` extensions from spec objects, keeping names, literal values,
 * pagination extensions and the extensions the emulator reads.
 */
const normalizeSpecNode = (value: unknown, isNameMap = false): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeSpecNode(item));
  }
  if (!isRecord(value)) {
    return value;
  }
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    if (isNameMap) {
      result[key] = normalizeSpecNode(child);
    } else if (LITERAL_KEYWORDS.has(key)) {
      result[key] = child;
    } else if (key === 'security' && Array.isArray(child)) {
      // Requirements are keyed by scheme names, which may start with `x-`.
      result[key] = child.map((requirement) => normalizeSpecNode(requirement, true));
    } else if (!STRIPPED_KEYWORDS.has(key) && !key.startsWith('x-')) {
      result[key] = normalizeSpecNode(child, NAME_MAPS.has(key) && isRecord(child));
    }
  }
  return result;
};

const pickPaths = (
  document: OpenApiDocument,
  operations: readonly ProjectedOperation[],
  pathMap: (typeof PATH_MAPS)[number]
): JsonObject => {
  const paths = document[pathMap];
  const picked: JsonObject = {};
  for (const { method, path } of operations) {
    const item = resolvePathItem(document, isRecord(paths) ? paths[path] : undefined);
    if (isRecord(item) && isRecord(item[method])) {
      const kept = isRecord(picked[path])
        ? (picked[path] as JsonObject)
        : Object.fromEntries(Object.entries(item).filter(([key]) => PATH_ITEM_KEYS.has(key)));
      picked[path] = { ...kept, [method]: item[method] };
    }
  }
  return picked;
};

const securitySchemeNames = (requirements: unknown): string[] =>
  Array.isArray(requirements)
    ? requirements.flatMap((r) => (isRecord(r) ? Object.keys(r) : []))
    : [];

// Refs into components keep the whole component, so refs into its parts keep resolving.
const toKeptTokens = (tokens: string[]): string[] =>
  tokens[0] === 'components' ? tokens.slice(0, 3) : tokens;

// The path of the schema a discriminator mapping value names, given as a ref or a bare name.
// Undefined for a ref to another file, which can't be checked. A bare name with no schema in the
// source still counts as a name: a standalone snapshot can't load a relative file either.
const mappingTargetTokens = (target: string): string[] | undefined => {
  const pointer = localRefToPointer(target);
  if (pointer !== undefined) {
    return toTokens(pointer);
  }
  return target.includes('/') ? undefined : ['components', 'schemas', target];
};

// Microsoft Graph marks the properties that link to other entities, which it returns only when
// a request names them in `$expand`. Most of Graph is reachable through them.
const NAVIGATION_PROPERTY = 'x-ms-navigationProperty';

/**
 * Leaves out the navigation properties of schemas, other than those named in `expanded`, so a
 * snapshot keeps what responses carry rather than everything they could link to.
 */
const withoutNavigationProperties = (
  value: unknown,
  expanded: ReadonlySet<string>,
  isNameMap = false
): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => withoutNavigationProperties(item, expanded));
  }
  if (!isRecord(value)) {
    return value;
  }
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(value)) {
    if (isNameMap) {
      result[key] = withoutNavigationProperties(child, expanded);
    } else if (LITERAL_KEYWORDS.has(key)) {
      result[key] = child;
    } else if (key === 'properties' && isRecord(child)) {
      result[key] = Object.fromEntries(
        Object.entries(child)
          .filter(
            ([name, property]) =>
              !isRecord(property) || property[NAVIGATION_PROPERTY] !== true || expanded.has(name)
          )
          .map(([name, property]) => [name, withoutNavigationProperties(property, expanded)])
      );
    } else {
      result[key] = withoutNavigationProperties(child, expanded, NAME_MAPS.has(key));
    }
  }
  return result;
};

/**
 * Drops the `discriminator.mapping` entries that name a schema the projection left out. Mapping
 * values are plain strings, so keeping what they name isn't part of following `$ref`s, and
 * keeping it would pull in every subtype (most of Microsoft Graph). Left in, they dangle, and
 * `oasdiff` refuses a document whose mapping names a missing schema.
 */
const pruneDiscriminatorMappings = (projected: JsonObject): void => {
  const visit = (value: unknown, isNameMap = false): void => {
    if (Array.isArray(value)) {
      value.forEach((item) => visit(item));
      return;
    }
    if (!isRecord(value)) {
      return;
    }
    if (isNameMap) {
      // Keys are names here, so a property called `discriminator` isn't one.
      Object.values(value).forEach((child) => visit(child));
      return;
    }
    const { discriminator } = value;
    if (isRecord(discriminator) && isRecord(discriminator.mapping)) {
      const { mapping } = discriminator;
      for (const [name, target] of Object.entries(mapping)) {
        const tokens = typeof target === 'string' ? mappingTargetTokens(target) : undefined;
        if (tokens !== undefined && getAtTokens(projected, tokens) === undefined) {
          delete mapping[name];
        }
      }
      if (Object.keys(mapping).length === 0) {
        delete discriminator.mapping;
      }
    }
    for (const [key, child] of Object.entries(value)) {
      // Literal values are data, not spec objects.
      if (!LITERAL_KEYWORDS.has(key)) {
        visit(child, NAME_MAPS.has(key));
      }
    }
  };
  visit(projected);
};

/**
 * Trims an OpenAPI 3.x document (Swagger 2.0 is converted first) to the given operations, with
 * their path-level parameters and servers, the security schemes they use and every component
 * they reference, directly or through other components. Documentation, examples, `x-`
 * extensions other than pagination ones and those the emulator reads, and `info` other than the
 * title are left out, so the result only changes when the contract does. `refs` keeps more
 * components, e.g. those that an overlay applied to the result references. Microsoft Graph's
 * navigation properties are left out unless `expanded` names them, as requests that don't
 * `$expand` them get none back. `webhooks` keeps the webhooks of those names, which describe the
 * requests the vendor sends.
 */
export const projectSpec = (
  source: OpenApiDocument,
  operations: readonly ProjectedOperation[],
  refs: readonly string[] = [],
  expanded: readonly string[] = [],
  webhooks: readonly string[] = []
): OpenApiDocument => {
  const document = source.swagger === '2.0' ? convertSwagger2(source) : source;
  // Applied to the parts kept rather than to the whole document, which may be large.
  const expandedNames = new Set(expanded);
  const withoutUnexpanded = (value: unknown, isNameMap = false) =>
    withoutNavigationProperties(value, expandedNames, isNameMap);
  const { openapi, jsonSchemaDialect, info, servers, security } = document;
  const projected = normalizeSpecNode({
    openapi,
    ...(jsonSchemaDialect === undefined ? {} : { jsonSchemaDialect }),
    info: { title: isRecord(info) ? info.title : undefined },
    ...(servers === undefined ? {} : { servers }),
    ...(security === undefined ? {} : { security }),
    paths: withoutUnexpanded(pickPaths(document, operations, 'paths'), true),
  }) as JsonObject;
  // Added after normalizing, which drops `x-` keys; left out when empty, as in most specs.
  const msPaths = pickPaths(document, operations, MS_PATHS_EXTENSION);
  if (Object.keys(msPaths).length > 0) {
    projected[MS_PATHS_EXTENSION] = normalizeSpecNode(withoutUnexpanded(msPaths, true), true);
  }
  // The webhooks event fixtures name keep the key they are under, which may be `x-webhooks`.
  for (const [map, picked] of Object.entries(pickWebhooks(document, webhooks))) {
    projected[map] = normalizeSpecNode(withoutUnexpanded(picked, true), true);
  }
  // Converted awsJson models are served by `X-Amz-Target`, which this marks.
  const awsJson = document[AWS_JSON_EXTENSION];
  if (awsJson !== undefined) {
    projected[AWS_JSON_EXTENSION] = awsJson;
  }

  const kept = new Set<string>();
  const queue: unknown[] = [projected];
  const keep = (tokens: string[]) => {
    const pointer = toPointer(tokens);
    const target = getAtTokens(document, tokens);
    if (kept.has(pointer) || target === undefined) {
      return;
    }
    kept.add(pointer);
    const normalized = normalizeSpecNode(withoutUnexpanded(target));
    setAtTokens(projected, tokens, normalized);
    queue.push(normalized);
  };

  const schemeNames = new Set(securitySchemeNames(security));
  const pathItems = PATH_MAPS.flatMap((pathMap) => {
    const items = projected[pathMap];
    return isRecord(items) ? Object.values(items) : [];
  });
  for (const item of pathItems) {
    for (const operation of Object.values(item as JsonObject)) {
      if (isRecord(operation)) {
        securitySchemeNames(operation.security).forEach((name) => schemeNames.add(name));
      }
    }
  }
  [...schemeNames].sort().forEach((name) => keep(['components', 'securitySchemes', name]));

  const keepRef = (ref: string) => {
    const pointer = localRefToPointer(ref);
    if (pointer !== undefined) {
      keep(toKeptTokens(toTokens(pointer)));
    }
  };
  refs.forEach(keepRef);
  while (queue.length > 0) {
    forEachRef(queue.shift(), keepRef);
  }
  pruneDiscriminatorMappings(projected);
  return projected;
};
