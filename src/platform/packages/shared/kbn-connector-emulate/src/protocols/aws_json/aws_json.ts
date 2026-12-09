/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractRequest, ContractResponse } from '../../contract/types';
import type { Violation, JsonSchema, OpenApiDocument } from '../../schema/types';
import { isRecord } from '../../schema/schema_walk';

/** Why the emulator rejected a request it routed, which awsJson answers with its own errors. */
export type AwsJsonRejection = 'unauthenticated' | 'invalid';

export type AwsJsonRoute =
  | { readonly operation: string; readonly request: ContractRequest }
  | { readonly response: ContractResponse; readonly violations: readonly Violation[] };

/** An AWS JSON RPC service, served through an OpenAPI document of its operations. */
export interface AwsJsonService {
  /**
   * An operation per AWS operation, at `POST /<Operation>` on the regional host: the
   * operations fixtures, recordings and `calls` refer to.
   */
  readonly document: OpenApiDocument;
  /** Whether a URL is on one of the service's regional hosts, all of which it answers. */
  readonly matches: (url: URL) => boolean;
  /**
   * The operation a request's `X-Amz-Target` names, with the request moved to the operation's
   * path; or, for requests AWS would reject before reaching an operation, its error.
   */
  readonly route: (request: ContractRequest) => AwsJsonRoute;
  /** The error AWS answers when the request lacks credentials or breaks the input shape. */
  readonly reject: (
    rejection: AwsJsonRejection,
    violations: readonly Violation[]
  ) => ContractResponse;
  /** The response with AWS's content type. */
  readonly toResponse: (response: ContractResponse) => ContractResponse;
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Marks an OpenAPI document of an awsJson service, which is served by `X-Amz-Target`. */
export const AWS_JSON_EXTENSION = 'x-amz-json';

/** What serving an awsJson document needs beyond its operations. */
export interface AwsJsonServiceInfo {
  /** The protocol version, `1.0` or `1.1`. */
  readonly version: string;
  /** The service shape's name, which `X-Amz-Target` starts with. */
  readonly targetPrefix: string;
  /** The first label of the regional host, such as `monitoring`. */
  readonly endpointPrefix: string;
}

const serviceInfoOf = (document: OpenApiDocument): AwsJsonServiceInfo | undefined => {
  const info = document[AWS_JSON_EXTENSION];
  return isRecord(info) &&
    typeof info.version === 'string' &&
    typeof info.targetPrefix === 'string' &&
    typeof info.endpointPrefix === 'string'
    ? {
        version: info.version,
        targetPrefix: info.targetPrefix,
        endpointPrefix: info.endpointPrefix,
      }
    : undefined;
};

/** Whether an OpenAPI document describes an awsJson service, by its `x-amz-json` extension. */
export const isAwsJsonDocument = (document: OpenApiDocument): boolean =>
  serviceInfoOf(document) !== undefined;

/**
 * Serves an OpenAPI document of an AWS JSON RPC service (`awsJson1_0` or `awsJson1_1`), such as
 * CloudWatch or CloudWatch Logs, marked with `x-amz-json`. Requests are `POST /` to a regional
 * host with the operation in `X-Amz-Target` (`<Service>.<Operation>`) and the input as a JSON
 * document by member name; the operations go through the emulator like OpenAPI ones, so their
 * input is validated and their output comes from fixtures, recordings or samples. Errors are
 * awsJson errors: `__type` and `message` in the body.
 */
export const createAwsJsonService = (document: OpenApiDocument): AwsJsonService => {
  const info = serviceInfoOf(document);
  if (!info) {
    throw new Error(`The document has no ${AWS_JSON_EXTENSION}, so it isn't an awsJson service`);
  }
  const { version, targetPrefix, endpointPrefix } = info;
  const protocol = `aws.protocols#awsJson${version.replace('.', '_')}`;
  const contentType = `application/x-amz-json-${version}`;
  // Operations with an `@endpoint` host prefix, such as `data.`, are served from a subdomain.
  const host = new RegExp(
    `^(?:[a-z0-9-]+\\.)*(${escapeRegExp(endpointPrefix)}\\.[a-z0-9-]+\\.amazonaws\\.com)$`
  );
  const { components: documentComponents, paths } = document;
  const components: Record<string, unknown> =
    isRecord(documentComponents) && isRecord(documentComponents.schemas)
      ? documentComponents.schemas
      : {};
  const operations = new Set(
    Object.keys(isRecord(paths) ? paths : {}).map((operationPath) => operationPath.slice(1))
  );

  const resolveSchema = (schema: unknown, depth = 0): JsonSchema => {
    if (!isRecord(schema) || depth > 32) {
      return {};
    }
    if (typeof schema.$ref === 'string') {
      return resolveSchema(components[schema.$ref.split('/').pop() ?? ''], depth + 1);
    }
    return Array.isArray(schema.allOf) && schema.allOf.length === 1
      ? resolveSchema(schema.allOf[0], depth + 1)
      : schema;
  };

  // Servers treat null structure and union members as absent. Nulls in lists, sparse maps and
  // documents are values, and stay.
  const withoutNulls = (value: unknown, schema: unknown): unknown => {
    const target = resolveSchema(schema);
    if (Array.isArray(value)) {
      return value.map((item) => withoutNulls(item, target.items));
    }
    if (!isRecord(value)) {
      return value;
    }
    const variants = Array.isArray(target.oneOf)
      ? target.oneOf.map((variant) => resolveSchema(variant))
      : [];
    const isStructure = isRecord(target.properties) || variants.length > 0;
    const properties: Record<string, unknown> = isRecord(target.properties)
      ? target.properties
      : Object.assign({}, ...variants.map(({ properties: own }) => (isRecord(own) ? own : {})));
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, member]) =>
        isStructure
          ? member === null
            ? []
            : [[key, withoutNulls(member, properties[key])]]
          : [[key, withoutNulls(member, target.additionalProperties)]]
      )
    );
  };

  const error = (
    statusCode: number,
    type: string,
    violations: readonly Violation[]
  ): ContractResponse => ({
    statusCode,
    headers: { 'content-type': contentType },
    body: { __type: type, message: violations.map(({ message }) => message).join('; ') },
  });

  const rejected = (statusCode: number, type: string, path: string, message: string) => {
    const violations = [{ path: [path], code: type, message }];
    return { response: error(statusCode, type, violations), violations };
  };

  return {
    document,
    matches: (url) => host.test(url.hostname),
    route: (request) => {
      const { method, url, headers, body } = request;
      if (url.pathname !== '/') {
        return rejected(
          404,
          'UnknownOperationException',
          'path',
          `${protocol} requests are sent to /, not ${url.pathname}`
        );
      }
      if (method !== 'post') {
        return rejected(
          405,
          'UnknownOperationException',
          'method',
          `${protocol} requests use POST, not ${method.toUpperCase()}`
        );
      }
      // Parameters such as `charset` are ignored. CloudWatch's connector sends `application/json`
      // with `Content-Encoding: amz-1.0`, the legacy form of the protocol, which AWS accepts.
      const mediaType = (headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (mediaType !== contentType && mediaType !== 'application/json') {
        return rejected(
          400,
          'SerializationException',
          'content-type',
          `Expected Content-Type ${contentType}, not ${mediaType || 'none'}`
        );
      }
      const [prefix, name = ''] = (headers['x-amz-target'] ?? '').split(/\.(?=[^.]*$)/);
      if (prefix !== targetPrefix || !operations.has(name)) {
        return rejected(
          400,
          'UnknownOperationException',
          'x-amz-target',
          `X-Amz-Target ${
            headers['x-amz-target'] ?? '(none)'
          } names no operation; expected ${targetPrefix}.<Operation>`
        );
      }
      if (typeof body === 'string') {
        return rejected(400, 'SerializationException', 'body', 'The request body is not JSON');
      }
      // The document serves each operation at its path on the regional host.
      const routed = new URL(url);
      routed.hostname = host.exec(url.hostname)?.[1] ?? url.hostname;
      routed.pathname = `/${name}`;
      return {
        operation: name,
        request: {
          ...request,
          url: routed,
          body: withoutNulls(body, components[`${name}RequestContent`]),
        },
      };
    },
    reject: (rejection, violations) =>
      rejection === 'unauthenticated'
        ? error(403, 'MissingAuthenticationTokenException', violations)
        : error(400, 'ValidationException', violations),
    toResponse: (response) => {
      const current = response.headers?.['content-type'];
      return current === undefined || /^application\/json\b/.test(current)
        ? { ...response, headers: { ...response.headers, 'content-type': contentType } }
        : response;
    },
  };
};
