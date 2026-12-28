/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { AxiosResponse } from 'axios';
import { isObject } from 'lodash';
import type { ActionContext } from '../../connector_spec';
import type { GlpiConfig } from './types';

const API_PATH = '/api.php/v2';

export const TICKETS_PATH = '/Assistance/Ticket';

export const ticketPath = (ticketId: number, suffix = ''): string =>
  `${TICKETS_PATH}/${encodeURIComponent(ticketId)}${suffix}`;

// The path of the configured address is kept: GLPI can be served from a sub-folder.
const apiUrl = (ctx: ActionContext, path: string): string => {
  const { url } = ctx.config as GlpiConfig;
  return `${url.replace(/\/+$/, '')}${API_PATH}${path}`;
};

interface GlpiErrorBody {
  title?: unknown;
  detail?: unknown;
  additional_messages?: Array<{ message?: unknown }>;
}

/** Adds GLPI's own error text to a failed request and rethrows the same error. */
const withGlpiMessage = (error: unknown): never => {
  if (isAxiosError(error)) {
    const body = error.response?.data as GlpiErrorBody | undefined;
    if (typeof body?.title === 'string') {
      const messages = body.additional_messages?.map(({ message }) => message) ?? [];
      const text = [body.title, body.detail, ...messages]
        .filter((part) => typeof part === 'string' && part !== '')
        .join('; ');
      error.message = `${error.message}: ${text}`;
    }
  }
  throw error;
};

/** Makes one GLPI API call, with only the headers that the client and the auth type supply. */
export const glpiRequest = async <T = unknown>(
  ctx: ActionContext,
  request: {
    method: 'GET' | 'POST' | 'PATCH';
    path: string;
    params?: Record<string, string | number>;
    data?: unknown;
  }
): Promise<AxiosResponse<T>> => {
  const { method, path, params, data } = request;
  try {
    const response = await ctx.client.request<T>({
      method,
      url: apiUrl(ctx, path),
      params,
      data,
      // The answers have no common envelope, so the JSON of another address could read as an answer
      // of GLPI, and a redirect can turn a POST into a GET.
      maxRedirects: 0,
    });
    // Every answer is a JSON object or list. A portal or a proxy can answer 200 with a page, which
    // would read as a ticket that was created or changed.
    if (!isObject(response.data)) {
      throw new Error(
        'GLPI did not return an API response. Check that the configured URL points at GLPI and not at a portal or a proxy.'
      );
    }
    return response;
  } catch (error) {
    return withGlpiMessage(error);
  }
};
