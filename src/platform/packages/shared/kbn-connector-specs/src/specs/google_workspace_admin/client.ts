/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { Method } from 'axios';
import type { ActionContext } from '../../connector_spec';

/** Admin SDK host. Every Directory API and Reports API route sits below it. */
export const API_URL = 'https://admin.googleapis.com';
export const DIRECTORY_PATH = '/admin/directory/v1';
export const REPORTS_PATH = '/admin/reports/v1';

/** Per-request timeout, lowered to the Actions timeout when that one is shorter. */
export const REQUEST_TIMEOUT_MS = 30_000;

/** The smaller of the connector's own timeout and the configured Actions timeout, when one is set. */
export const effectiveTimeout = (configuredMs: unknown): number =>
  typeof configuredMs === 'number' && configuredMs > 0
    ? Math.min(REQUEST_TIMEOUT_MS, configuredMs)
    : REQUEST_TIMEOUT_MS;

/**
 * A failed Admin SDK call: Google's message with the HTTP status. The response stays on the error,
 * so the actions executor reads its status and Retry-After.
 */
export class GoogleWorkspaceApiError extends Error {
  constructor(
    message: string,
    public readonly response: { status: number; headers: unknown }
  ) {
    super(message);
    this.name = 'GoogleWorkspaceApiError';
  }
}

export interface GoogleRequestOptions {
  method: Method;
  /** Path below the API URL, starting with "/". Every interpolated value must already be encoded. */
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: unknown;
}

/**
 * Fails an action before it reaches Google when the connector uses Elastic managed authentication
 * (EARS), whose scopes are pinned to read-only Google scopes: the actions that change data and the
 * reads that need admin.directory.user.security (it has no read-only scope) would get HTTP 403.
 */
export const assertWriteCapableAuth = (ctx: ActionContext, action: string): void => {
  if (ctx.secrets?.authType === 'ears') {
    throw new Error(
      `${action} is not available on a Google Workspace Admin connector that uses Elastic managed ` +
        `authentication, which is limited to read-only access. Create a Google Workspace Admin ` +
        `connector with the "OAuth 2.0 authorization code" authentication type to use ${action}.`
    );
  }
};

/** Sends one request to the Admin SDK. Nothing is retried. */
export const googleRequest = async <T>(
  ctx: ActionContext,
  options: GoogleRequestOptions
): Promise<{ status: number; data: T }> => {
  try {
    const response = await ctx.client.request<T>({
      method: options.method,
      url: `${API_URL}${options.path}`,
      params: options.params,
      data: options.data,
      timeout: effectiveTimeout(ctx.client.defaults?.timeout),
      // Google does not redirect API calls; never carry the token to another host.
      maxRedirects: 0,
    });
    return { status: response.status, data: response.data };
  } catch (error) {
    if (!isAxiosError<{ error?: { message?: string } }>(error) || !error.response) {
      throw error;
    }
    const { status, headers, data } = error.response;
    const message = data?.error?.message ?? error.message;
    throw new GoogleWorkspaceApiError(`Google Workspace API error (${status}): ${message}`, {
      status,
      headers,
    });
  }
};

/** A trimmed string, or undefined when the value is missing, blank or whitespace only. */
export const nonBlank = (value: string | undefined): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

/** Query parameters without the entries that are not set. */
export const compactParams = (
  params: Record<string, string | number | boolean | undefined>
): Record<string, string | number | boolean> =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)) as Record<
    string,
    string | number | boolean
  >;

/** An array field of a response, or [] when Google leaves it out (it does for empty lists). */
export const arrayField = <T>(data: unknown, field: string): T[] => {
  const value = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  return Array.isArray(value[field]) ? (value[field] as T[]) : [];
};

/** The nextPageToken of a list response, or undefined on the last page. */
export const nextPageToken = (data: unknown): string | undefined => {
  const value = (typeof data === 'object' && data !== null ? data : {}) as Record<string, unknown>;
  return typeof value.nextPageToken === 'string' && value.nextPageToken !== ''
    ? value.nextPageToken
    : undefined;
};

/** A copy of a Google resource without its kind and etag bookkeeping fields. */
export const withoutBookkeeping = <T extends Record<string, unknown>>(
  item: T
): Omit<T, 'kind' | 'etag'> =>
  Object.fromEntries(
    Object.entries(item).filter(([key]) => key !== 'kind' && key !== 'etag')
  ) as Omit<T, 'kind' | 'etag'>;

/**
 * "/admin/directory/v1" plus the path segments, each one URL-encoded (fixed segments such as
 * "users" are unchanged by the encoding; caller values such as an email or ID are made safe).
 */
export const directoryPath = (...segments: Array<string | number>): string =>
  `${DIRECTORY_PATH}/${segments.map(encodeSegment).join('/')}`;

/**
 * URL-encodes one path segment. "." and ".." are refused: encodeURIComponent keeps them, and the
 * URL parser would then collapse them and send the request to a parent resource.
 */
export const encodeSegment = (segment: string | number): string => {
  const value = String(segment);
  if (value === '.' || value === '..') {
    throw new Error(`"${value}" is not a valid identifier`);
  }
  return encodeURIComponent(value);
};
