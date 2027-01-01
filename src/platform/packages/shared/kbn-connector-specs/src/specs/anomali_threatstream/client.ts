/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError, type AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';

/** The configured ThreatStream origin (the config schema only accepts https). */
export const getApiOrigin = (ctx: ActionContext): string =>
  new URL(ctx.config?.url as string).origin;

/**
 * Adds the action name and ThreatStream's own error text to a failed request and rethrows the
 * same error, so its HTTP status and response stay on it.
 */
const withVendorMessage =
  (action: string) =>
  (error: unknown): never => {
    if (isAxiosError<{ message?: string }>(error)) {
      const text = error.response?.data?.message;
      error.message = `${action}: ${error.message}${typeof text === 'string' ? `: ${text}` : ''}`;
    }
    throw error;
  };

export interface TsRequestOptions {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  params?: Record<string, string | number | boolean>;
  data?: unknown;
}

/** Sends one request to ThreatStream and returns the response. Nothing is retried. */
export const tsSend = async <T = unknown>(
  ctx: ActionContext,
  action: string,
  opts: TsRequestOptions
): Promise<AxiosResponse<T>> =>
  ctx.client
    .request<T>({
      method: opts.method,
      url: `${getApiOrigin(ctx)}${opts.path}`,
      headers: { Accept: 'application/json' },
      ...(opts.params === undefined ? {} : { params: opts.params }),
      ...(opts.data === undefined ? {} : { data: opts.data }),
    })
    .catch(withVendorMessage(action));

/** Sends one request to ThreatStream and returns the response body. */
export const tsRequest = async <T = unknown>(
  ctx: ActionContext,
  action: string,
  opts: TsRequestOptions
): Promise<T> => (await tsSend<T>(ctx, action, opts)).data;

/** Drops the undefined entries, so only the filters the caller gave are sent. */
export const definedParams = (
  params: Record<string, string | number | boolean | undefined>
): Record<string, string | number | boolean> =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)) as Record<
    string,
    string | number | boolean
  >;
