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

const API_PATH = '/api/data';
const MAX_REASON_LENGTH = 500;

// The manager's own reason is added to the message of the same error. A text body, such as the HTML
// page of a proxy, is left out.
const withManagerMessage = (error: unknown): unknown => {
  if (!isAxiosError(error)) return error;
  const data: unknown = error.response?.data;
  if (typeof data === 'object' && data !== null) {
    const { detail } = data as { detail?: unknown };
    const reason = typeof detail === 'string' ? detail : JSON.stringify(data);
    error.message = `${error.message}: ${reason.slice(0, MAX_REASON_LENGTH)}`;
  }
  return error;
};

export interface HflRequest {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  params?: Record<string, string | number | undefined>;
  data?: unknown;
}

/** One manager API call, sent to the origin of the configured address. */
export const hflRequest = async <T = unknown>(
  ctx: ActionContext,
  { method, path, params, data }: HflRequest
): Promise<T> => {
  const { url } = ctx.config as { url: string };
  const { apiKey } = ctx.secrets as { apiKey: string };
  try {
    const response = await ctx.client.request<T>({
      method,
      url: `${new URL(url).origin}${API_PATH}${path}`,
      params,
      data,
      // The auth type sets the bare token, but the manager expects the Token prefix.
      headers: { Accept: 'application/json', Authorization: `Token ${apiKey.trim()}` },
      // A followed redirect can end on a sign-in page or turn a POST into a GET. Both would look like
      // a success. Reads follow them, in case the manager redirects a job address that has no final
      // slash.
      maxRedirects: method === 'GET' ? undefined : 0,
    });
    return response.data;
  } catch (error) {
    throw withManagerMessage(error);
  }
};
