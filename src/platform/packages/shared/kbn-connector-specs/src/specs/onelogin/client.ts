/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';

// Letters, digits and hyphens; no leading or trailing hyphen (DNS label rules).
export const SUBDOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** `https://{subdomain}.onelogin.com`, the API host of the configured OneLogin account. */
export const getBaseUrl = (ctx: ActionContext): string => {
  const subdomain = String(ctx.config?.subdomain ?? '')
    .trim()
    .toLowerCase();
  if (!SUBDOMAIN_PATTERN.test(subdomain)) {
    throw new Error(
      'OneLogin subdomain must contain only letters, digits and hyphens, for example acme for https://acme.onelogin.com.'
    );
  }
  return `https://${subdomain}.onelogin.com`;
};

/** The absolute URL of an API path, for example `/api/2/users`. */
export const apiUrl = (ctx: ActionContext, path: string): string => `${getBaseUrl(ctx)}${path}`;

export const userPath = (userId: number, suffix = ''): string =>
  `/api/2/users/${encodeURIComponent(String(userId))}${suffix}`;

export const userPathV1 = (userId: number, suffix: string): string =>
  `/api/1/users/${encodeURIComponent(String(userId))}${suffix}`;

/** Reads a response header from an AxiosHeaders instance or a plain object. */
export const getHeader = (headers: unknown, name: string): string | undefined => {
  if (!headers || typeof headers !== 'object') {
    return undefined;
  }
  const getter = (headers as { get?: unknown }).get;
  const value =
    typeof getter === 'function'
      ? getter.call(headers, name)
      : Object.entries(headers as Record<string, unknown>).find(
          ([key]) => key.toLowerCase() === name.toLowerCase()
        )?.[1];
  return value === undefined || value === null || value === '' ? undefined : String(value);
};

/**
 * Adds OneLogin's own error text to a failed request and rethrows the same error, so its HTTP
 * status is kept. API v2 sends `{ message }`, API v1 sends `{ status: { message } }`.
 */
export const withVendorMessage = (error: unknown): never => {
  if (isAxiosError(error)) {
    const data = error.response?.data as
      | { message?: unknown; status?: { message?: unknown } }
      | undefined;
    const text = typeof data?.message === 'string' ? data.message : data?.status?.message;
    if (typeof text === 'string' && text.trim() !== '') {
      error.message = `${error.message}: ${text.trim()}`;
    }
  }
  throw error;
};

/** API v1 can answer 200 with `status.error: true`; that is a failure, not a success. */
export const assertV1Success = (data: unknown): string => {
  const status = (data as { status?: { error?: unknown; code?: unknown; message?: unknown } })
    ?.status;
  if (status?.error === true) {
    throw new Error(`OneLogin rejected the request (${status.code}): ${status.message}`);
  }
  return typeof status?.message === 'string' && status.message !== '' ? status.message : 'Success';
};
