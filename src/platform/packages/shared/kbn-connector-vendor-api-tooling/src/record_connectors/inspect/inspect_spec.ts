/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { OpenApiDocument } from '../../emulator/schema/types';
import type { JsonObject } from '../../emulator/schema/json_tree';
import {
  getAtTokens,
  localRefToPointer,
  resolveLocalObject,
  resolvePathItem,
  toTokens,
} from '../../emulator/schema/json_tree';
import {
  HTTP_METHODS,
  pathItemEntries,
  pathItemOf,
} from '../../emulator/protocols/openapi/openapi_paths';
import { assessPagination } from '../record/propose_pagination';
import { operationLabel } from '../../shared/common/matched_operation';
import { isRecord } from '../../emulator/schema/schema_walk';

const DESCRIPTION_LENGTH = 200;

// Objects whose keys are property names, not schema keywords.
const SCHEMA_NAME_MAPS = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
]);
// Values that are data, so they are copied as they are.
const SCHEMA_LITERALS = new Set(['enum', 'const', 'default', 'required']);
const SCHEMA_DROPPED = new Set(['example', 'examples', 'externalDocs', 'xml', 'title']);

export interface OperationSummary {
  readonly method: string;
  readonly path: string;
  readonly operationId?: string;
  readonly summary?: string;
  readonly deprecated?: boolean;
}

export interface DescribeOperationOptions {
  /** How many `$ref`s deep schemas are inlined; deeper and recursive refs stay `$ref`s. */
  readonly depth?: number;
}

const shorten = (text: unknown): string | undefined => {
  if (typeof text !== 'string') {
    return undefined;
  }
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > DESCRIPTION_LENGTH ? `${flat.slice(0, DESCRIPTION_LENGTH - 1)}…` : flat;
};

const withoutUndefined = (value: Record<string, unknown>): JsonObject =>
  Object.fromEntries(Object.entries(value).filter(([, child]) => child !== undefined));

const omit = (value: JsonObject, keys: readonly string[]): JsonObject =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

const inlineSchema = (
  document: OpenApiDocument,
  schema: unknown,
  depth: number,
  seen: readonly string[] = []
): unknown => {
  if (Array.isArray(schema)) {
    return schema.map((item) => inlineSchema(document, item, depth, seen));
  }
  if (!isRecord(schema)) {
    return schema;
  }
  const { $ref, ...siblings } = schema;
  if (typeof $ref === 'string') {
    const pointer = localRefToPointer($ref);
    const target = pointer === undefined ? undefined : getAtTokens(document, toTokens(pointer));
    if (depth <= 0 || seen.includes($ref) || !isRecord(target)) {
      return schema;
    }
    const inlined = inlineSchema(document, target, depth - 1, [...seen, $ref]);
    return Object.keys(siblings).length === 0
      ? inlined
      : {
          ...(inlined as JsonObject),
          ...(inlineSchema(document, siblings, depth, seen) as JsonObject),
        };
  }
  const result: JsonObject = {};
  for (const [key, child] of Object.entries(schema)) {
    if (SCHEMA_DROPPED.has(key) || key.startsWith('x-')) {
      continue;
    }
    if (key === 'description') {
      result[key] = shorten(child);
    } else if (SCHEMA_LITERALS.has(key)) {
      result[key] = child;
    } else if (SCHEMA_NAME_MAPS.has(key) && isRecord(child)) {
      result[key] = Object.fromEntries(
        Object.entries(child).map(([name, value]) => [
          name,
          inlineSchema(document, value, depth, seen),
        ])
      );
    } else {
      result[key] = inlineSchema(document, child, depth, seen);
    }
  }
  return result;
};

const describeContent = (document: OpenApiDocument, content: unknown, depth: number) =>
  isRecord(content)
    ? Object.fromEntries(
        Object.entries(content).map(([mediaType, value]) => [
          mediaType,
          inlineSchema(document, resolveLocalObject(document, value).schema, depth),
        ])
      )
    : undefined;

const DEFAULT_STYLE: Readonly<Record<string, string>> = {
  query: 'form',
  cookie: 'form',
  path: 'simple',
  header: 'simple',
};

const describeParameters = (
  document: OpenApiDocument,
  pathItem: JsonObject,
  operation: JsonObject,
  depth: number
): JsonObject[] => {
  const byKey = new Map<string, JsonObject>();
  for (const list of [pathItem.parameters, operation.parameters]) {
    for (const entry of Array.isArray(list) ? list : []) {
      const parameter = resolveLocalObject(document, entry);
      byKey.set(`${parameter.in}:${parameter.name}`, parameter);
    }
  }
  return [...byKey.values()].map((parameter) => {
    const location = String(parameter.in);
    const style = typeof parameter.style === 'string' ? parameter.style : DEFAULT_STYLE[location];
    return withoutUndefined({
      name: parameter.name,
      in: location,
      required: location === 'path' ? true : parameter.required === true,
      description: shorten(parameter.description),
      deprecated: parameter.deprecated === true ? true : undefined,
      ...(parameter.content === undefined
        ? {
            style,
            explode: typeof parameter.explode === 'boolean' ? parameter.explode : style === 'form',
            schema: inlineSchema(document, parameter.schema, depth),
          }
        : { content: describeContent(document, parameter.content, depth) }),
    });
  });
};

const isSuccess = (status: string) => /^[23]/.test(status) || status === 'default';

