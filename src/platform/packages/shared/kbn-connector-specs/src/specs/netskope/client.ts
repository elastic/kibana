/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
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

/** Longest part of a Netskope error message kept. */
const ERROR_DETAIL_MAX = 300;

/** A `"message":"..."` field in a text (the incidents 404 arrives as JSON text in error.message). */
const MESSAGE_IN_TEXT = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/;

/**
 * Sets the message of a failed request to the action, the HTTP status and Netskope's message, and
 * throws the same error, so error.response stays for the platform. `failed` says what went wrong.
 */
export const vendorError =
  (action: string, failed = 'failed') =>
  (error: unknown): never => {
    const err = error as AxiosError;
    if (err instanceof Error && typeof err.response?.status === 'number') {
      const data = err.response.data;
      const body = objectOrEmpty(data);
      const text = typeof data === 'string' && data.trim() !== '' ? data : err.message;
      const detail =
        [body.message, objectOrEmpty(body.status).message, body.ok === 0 ? body.result : undefined]
          .map((value) => (typeof value === 'string' ? value.trim() : ''))
          .find((value) => value !== '') ??
        (MESSAGE_IN_TEXT.exec(text)?.[1] || text);
      err.message = `${VENDOR} ${action} ${failed} (status ${err.response.status}): ${detail
        .trim()
        .slice(0, ERROR_DETAIL_MAX)}`;
    }
    throw error;
  };
