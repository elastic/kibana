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
import { defineEndpoints, serverUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

export const ENDPOINTS = defineEndpoints(endpointsJson);

// Letters, digits and hyphens; no leading or trailing hyphen (DNS label rules).
export const SUBDOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** `https://{subdomain}.onelogin.com`, the API host of the configured OneLogin account. */
export const getBaseUrl = (ctx: ActionContext): string =>
  serverUrl(ENDPOINTS, 'api', { subdomain: String(ctx.config?.subdomain) });

/** The absolute URL of an API path, for example `/api/2/users`. */
export const apiUrl = (ctx: ActionContext, path: string): string => `${getBaseUrl(ctx)}${path}`;

export const userPath = (userId: number, suffix = ''): string =>
  `/api/2/users/${encodeURIComponent(String(userId))}${suffix}`;

export const userPathV1 = (userId: number, suffix: string): string =>
  `/api/1/users/${encodeURIComponent(String(userId))}${suffix}`;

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
