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
import { DEFAULT_LIMIT } from './types';

const MAX_SMC_MESSAGE_LENGTH = 500;

interface SmcBody<T> {
  success?: boolean;
  result?: T;
  errors?: Array<{ message: string; code?: string }>;
}

export interface SmcRequest {
  method: 'GET' | 'POST' | 'DELETE';
  /** Path below /papi/v1, with each variable segment already encoded. */
  path: string;
  params?: Record<string, string | undefined>;
  data?: unknown;
}

/** SMC's own explanation of a failure, when the body carries one. */
const smcMessage = (body: unknown): string | undefined => {
  const errors = (body as SmcBody<unknown> | undefined)?.errors;
  // A portal or a proxy can answer with an `errors` field of its own.
  if (!Array.isArray(errors)) {
    return undefined;
  }
  return errors
    .filter((error) => error?.message)
    .map(({ message, code }) => (code ? `${message} (${code})` : message))
    .join(', ')
    .slice(0, MAX_SMC_MESSAGE_LENGTH);
};

/** Sends exactly one SMC API request and returns its `result`, which SMC can leave out of a write. */
export const smcRequest = async <T>(
  ctx: ActionContext,
  { method, path, params, data }: SmcRequest
): Promise<T> => {
  const { apiUrl } = ctx.config as { apiUrl: string };
  try {
    const response = await ctx.client.request<SmcBody<T>>({
      method,
      url: `${new URL(apiUrl).origin}/papi/v1${path}`,
      params,
      data,
      // A followed 301 or 302 turns POST /deployment into GET, whose answer looks like a success.
      maxRedirects: 0,
    });
    // SMC documents its failures under status 200, and a proxy page can answer 200 too.
    if (response.data?.success !== true) {
      const message = smcMessage(response.data);
      throw new Error(
        message
          ? `SMC answered HTTP ${response.status} with an error: ${message}`
          : `SMC answered HTTP ${response.status}, but not with an SMC API response. Check that the configured URL points at SMC and not at a portal or a proxy.`
      );
    }
    return response.data.result ?? ({} as T);
  } catch (error) {
    if (isAxiosError(error)) {
      const message = smcMessage(error.response?.data);
      if (message) {
        error.message = `${error.message}: ${message}`;
      }
    }
    throw error;
  }
};

export interface ItemPage<T> {
  total: number;
  truncated: boolean;
  items: T[];
}

/** One page of a list that SMC only returns whole. */
export const pageOf = <T>(
  items: T[],
  { limit = DEFAULT_LIMIT, offset = 0 }: { limit?: number; offset?: number }
): ItemPage<T> => ({
  total: items.length,
  truncated: items.length > offset + limit,
  items: items.slice(offset, offset + limit),
});
