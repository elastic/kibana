/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractSpec, OpenApiDocument, SpecSchema } from '../../emulator/schema/types';
import type { JsonObject } from '../../emulator/schema/json_tree';
import { resolvePathItem, toPointer } from '../../emulator/schema/json_tree';
import { isRecord } from '../../emulator/schema/schema_walk';
import { isHttpMethod } from '../../emulator/protocols/openapi/openapi_paths';
import { getDialect } from '../../emulator/protocols/openapi/load_operations';

/**
 * Where an OpenAPI document describes the requests its vendor sends: `webhooks` from 3.1 on, and
 * GitHub's `x-webhooks` in its 3.0 descriptions.
 */
export const WEBHOOK_MAPS = ['webhooks', 'x-webhooks'] as const;

type WebhookMap = (typeof WEBHOOK_MAPS)[number];

/** A webhook an event fixture is a request of: its name in a source's webhooks. */
export interface WebhookRef {
  readonly source: string;
  readonly name: string;
}

interface FoundWebhook {
  readonly map: WebhookMap;
  readonly method: string;
  /** The operation describing the request, with refs to path items resolved. */
  readonly operation: JsonObject;
}

const webhooksOf = (document: OpenApiDocument, map: WebhookMap): JsonObject | undefined => {
  const webhooks = document[map];
  return isRecord(webhooks) ? webhooks : undefined;
};

const findIn = (
  document: OpenApiDocument,
  map: WebhookMap,
  name: string
): FoundWebhook | undefined => {
  const webhooks = webhooksOf(document, map);
  const item =
    webhooks && Object.hasOwn(webhooks, name)
      ? resolvePathItem(document, webhooks[name])
      : undefined;
  const entry = isRecord(item)
    ? Object.entries(item).find(([key, value]) => isHttpMethod(key) && isRecord(value))
    : undefined;
  return entry && isRecord(entry[1]) ? { map, method: entry[0], operation: entry[1] } : undefined;
};

/** The webhook of this name in a document, if it describes one. */
export const findWebhook = (document: OpenApiDocument, name: string): FoundWebhook | undefined =>
  WEBHOOK_MAPS.map((map) => findIn(document, map, name)).find((found) => found !== undefined);

/** The webhooks of these names, as the document has them, under the key it has them under. */
export const pickWebhooks = (
  document: OpenApiDocument,
  names: readonly string[]
): Partial<Record<WebhookMap, JsonObject>> => {
  const picked: Partial<Record<WebhookMap, JsonObject>> = {};
  for (const map of WEBHOOK_MAPS) {
    const webhooks = webhooksOf(document, map);
    const kept = names.filter((name) => webhooks !== undefined && Object.hasOwn(webhooks, name));
    if (webhooks && kept.length > 0) {
      picked[map] = Object.fromEntries([...kept].sort().map((name) => [name, webhooks[name]]));
    }
  }
  return picked;
};

/**
 * The schema of a webhook's body for a content type, falling back to JSON, with the spec to
 * validate or sample it in; undefined when the document describes no such body.
 */
export const webhookBodyOf = (
  document: OpenApiDocument,
  name: string,
  contentType = 'application/json'
): { readonly spec: ContractSpec; readonly schema: SpecSchema } | undefined => {
  const found = findWebhook(document, name);
  const { requestBody } = found?.operation ?? {};
  const content = isRecord(requestBody) && isRecord(requestBody.content) ? requestBody.content : {};
  const mediaType = [contentType, 'application/json'].find(
    (type) => isRecord(content[type]) && (content[type] as JsonObject).schema !== undefined
  );
  if (found === undefined || mediaType === undefined) {
    return undefined;
  }
  const { schema } = content[mediaType] as JsonObject;
  return {
    spec: { document, dialect: getDialect(document) },
    schema: {
      // The webhook's own location; a body referenced from a path item is validated in place.
      pointer: toPointer([
        found.map,
        name,
        found.method,
        'requestBody',
        'content',
        mediaType,
        'schema',
      ]),
      schema: schema as SpecSchema['schema'],
    },
  };
};

/** The path a webhook stands at in `webhooksAsOperations`, such as `/x-webhooks/issues-opened`. */
export const webhookPath = (map: string, name: string): string => `/${map}/${name}`;

/** Whether an operation label, such as `POST /x-webhooks/issues-opened`, names a webhook. */
export const isWebhookOperation = (operation: string | undefined): boolean =>
  WEBHOOK_MAPS.some((map) => operation?.split(' ')[1]?.startsWith(webhookPath(map, '')) === true);

/**
 * The document with each webhook as an operation that answers its body, for tools that only read
 * paths, such as `oasdiff`: a change to what the vendor sends is then a change to what the
 * connector reads, as with a response. The document itself is returned when it has no webhooks.
 */
export const webhooksAsOperations = (document: OpenApiDocument): OpenApiDocument => {
  const operations: JsonObject = {};
  for (const map of WEBHOOK_MAPS) {
    for (const name of Object.keys(webhooksOf(document, map) ?? {})) {
      const { method, operation } = findIn(document, map, name) ?? {};
      const { requestBody } = operation ?? {};
      if (method !== undefined && isRecord(requestBody)) {
        operations[webhookPath(map, name)] = {
          [method]: { responses: { '200': { description: '', content: requestBody.content } } },
        };
      }
    }
  }
  if (Object.keys(operations).length === 0) {
    return document;
  }
  const { paths } = document;
  return { ...document, paths: { ...(isRecord(paths) ? paths : {}), ...operations } };
};
