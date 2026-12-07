/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ConnectorSpec } from '../../connector_spec';
import { VENDOR } from './constants';

type JsonObject = Record<string, unknown>;

export const objectOrEmpty = (value: unknown): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};

/** The tenant origin of the configured tenant URL (the config schema accepts only an https goskope.com host). */
const tenantOrigin = (ctx: ActionContext): string => new URL(String(ctx.config?.tenantUrl)).origin;

/** The absolute URL of a path on the tenant. */
export const apiUrl = (ctx: ActionContext, path: string): string => `${tenantOrigin(ctx)}${path}`;

/** Keeps only the values the caller gave, so an omitted input is not sent. */
export const defined = (values: Record<string, unknown>): JsonObject =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

/** A value quoted for a Netskope query, with backslashes and single quotes escaped. */
export const quote = (value: string): string =>
  `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/** Joins query clauses with `and`; a caller query is wrapped in parentheses. */
export const joinQuery = (
  filters: Array<string | undefined>,
  callerQuery?: string
): string | undefined => {
  const clauses = [
    ...(callerQuery ? [`(${callerQuery})`] : []),
    ...filters.filter((clause): clause is string => !!clause),
  ];
  return clauses.length > 0 ? clauses.join(' and ') : undefined;
};

/**
 * Netskope answers a failed datasearch with HTTP 200 and status.execution FAILED: throw it with the
 * status code and message Netskope reports.
 */
export const checkDatasearch = (action: string, data: unknown): unknown => {
  const status = objectOrEmpty(objectOrEmpty(data).status);
  if (String(status.execution).toUpperCase() === 'FAILED') {
    throw new Error(
      `${VENDOR} ${action} failed (status ${String(status.status_code ?? 'unknown')}): ${String(
        status.message ?? 'no message'
      )}`
    );
  }
  return data;
};

/** Longest part of a Netskope error body kept in an error message. */
const ERROR_DETAIL_MAX = 300;

/** The JSON object in a text, or undefined when the text is not one. */
const parseObject = (text: string): JsonObject | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : undefined;
  } catch {
    return undefined;
  }
};

/** A JSON object body that arrives as text or bytes, parsed (also after a prefix); other text as is. */
const parsedBody = (raw: unknown): unknown => {
  const data = ArrayBuffer.isView(raw) ? new TextDecoder().decode(raw) : raw;
  if (typeof data !== 'string') return data;
  const start = data.indexOf('{');
  return parseObject(data) ?? (start > 0 ? parseObject(data.slice(start)) : undefined) ?? data;
};

const MESSAGE_FIELD = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const JSON_ESCAPES: Record<string, string> = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };

/**
 * The `message` string of a body that is not valid JSON as a whole (the incidents endpoint's 404
 * arrives so), preferring the one inside `status`, with its JSON escapes undone.
 */
const messageInText = (text: string): string | undefined => {
  const status = /"status"\s*:\s*\{/.exec(text);
  const match =
    (status ? MESSAGE_FIELD.exec(text.slice(status.index)) : null) ?? MESSAGE_FIELD.exec(text);
  return match?.[1].replace(/\\(?:u([0-9a-fA-F]{4})|(.))/g, (_, hex?: string, char?: string) =>
    hex ? String.fromCharCode(parseInt(hex, 16)) : (JSON_ESCAPES[char ?? ''] ?? char ?? '')
  );
};

/**
 * The message of a Netskope error body (`message`, `error`, `errors`, `status.message`, or `result`
 * with `ok` 0 as the incidents endpoint answers), or its text.
 */
const errorDetail = (raw: unknown): string | undefined => {
  const data = parsedBody(raw);
  if (typeof data === 'string') return messageInText(data) || data;
  const body = objectOrEmpty(data);
  const errors = Array.isArray(body.errors)
    ? body.errors.map((item) => (typeof item === 'string' ? item : objectOrEmpty(item).message))
    : [];
  const detail = [
    body.message,
    body.error,
    errors.filter((item): item is string => typeof item === 'string').join('; '),
    objectOrEmpty(body.status).message,
    body.ok === 0 ? body.result : undefined,
  ].find((value): value is string => typeof value === 'string' && value.trim() !== '');
  return detail ?? (Object.keys(body).length > 0 ? JSON.stringify(body) : undefined);
};

/** A detail that is still JSON-looking text gives its `message` field when it has one. */
const readableDetail = (detail: string): string =>
  /^[[{]/.test(detail.trim()) ? messageInText(detail) || detail : detail;

/** Errors that vendorError built; they already carry Netskope's message and are not wrapped again. */
const builtErrors = new WeakSet<object>();

/**
 * Throws an HTTP error again with the action, the status and Netskope's message from the response
 * body, or else from the error text. The status and headers stay on error.response for the
 * platform's retry handling. `failed` says what went wrong (default "failed").
 */
export const vendorError = (action: string, error: unknown, failed = 'failed'): unknown => {
  const response = (error as { response?: { status?: unknown; headers?: unknown; data?: unknown } })
    ?.response;
  if (typeof response?.status !== 'number' || builtErrors.has(error as object)) return error;
  const detail =
    [errorDetail(response.data), error instanceof Error ? errorDetail(error.message) : undefined]
      .map((value) => value && readableDetail(value).replace(/\s+/g, ' ').trim())
      .find((value) => !!value) || 'no message';
  const built = Object.assign(
    new Error(
      `${VENDOR} ${action} ${failed} (status ${response.status}): ${detail.slice(0, ERROR_DETAIL_MAX)}`
    ),
    { response: { status: response.status, headers: response.headers ?? {} } }
  );
  builtErrors.add(built);
  return built;
};

/** Wraps every action handler so a failed request carries Netskope's error message. */
export const withVendorErrors = (actions: ConnectorSpec['actions']): ConnectorSpec['actions'] =>
  Object.fromEntries(
    Object.entries(actions).map(([name, action]) => [
      name,
      {
        ...action,
        handler: async (ctx: ActionContext, input: unknown) => {
          try {
            return await action.handler(ctx, input);
          } catch (error) {
            throw vendorError(name, error);
          }
        },
      },
    ])
  );
