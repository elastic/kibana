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

const ENDPOINTS = defineEndpoints(endpointsJson);
export const GRAPH_BASE = `${serverUrl(ENDPOINTS, 'graph')}/v1.0`;

/**
 * Path segment for a user. Graph reads a leading '$' as a system segment, even when it is
 * percent-encoded, so a user principal name that starts with '$' goes in the users('...') key form.
 */
const userSegment = (mailbox: string): string =>
  mailbox.startsWith('$')
    ? `users('${encodeURIComponent(mailbox.replace(/'/g, "''"))}')`
    : `users/${encodeURIComponent(mailbox)}`;

/** `https://graph.microsoft.com/v1.0/users/{mailbox}`, the base of every mailbox route. */
export const userUrl = (mailbox: string): string => `${GRAPH_BASE}/${userSegment(mailbox)}`;

const NEXT_LINK_ERROR =
  'nextLink must be the @odata.nextLink returned by the previous page of the same action';

/**
 * Only the paging position of a `nextLink` is used: `$skiptoken` or `$skip`. The path, the
 * projection (`$select`), the filter and every other query option come from the action's own
 * inputs, so a link can't widen what the action reads or point it at another collection.
 */
export const nextLinkCursor = (nextLink: string): Record<string, string> => {
  const graph = new URL(GRAPH_BASE);
  const url = URL.canParse(nextLink) ? new URL(nextLink) : undefined;
  if (!url || url.origin !== graph.origin || !url.pathname.startsWith(`${graph.pathname}/`)) {
    throw new Error(NEXT_LINK_ERROR);
  }
  const skiptoken = url.searchParams.get('$skiptoken');
  const skip = url.searchParams.get('$skip');
  if (skiptoken) return { $skiptoken: skiptoken };
  if (skip && /^\d{1,9}$/.test(skip)) return { $skip: skip };
  throw new Error(NEXT_LINK_ERROR);
};

// A request sent with responseType 'text' (getMessageAsEml) gets the JSON error body as a string.
const parseBody = (data: unknown): unknown => {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
};

/**
 * Adds the Microsoft Graph error code and message to a failed request and rethrows the same
 * error, so its HTTP status and response (with Retry-After) are kept.
 */
export const withGraphError = (error: unknown): never => {
  if (isAxiosError(error)) {
    const data = parseBody(error.response?.data) as {
      error?: { code?: unknown; message?: unknown };
    };
    const code = typeof data?.error?.code === 'string' ? data.error.code : undefined;
    const message = typeof data?.error?.message === 'string' ? data.error.message.trim() : '';
    if (code || message) {
      error.message = `${error.message}: ${[code, message].filter(Boolean).join(': ')}`;
    }
  }
  throw error;
};

/** GET of one page of a collection: the action's own request, moved to the paging position of `nextLink`. */
export const getPage = async (
  ctx: ActionContext,
  url: string,
  options: { params?: Record<string, unknown>; headers?: Record<string, string> },
  nextLink: string | undefined
) => {
  const params = nextLink ? { ...options.params, ...nextLinkCursor(nextLink) } : options.params;
  const response = await ctx.client.get(url, { ...options, params }).catch(withGraphError);
  return response.data;
};