const describeResponses = (document: OpenApiDocument, responses: unknown, depth: number) =>
  Object.fromEntries(
    Object.entries(isRecord(responses) ? responses : {}).map(([status, value]) => {
      const response = resolveLocalObject(document, value);
      const content = isRecord(response.content) ? response.content : {};
      return [
        status,
        withoutUndefined({
          description: shorten(response.description),
          ...(isSuccess(status)
            ? { content: describeContent(document, content, depth) }
            : { contentTypes: Object.keys(content).length ? Object.keys(content) : undefined }),
        }),
      ];
    })
  );

const describeSecurity = (document: OpenApiDocument, operation: JsonObject) => {
  const requirements = operation.security ?? document.security;
  if (!Array.isArray(requirements)) {
    return undefined;
  }
  const schemes = resolveLocalObject(
    document,
    getAtTokens(document, ['components', 'securitySchemes'])
  );
  const used = new Set(requirements.flatMap((r) => (isRecord(r) ? Object.keys(r) : [])));
  return {
    // Alternatives: any one requirement object satisfies the operation.
    requirements,
    schemes: Object.fromEntries(
      [...used].map((name) => {
        const scheme = resolveLocalObject(document, schemes[name]);
        const { flows } = scheme;
        return [
          name,
          withoutUndefined({
            ...omit(scheme, ['description', 'flows']),
            // Scope descriptions are left out; the requirements name the scopes needed.
            flows: isRecord(flows)
              ? Object.fromEntries(
                  Object.entries(flows).map(([flow, value]) => [
                    flow,
                    omit(resolveLocalObject(document, value), ['scopes']),
                  ])
                )
              : undefined,
          }),
        ];
      })
    ),
  };
};

const describeServers = (servers: unknown) =>
  Array.isArray(servers)
    ? servers.filter(isRecord).map(({ url, variables }) =>
        withoutUndefined({
          url,
          variables: isRecord(variables)
            ? Object.fromEntries(
                Object.entries(variables).map(([name, variable]) => [
                  name,
                  isRecord(variable)
                    ? withoutUndefined({ default: variable.default, enum: variable.enum })
                    : variable,
                ])
              )
            : undefined,
        })
      )
    : undefined;

/** Lists every operation in an OpenAPI 3.x document, in document order. */
export const listOperations = (document: OpenApiDocument): OperationSummary[] => {
  return pathItemEntries(document).flatMap(([path, value]) => {
    const pathItem = resolveLocalObject(document, resolvePathItem(document, value));
    return HTTP_METHODS.flatMap((method) => {
      const operation = pathItem[method];
      if (!isRecord(operation)) {
        return [];
      }
      const { operationId } = operation;
      const summary = shorten(operation.summary ?? operation.description);
      const summaryEntry: OperationSummary = {
        method,
        path,
        ...(typeof operationId === 'string' ? { operationId } : {}),
        ...(summary === undefined ? {} : { summary }),
        ...(operation.deprecated === true ? { deprecated: true } : {}),
      };
      return [summaryEntry];
    });
  });
};

const withoutParameterNames = (path: string) => path.replace(/\{[^}]*\}/g, '{}');

/**
 * Finds an operation by `METHOD /path` or by `operationId`. Path parameter names don't need
 * to match the spec's: `GET /repos/{o}/{r}` finds `GET /repos/{owner}/{repo}`.
 */
export const findOperation = (
  document: OpenApiDocument,
  query: string
): OperationSummary | undefined => {
  const operations = listOperations(document);
  const [first, ...rest] = query.trim().split(/\s+/);
  if (rest.length === 0) {
    return operations.find(({ operationId }) => operationId === first);
  }
  const method = first.toLowerCase();
  const path = rest.join('');
  return (
    operations.find((operation) => operation.method === method && operation.path === path) ??
    operations.find(
      (operation) =>
        operation.method === method &&
        withoutParameterNames(operation.path) === withoutParameterNames(path)
    )
  );
};

/**
 * Describes one operation for writing a connector action against it: its servers, security,
 * parameters with their effective `style`/`explode`, request body and success response
 * schemas with `$ref`s inlined, and how it pages. Examples and `x-` extensions are left out
 * and descriptions shortened, so the result stays readable for large specs.
 */
export const describeOperation = (
  document: OpenApiDocument,
  { method, path }: { readonly method: string; readonly path: string },
  { depth = 4 }: DescribeOperationOptions = {}
): JsonObject | undefined => {
  const pathItem = pathItemOf(document, path) ?? {};
  const operation = pathItem[method];
  if (!isRecord(operation)) {
    return undefined;
  }
  const requestBody = resolveLocalObject(document, operation.requestBody);
  const pagination = assessPagination(document as JsonObject, { method, path });
  return withoutUndefined({
    operation: operationLabel({ method, path }),
    operationId: operation.operationId,
    summary: shorten(operation.summary),
    description: shorten(operation.description),
    deprecated: operation.deprecated === true ? true : undefined,
    servers: describeServers(operation.servers ?? pathItem.servers ?? document.servers),
    security: describeSecurity(document, operation),
    parameters: describeParameters(document, pathItem, operation, depth),
    requestBody:
      operation.requestBody === undefined
        ? undefined
        : withoutUndefined({
            required: requestBody.required === true,
            content: describeContent(document, requestBody.content, depth),
          }),
    responses: describeResponses(document, operation.responses, depth),
    pagination: pagination.listLike
      ? withoutUndefined({
          reason: pagination.reason,
          proposal: pagination.proposal?.pagination,
          basis: pagination.proposal?.basis,
        })
      : undefined,
  });
};
