/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActionScope, AuthTypeDef, ConnectorMetadata } from '@kbn/connector-specs';
import { z, lazySchema } from '@kbn/zod/v4';

export interface DeclarativeConnectorIcon {
  path: string;
  contentHash: string;
}

export type DeclarativeConnectorMetadata = Omit<ConnectorMetadata, 'id' | 'icon'> & {
  icon?: DeclarativeConnectorIcon;
};

export const declarativeFieldMetaSchema = lazySchema(() =>
  z
    .object({
      label: z.string().optional(),
      placeholder: z.string().optional(),
      helpText: z.string().optional(),
      hidden: z.boolean().optional(),
      validate: z.object({ allowedHosts: z.boolean().optional() }).strict().optional(),
    })
    .strict()
);

export type DeclarativeFieldMeta = z.infer<typeof declarativeFieldMetaSchema>;

/** Properties that count as given only when all of them are set. */
export interface DeclarativeRequiredGroup {
  required: string[];
}

export interface DeclarativeJsonSchema {
  type: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  properties?: Record<string, DeclarativeJsonSchema>;
  required?: string[];
  items?: DeclarativeJsonSchema;
  format?: 'uri' | 'ipv4' | 'date-time';
  description?: string;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  /** An RE2 pattern, so without lookaround or backreferences. */
  pattern?: string;
  minItems?: number;
  maxItems?: number;
  /** Limited to which properties of an object must be given: exactly one group. */
  oneOf?: DeclarativeRequiredGroup[];
  /** Like `oneOf`, but at least one group. */
  anyOf?: DeclarativeRequiredGroup[];
  enum?: Array<string | number | boolean>;
  additionalProperties?: boolean;
  meta?: DeclarativeFieldMeta;
}

export type DeclarativeTemplateRoot = 'input' | 'config';

export type DeclarativeHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * When a JSON response with a success status reports a failure. Without `equals` or `notEquals`, a
 * value at `path` other than null is a failure.
 */
export interface DeclarativeErrorWhen {
  path: string;
  equals?: string | number | boolean;
  notEquals?: string | number | boolean;
  /** Where the vendor's message is. */
  messagePath?: string;
}

/**
 * Follows the vendor's next link and joins the pages. The link is read from the response body
 * (`nextLink`, a path) or from a header (`linkHeader`, its name), and must keep the origin of the
 * first request.
 */
export interface DeclarativePaginate {
  nextLink?: string;
  linkHeader?: string;
  maxPages: number;
}

export interface DeclarativeResponseMapping {
  /** How the body is read: `json` when left out. `binary` returns it as base64. */
  type?: 'json' | 'text' | 'binary';
  dataPath?: string;
  outputKey?: string;
  linkHeader?: { header?: string; outputKey: string };
  errorWhen?: DeclarativeErrorWhen;
  paginate?: DeclarativePaginate;
}

export interface DeclarativeRequest {
  method: DeclarativeHttpMethod;
  url?: string;
  baseUrl?: string;
  path?: string;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  body?: unknown;
  bodyType?: 'json' | 'form' | 'text';
  response?: DeclarativeResponseMapping;
}

/**
 * Chooses a request variant from the inputs and config. Every listed path must be set (`set`) or
 * unset (`unset`); a path is set unless its value is undefined, so null counts as set.
 */
export interface DeclarativeRequestWhen {
  set?: string[];
  unset?: string[];
}

export type DeclarativeRequestVariant = DeclarativeRequest & { when?: DeclarativeRequestWhen };

export interface DeclarativeAction {
  description?: string;
  isTool?: boolean;
  scope?: ActionScope;
  input: DeclarativeJsonSchema;
  /** One request, or request variants of which the first whose `when` matches is sent. */
  request: DeclarativeRequest | DeclarativeRequestVariant[];
}

export interface DeclarativeConnectorSpec {
  schemaVersion: number;
  id: string;
  version: string;
  metadata: DeclarativeConnectorMetadata;
  config: DeclarativeJsonSchema;
  auth: { types: AuthTypeDef[] };
  actions: Record<string, DeclarativeAction>;
  test: { description?: string; request: DeclarativeRequest };
}

/** Thrown by the declarative connector parser. One message, no cause chain. */
export class DeclarativeConnectorSpecError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeclarativeConnectorSpecError';
  }
}
