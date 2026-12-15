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

export const API_PREFIX = '/api/fdm/v6';

/** The device origin from the connector config; the connector adds the API path. */
export const getOrigin = (ctx: ActionContext): string => {
  const { url } = ctx.config as { url: string };
  return new URL(url).origin;
};

const withDeviceMessage = (error: unknown): unknown => {
  const data: unknown = isAxiosError(error) ? error.response?.data : undefined;
  if (!(error instanceof Error) || data === undefined || data === null || data === '') {
    return error;
  }
  const messages =
    typeof data === 'object'
      ? (data as { error?: { messages?: Array<{ description?: unknown }> } }).error?.messages
      : undefined;
  const text = Array.isArray(messages)
    ? messages
        .map((message) => message?.description)
        .filter((description) => typeof description === 'string' && description)
        .join('; ')
    : typeof data === 'string'
      ? data
      : JSON.stringify(data);
  if (text && text !== '{}') {
    error.message = `${error.message}: ${text.slice(0, 500)}`;
  }
  return error;
};

export interface FtdRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: unknown;
}

/** One Device Manager API call; the oauth_password auth type supplies the bearer token. */
export const ftdRequest = async <T = unknown>(
  ctx: ActionContext,
  request: FtdRequest
): Promise<T> => {
  try {
    const response = await ctx.client.request<T>({
      method: request.method,
      url: `${getOrigin(ctx)}${API_PREFIX}${request.path}`,
      params: request.params,
      data: request.data,
      headers: {
        Accept: 'application/json',
        ...(request.data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    return response.data;
  } catch (error) {
    throw withDeviceMessage(error);
  }
};

export const withContext = (error: unknown, context: string): never => {
  if (error instanceof Error) {
    error.message = `${context} ${error.message}`;
  }
  throw error;
};

/** Device list response: one page of items and the device's paging object. */
export interface FtdPage<T = Record<string, unknown>> {
  items?: T[];
  paging?: { next?: string[]; prev?: string[]; limit?: number; offset?: number; count?: number };
}
