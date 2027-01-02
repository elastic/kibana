/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  RegisteredRouteBodyRules,
  RegisteredRoutePathParameter,
  RegisteredRouteQueryParameter,
  RouterRoute,
  VersionedRouterRoute,
} from '@kbn/core-http-server';
import type { OpenAPIV3 } from 'openapi-types';
import type { Env } from './generate_oas';
import { OasConverter } from './oas_converter';
import { getNewestVersionedRouteValidation } from './process_versioned_router';
import { extractValidationSchemaFromRoute, getPathParameters } from './util';

const SCHEMA_REF_PREFIX = '#/components/schemas/';
const MAX_BODY_DEPTH = 3;

export interface ExtractedRouteSchemas {
  pathParams?: RegisteredRoutePathParameter[];
  queryParams?: RegisteredRouteQueryParameter[];
  requestBody?: RegisteredRouteBodyRules;
}

interface RawRouteValidation {
  params?: unknown;
  query?: unknown;
  body?: unknown;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isReferenceObject = (
  schema: OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject
): schema is OpenAPIV3.ReferenceObject => '$ref' in schema && typeof schema.$ref === 'string';

const isJsonScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

const getRouteValidation = (
  route: RouterRoute | VersionedRouterRoute
): RawRouteValidation | undefined => {
  if (!route.isVersioned) {
    return extractValidationSchemaFromRoute(route as RouterRoute);
  }

  return getNewestVersionedRouteValidation(route as VersionedRouterRoute)?.request;
};

const derefSchema = (
  schema: OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject | undefined,
  converter: OasConverter,
  visitedRefs: ReadonlySet<string>
): { schema: OpenAPIV3.SchemaObject; visitedRefs: ReadonlySet<string> } | undefined => {
  if (!schema) {
    return undefined;
  }
  if (!isReferenceObject(schema)) {
    return { schema, visitedRefs };
  }
  if (!schema.$ref.startsWith(SCHEMA_REF_PREFIX)) {
    return undefined;
  }
  const id = schema.$ref.slice(SCHEMA_REF_PREFIX.length);
  if (visitedRefs.has(id)) {
    return undefined;
  }
  const resolved = converter.derefSharedSchema(id);
  if (!resolved) {
    return undefined;
  }
  const nextVisited = new Set(visitedRefs);
  nextVisited.add(id);
  return derefSchema(resolved, converter, nextVisited);
};

const collectScalarValues = (
  schema: OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject | undefined,
  converter: OasConverter,
  visitedRefs: ReadonlySet<string> = new Set()
): { scalars?: Array<string | number | boolean>; isBoolean?: boolean } => {
  const resolved = derefSchema(schema, converter, visitedRefs);
  if (!resolved) {
    return {};
  }
  const { schema: node, visitedRefs: nextVisited } = resolved;

  if (Array.isArray(node.enum) && node.enum.length > 0) {
    const scalars = Array.from(new Set(node.enum.filter(isJsonScalar)));
    if (scalars.length > 0) {
      return { scalars };
    }
  }

  if (node.type === 'boolean') {
    return { scalars: [true, false], isBoolean: true };
  }

  const branches = node.oneOf ?? node.anyOf;
  if (Array.isArray(branches) && branches.length > 0) {
    const collected: Array<string | number | boolean> = [];
    let isBoolean = false;
    for (const branch of branches) {
      const sub = collectScalarValues(branch, converter, nextVisited);
      if (sub.isBoolean) {
        isBoolean = true;
      }
      if (sub.scalars) {
        collected.push(...sub.scalars);
      }
    }
    if (collected.length > 0) {
      return {
        scalars: Array.from(new Set(collected)),
        ...(isBoolean ? { isBoolean: true } : {}),
      };
    }
  }

  return {};
};

const isPureBooleanResult = ({
  scalars,
  isBoolean,
}: {
  scalars?: Array<string | number | boolean>;
  isBoolean?: boolean;
}): boolean => Boolean(isBoolean && scalars?.every((value) => typeof value === 'boolean'));

const mergeObjectRules = (
  target: Record<string, unknown>,
  source: Record<string, unknown>
): Record<string, unknown> => {
  for (const [key, value] of Object.entries(source)) {
    const existing = target[key];
    if (existing === undefined) {
      target[key] = value;
      continue;
    }

    if (
      isRecord(existing) &&
      isRecord(value) &&
      !('__one_of' in existing) &&
      !('__one_of' in value)
    ) {
      target[key] = mergeObjectRules({ ...existing }, value);
    } else if (
      isRecord(existing) &&
      Array.isArray(existing.__one_of) &&
      isRecord(value) &&
      Array.isArray(value.__one_of)
    ) {
      target[key] = {
        __one_of: Array.from(new Set([...existing.__one_of, ...value.__one_of])),
      };
    }
  }
  return target;
};

const convertSchemaToBodyRule = (
  schema: OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject | undefined,
  converter: OasConverter,
  depth: number,
  visitedRefs: ReadonlySet<string> = new Set()
): unknown => {
  const resolved = derefSchema(schema, converter, visitedRefs);
  if (!resolved) {
    return '';
  }
  const { schema: node, visitedRefs: nextVisited } = resolved;

  if (Array.isArray(node.allOf) && node.allOf.length > 0) {
    if (depth >= MAX_BODY_DEPTH) {
      return {};
    }
    const merged: Record<string, unknown> = {};
    for (const member of node.allOf) {
      const memberRule = convertSchemaToBodyRule(member, converter, depth, nextVisited);
      if (isRecord(memberRule) && !('__one_of' in memberRule)) {
        mergeObjectRules(merged, memberRule);
      }
    }
    if (node.properties) {
      const ownProps = convertPropertiesToBodyRule(node.properties, converter, depth, nextVisited);
      mergeObjectRules(merged, ownProps);
    }
    return Object.keys(merged).length > 0 ? merged : {};
  }

  const unionBranches = node.oneOf ?? node.anyOf;
  if (Array.isArray(unionBranches) && unionBranches.length > 0) {
    const mergedObject: Record<string, unknown> = {};
    const scalarValues: Array<string | number | boolean> = [];
    let hasObjectBranch = false;
    let hasArrayBranch = false;
    let arrayRule: unknown;

    for (const branch of unionBranches) {
      const resolvedBranch = derefSchema(branch, converter, nextVisited);
      if (!resolvedBranch) {
        continue;
      }
      const { schema: branchSchema, visitedRefs: branchVisited } = resolvedBranch;
      const { scalars } = collectScalarValues(branchSchema, converter, branchVisited);
      if (scalars) {
        scalarValues.push(...scalars);
        continue;
      }
      if (
        branchSchema.type === 'object' ||
        branchSchema.properties ||
        branchSchema.allOf ||
        branchSchema.oneOf ||
        branchSchema.anyOf
      ) {
        const converted = convertSchemaToBodyRule(branchSchema, converter, depth, branchVisited);
        if (isRecord(converted) && !('__one_of' in converted)) {
          hasObjectBranch = true;
          mergeObjectRules(mergedObject, converted);
        } else if (isRecord(converted) && Array.isArray(converted.__one_of)) {
          scalarValues.push(...converted.__one_of.filter(isJsonScalar));
        }
        continue;
      }
      if (branchSchema.type === 'array') {
        hasArrayBranch = true;
        arrayRule ??= convertSchemaToBodyRule(branchSchema, converter, depth, branchVisited);
      }
    }

    if (hasObjectBranch) {
      return mergedObject;
    }
    if (scalarValues.length > 0) {
      return { __one_of: Array.from(new Set(scalarValues)) };
    }
    if (hasArrayBranch) {
      return arrayRule ?? [];
    }
    return '';
  }

  if (Array.isArray(node.enum) && node.enum.length > 0) {
    const scalars = Array.from(new Set(node.enum.filter(isJsonScalar)));
    if (scalars.length > 0) {
      return { __one_of: scalars };
    }
  }

  if (node.type === 'boolean') {
    return { __one_of: [true, false] };
  }

  if (node.type === 'array') {
    if (depth >= MAX_BODY_DEPTH) {
      return [];
    }
    const items = (node as OpenAPIV3.ArraySchemaObject).items;
    if (!items) {
      return [];
    }
    const itemRule = convertSchemaToBodyRule(items, converter, depth + 1, nextVisited);
    return itemRule !== undefined ? [itemRule] : [];
  }

  if (node.type === 'object' || node.properties) {
    if (depth >= MAX_BODY_DEPTH || !node.properties) {
      return {};
    }
    return convertPropertiesToBodyRule(node.properties, converter, depth, nextVisited);
  }

  if (node.type === 'number' || node.type === 'integer') {
    return 0;
  }

  return '';
};

const convertPropertiesToBodyRule = (
  properties: Record<string, OpenAPIV3.SchemaObject | OpenAPIV3.ReferenceObject>,
  converter: OasConverter,
  depth: number,
  visitedRefs: ReadonlySet<string>
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  for (const [propName, propSchema] of Object.entries(properties)) {
    result[propName] = convertSchemaToBodyRule(propSchema, converter, depth + 1, visitedRefs);
  }
  return result;
};

/**
 * Extracts path parameter enums, query parameters, and request body autocomplete
 * rules from a single registered route's validation schemas.
 */
export const extractRouteSchemas = (
  route: RouterRoute | VersionedRouterRoute,
  env: Env = { serverless: false }
): ExtractedRouteSchemas => {
  const validation = getRouteValidation(route);
  if (!validation) {
    return {};
  }

  const converter = new OasConverter(env, { onCollision: 'ignore' });
  const extracted: ExtractedRouteSchemas = {};

  if (validation.params) {
    const knownPathParams = getPathParameters(route.path);
    if (Object.keys(knownPathParams).length > 0) {
      const converted = converter.convertPathParameters(validation.params, knownPathParams);
      const pathParams: RegisteredRoutePathParameter[] = [];
      for (const param of converted) {
        if (param.in !== 'path') {
          continue;
        }
        const scalarInfo = collectScalarValues(param.schema, converter);
        if (
          !isPureBooleanResult(scalarInfo) &&
          scalarInfo.scalars &&
          scalarInfo.scalars.length > 0
        ) {
          pathParams.push({ name: param.name, options: scalarInfo.scalars.map(String) });
        }
      }
      if (pathParams.length > 0) {
        extracted.pathParams = pathParams;
      }
    }
  }

  if (validation.query) {
    const converted = converter.convertQuery(validation.query);
    const queryParams: RegisteredRouteQueryParameter[] = [];
    for (const param of converted) {
      if (param.in !== 'query') {
        continue;
      }
      const scalarInfo = collectScalarValues(param.schema, converter);
      if (isPureBooleanResult(scalarInfo)) {
        queryParams.push({ name: param.name, flag: true });
      } else if (scalarInfo.scalars && scalarInfo.scalars.length > 0) {
        queryParams.push({ name: param.name, options: scalarInfo.scalars.map(String) });
      } else {
        queryParams.push({ name: param.name });
      }
    }
    if (queryParams.length > 0) {
      extracted.queryParams = queryParams;
    }
  }

  if (validation.body) {
    const bodySchema = converter.convert(validation.body);
    const bodyRules = convertSchemaToBodyRule(bodySchema, converter, 0);
    if (isRecord(bodyRules) && !('__one_of' in bodyRules) && Object.keys(bodyRules).length > 0) {
      extracted.requestBody = bodyRules;
    }
  }

  return extracted;
};
